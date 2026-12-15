import { onRequest } from 'firebase-functions/v2/https';
import { GoogleGenAI } from '@google/genai';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

if (!getApps().length) {
  initializeApp();
}

const MODELS = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];

interface PageChunkInput {
  pageNumber: number;
  text: string;
}

function selectRelevantPages(
  pages: PageChunkInput[],
  queryText = '',
  focusPage?: number,
  maxChars = 24000,
): { contextText: string; validPages: number[] } {
  const cleanPages = (Array.isArray(pages) ? pages : [])
    .filter((p) => p && typeof p.pageNumber === 'number' && typeof p.text === 'string' && p.text.trim().length > 0)
    .map((p) => ({ pageNumber: p.pageNumber, text: p.text.trim() }));

  if (cleanPages.length === 0) return { contextText: '', validPages: [] };

  const qLower = queryText.toLowerCase();
  const mentionedPages = new Set<number>();
  for (const m of qLower.matchAll(/(?:page|pg|p\.?|पृष्ठ|पेज)\s*(\d{1,4})/gi)) {
    const num = Number(m[1]);
    if (Number.isFinite(num)) mentionedPages.add(num);
  }
  if (typeof focusPage === 'number' && focusPage >= 1) mentionedPages.add(focusPage);

  const chapterNums: string[] = [];
  for (const m of qLower.matchAll(/(?:chapter|ch\.?|unit|lesson|module|अध्याय|पाठ)\s*(\d{1,3})/gi)) {
    chapterNums.push(m[1]);
  }

  const tokens = Array.from(
    new Set(
      qLower
        .split(/[\s,.;:!?()"'/\\-]+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 2),
    ),
  );

  const scored = cleanPages.map((p, idx) => {
    let score = 0;
    const textLower = p.text.toLowerCase();
    if (mentionedPages.has(p.pageNumber)) score += 100;
    if (p.pageNumber <= 2) score += 18;
    for (const ch of chapterNums) {
      if (new RegExp(`(?:chapter|ch\\.?|unit|lesson|अध्याय)\\s*0?${ch}\\b`, 'i').test(textLower)) score += 60;
      if (ch === '1' && idx < 6) score += 20 - idx * 2;
    }
    for (const tok of tokens) {
      if (textLower.includes(tok)) score += 12;
    }
    return { page: p, score };
  });

  const prioritized = [...scored].sort((a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber);
  const picked: PageChunkInput[] = [];
  let total = 0;
  for (const item of prioritized) {
    const len = item.page.text.length + 18;
    if (total + len > maxChars && picked.length > 0) continue;
    picked.push(item.page);
    total += len;
    if (total >= maxChars) break;
  }
  picked.sort((a, b) => a.pageNumber - b.pageNumber);
  return {
    contextText: picked.map((p) => `[Page ${p.pageNumber}]\n${p.text}`).join('\n\n'),
    validPages: picked.map((p) => p.pageNumber),
  };
}

function resolveLanguageInstruction(userText: string, uiLanguage: 'en' | 'hi'): {
  targetLang: 'en' | 'hi';
  instruction: string;
} {
  const txt = (userText || '').trim();
  const lower = txt.toLowerCase();
  const wantsEnglish = /\b(in english|english me|english mein)\b/i.test(lower);
  const hasDevanagari = /[\u0900-\u097F]/.test(txt);
  const wantsHindi = /\b(hindi|hin|hindi me|hindi mein|hinglish)\b/i.test(lower) || /हिन्दी|हिंदी/.test(txt);
  const hasHinglish = /\b(samjhao|batao|kya hai|kaise|ise|isko|mujhe|explain karo|bata do)\b/i.test(lower);

  if (!wantsEnglish && (wantsHindi || hasDevanagari || hasHinglish || uiLanguage === 'hi')) {
    return {
      targetLang: 'hi',
      instruction:
        'Respond in clear, natural Hindi (Devanagari script). Even if the source material is in English, explain concepts smoothly in Hindi with key English terms in parentheses where helpful.',
    };
  }
  return { targetLang: 'en', instruction: 'Respond in clear, concise scholarly English.' };
}

async function runWithFallback<T>(ai: GoogleGenAI, fn: (model: string) => Promise<T>): Promise<T> {
  let lastErr: unknown;
  for (const model of MODELS) {
    try {
      return await fn(model);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

export const api = onRequest({ secrets: ['GEMINI_API_KEY'], cors: true, timeoutSeconds: 120 }, async (req, res) => {
  if (req.path.endsWith('/health')) {
    res.json({ ok: true, timestamp: new Date().toISOString() });
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication token is required.' });
    return;
  }

  try {
    const decoded = await getAuth().verifyIdToken(authHeader.slice(7));
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'EMAIL_NOT_VERIFIED', message: 'Please verify your email before using AI features.' });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: 'AI_NOT_CONFIGURED', message: 'GEMINI_API_KEY is not configured.' });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey: apiKey.trim(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    if (req.path.endsWith('/ai/status')) {
      res.json({
        configured: true,
        provider: 'gemini',
        model: MODELS[0],
        ocrConfigured: true,
        usage: { usedThisHour: 0, limitPerHour: 60, remaining: 60 },
      });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;

    if (req.path.endsWith('/ai/ocr')) {
      const imageBase64 = String(body.imageBase64 || '');
      if (!imageBase64) {
        res.status(400).json({ error: 'INVALID_INPUT', message: 'imageBase64 is required.' });
        return;
      }
      const text = await runWithFallback(ai, async (model) => {
        const out = await ai.interactions.create({
          model,
          input: [
            { type: 'image', mime_type: 'image/png', data: imageBase64 },
            { type: 'text', text: 'Extract all readable text, headings, and formulas verbatim in Hindi/English.' },
          ],
          store: false,
        });
        return (out.output_text || '').trim();
      });
      res.json({ text, pageNumber: body.pageNumber });
      return;
    }

    if (req.path.endsWith('/ai/pdf-ask-stream')) {
      const question = String(body.question || '').trim();
      const pages = (body.pages as PageChunkInput[]) || [];
      const focusPage = typeof body.focusPage === 'number' ? body.focusPage : undefined;
      const language = body.language === 'hi' ? 'hi' : 'en';
      const { contextText, validPages } = selectRelevantPages(pages, question, focusPage, 24000);
      if (!contextText) {
        res.status(400).json({ error: 'NO_EXTRACTABLE_TEXT', message: 'No readable text found in PDF.' });
        return;
      }
      const { instruction } = resolveLanguageInstruction(question, language);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');

      const fullText = await runWithFallback(ai, async (model) => {
        const stream = await ai.interactions.create({
          model,
          system_instruction: `You are StudyMind PDF Assistant. ${instruction} Cite ONLY pages from [${validPages.join(', ')}] using [Page X].`,
          input: `Focus Page: ${focusPage || validPages[0]}\nQuestion: ${question}\n\nPDF:\n${contextText}`,
          stream: true,
          store: false,
        });
        let acc = '';
        for await (const ev of stream) {
          if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && ev.delta.text) {
            acc += ev.delta.text;
            res.write(`data: ${JSON.stringify({ type: 'delta', text: ev.delta.text })}\n\n`);
          }
        }
        return acc;
      });
      const cited = Array.from(new Set(Array.from(fullText.matchAll(/\[?Page\s+(\d{1,4})\]?/gi)).map((m) => Number(m[1])).filter((n) => validPages.includes(n))));
      res.write(`data: ${JSON.stringify({ type: 'done', citedPages: cited })}\n\n`);
      res.end();
      return;
    }

    if (req.path.endsWith('/ai/tutor-stream')) {
      const message = String(body.message || '').trim();
      const language = body.language === 'hi' ? 'hi' : 'en';
      const pages = (body.documentPages as PageChunkInput[]) || [];
      const { contextText, validPages } = selectRelevantPages(pages, message, undefined, 20000);
      const { instruction } = resolveLanguageInstruction(message, language);

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');

      const fullText = await runWithFallback(ai, async (model) => {
        const stream = await ai.interactions.create({
          model,
          system_instruction: `You are StudyMind AI Tutor. ${instruction} Answer every request clearly, step-by-step, with full helpfulness.`,
          input: `${contextText ? `PDF [${validPages.join(', ')}]:\n${contextText}\n\n` : ''}Student: ${message}`,
          stream: true,
          store: false,
        });
        let acc = '';
        for await (const ev of stream) {
          if (ev.event_type === 'step.delta' && ev.delta?.type === 'text' && ev.delta.text) {
            acc += ev.delta.text;
            res.write(`data: ${JSON.stringify({ type: 'delta', text: ev.delta.text })}\n\n`);
          }
        }
        return acc;
      });
      res.write(`data: ${JSON.stringify({ type: 'done', citations: [], sourceType: contextText ? 'document' : 'general', length: fullText.length })}\n\n`);
      res.end();
      return;
    }

    if (req.path.endsWith('/ai/pdf-analyze')) {
      const action = String(body.action || 'ask');
      const documentTitle = String(body.documentTitle || 'Uploaded Document');
      const subject = String(body.subject || 'General');
      const language = body.language === 'hi' ? 'hi' : 'en';
      const pages = (body.pages as PageChunkInput[]) || [];
      const question = String(body.question || '');
      const selectionText = String(body.selectionText || '');
      const focusPage = typeof body.focusPage === 'number' ? body.focusPage : undefined;
      const querySeed = `${question} ${selectionText}`;
      const { contextText, validPages } = selectRelevantPages(pages, querySeed, focusPage, 28000);
      if (!contextText && !selectionText.trim()) {
        res.status(400).json({ error: 'NO_EXTRACTABLE_TEXT', message: 'No extractable text found in document.' });
        return;
      }
      const { instruction } = resolveLanguageInstruction(querySeed, language);

      if (action === 'flashcards') {
        const jsonRes = await runWithFallback(ai, async (model) => {
          const out = await ai.interactions.create({
            model,
            system_instruction: `Create 8 accurate study flashcards from the PDF. ${instruction} Cite ONLY verified pages from [${validPages.join(', ')}].`,
            input: `Title: ${documentTitle}\nSubject: ${subject}\n\n${contextText}`,
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  flashcards: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        topic: { type: 'string' },
                        front: { type: 'string' },
                        back: { type: 'string' },
                        pageRef: { type: 'string' },
                      },
                      required: ['topic', 'front', 'back', 'pageRef'],
                    },
                  },
                },
                required: ['flashcards'],
              },
            },
          });
          return JSON.parse(out.output_text || '{}');
        });
        res.json(jsonRes);
        return;
      }

      if (action === 'questions') {
        const jsonRes = await runWithFallback(ai, async (model) => {
          const out = await ai.interactions.create({
            model,
            system_instruction: `Generate 6 practice questions with hints, answers, and verified pageRef from [${validPages.join(', ')}]. ${instruction}`,
            input: `Title: ${documentTitle}\nSubject: ${subject}\n\n${contextText}`,
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  questions: {
                    type: 'array',
                    items: {
                      type: 'object',
                      properties: {
                        question: { type: 'string' },
                        hint: { type: 'string' },
                        answer: { type: 'string' },
                        pageRef: { type: 'string' },
                      },
                      required: ['question', 'hint', 'answer', 'pageRef'],
                    },
                  },
                },
                required: ['questions'],
              },
            },
          });
          return JSON.parse(out.output_text || '{}');
        });
        res.json(jsonRes);
        return;
      }

      const taskMap: Record<string, string> = {
        summarize: 'Provide a clear structured summary grounded strictly in the provided pages.',
        keypoints: 'Extract 8-12 exam-ready key points and definitions with page references.',
        explain: `Explain clearly: "${selectionText.slice(0, 4000)}"`,
        ask: `Answer clearly from the PDF first (Page ${focusPage || validPages[0]}): "${question.slice(0, 2000)}"`,
        last_minute: 'Create a high-yield Last-Minute Revision Sheet grounded in the material.',
      };

      const jsonRes = await runWithFallback(ai, async (model) => {
        const out = await ai.interactions.create({
          model,
          system_instruction: `You are StudyMind PDF Assistant. ${instruction} Cite ONLY pages from [${validPages.join(', ')}].`,
          input: `Title: ${documentTitle}\nSubject: ${subject}\nTask: ${taskMap[action] || taskMap.ask}\n\n${contextText}`,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                documentAnswer: { type: 'string' },
                generalKnowledge: { type: 'string' },
                keyPoints: { type: 'array', items: { type: 'string' } },
                citedPages: { type: 'array', items: { type: 'integer' } },
                foundInDocument: { type: 'boolean' },
              },
              required: ['documentAnswer', 'generalKnowledge', 'keyPoints', 'citedPages', 'foundInDocument'],
            },
          },
        });
        return JSON.parse(out.output_text || '{}') as {
          documentAnswer: string;
          generalKnowledge: string;
          keyPoints: string[];
          citedPages?: number[];
          foundInDocument: boolean;
        };
      });
      res.json({
        ...jsonRes,
        citedPages: (jsonRes.citedPages || []).filter((p) => validPages.includes(p)),
      });
      return;
    }

    if (req.path.endsWith('/ai/tutor')) {
      const message = String(body.message || '').trim();
      if (!message) {
        res.status(400).json({ error: 'INVALID_INPUT', message: 'A question or message is required.' });
        return;
      }
      const language = body.language === 'hi' ? 'hi' : 'en';
      const pages = (body.documentPages as PageChunkInput[]) || [];
      const { contextText, validPages } = selectRelevantPages(pages, message, undefined, 18000);
      const { instruction } = resolveLanguageInstruction(message, language);
      const jsonRes = await runWithFallback(ai, async (model) => {
        const out = await ai.interactions.create({
          model,
          system_instruction: `You are StudyMind AI Tutor (${String(body.subject || 'General')}). ${instruction}`,
          input: `${contextText ? `PDF [${validPages.join(', ')}]:\n${contextText}\n\n` : ''}Student: ${message}`,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                reply: { type: 'string' },
                followUpPrompts: { type: 'array', items: { type: 'string' } },
                citations: { type: 'array', items: { type: 'string' } },
                sourceType: { type: 'string', enum: ['document', 'general', 'mixed'] },
              },
              required: ['reply', 'followUpPrompts', 'citations', 'sourceType'],
            },
          },
        });
        return JSON.parse(out.output_text || '{}');
      });
      res.json(jsonRes);
      return;
    }

    if (req.path.endsWith('/ai/quiz')) {
      const subject = String(body.subject || 'General');
      const chapter = String(body.chapter || '');
      const topic = String(body.topic || subject);
      const count = Math.min(15, Math.max(3, Number(body.count) || 5));
      const language = body.language === 'hi' ? 'hi' : 'en';
      const pages = (body.pages as PageChunkInput[]) || [];
      const { contextText, validPages } = selectRelevantPages(pages, `${topic} ${chapter} ${subject}`, undefined, 18000);
      const { targetLang } = resolveLanguageInstruction(`${topic} ${chapter}`, language);

      const jsonRes = await runWithFallback(ai, async (model) => {
        const out = await ai.interactions.create({
          model,
          system_instruction: `Create ${count} accurate quiz questions in ${targetLang === 'hi' ? 'Hindi (Devanagari)' : 'English'}.`,
          input: `Subject: ${subject}\nChapter: ${chapter || 'General'}\nTopic: ${topic}\nDifficulty: ${String(body.difficulty || 'medium')}${
            contextText ? `\n\nPDF Pages [${validPages.join(', ')}]:\n${contextText}` : ''
          }`,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                questions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      type: { type: 'string', enum: ['mcq', 'true_false', 'short_answer', 'fill_blank'] },
                      prompt: { type: 'string' },
                      options: { type: 'array', items: { type: 'string' } },
                      correctAnswer: { type: 'string' },
                      verified: { type: 'boolean' },
                      uncertaintyNote: { type: 'string' },
                      explanation: { type: 'string' },
                      topic: { type: 'string' },
                    },
                    required: ['type', 'prompt', 'options', 'correctAnswer', 'verified', 'uncertaintyNote', 'explanation', 'topic'],
                  },
                },
              },
              required: ['title', 'questions'],
            },
          },
        });
        return JSON.parse(out.output_text || '{}');
      });
      res.json(jsonRes);
      return;
    }

    if (req.path.endsWith('/ai/study-plan')) {
      const subjects = Array.isArray(body.subjects) ? body.subjects.map(String) : [];
      const startDate = String(body.startDate || new Date().toISOString().slice(0, 10));
      const dailyMinutes = Number(body.dailyMinutes || 120);
      const language = body.language === 'hi' ? 'hi' : 'en';
      const jsonRes = await runWithFallback(ai, async (model) => {
        const out = await ai.interactions.create({
          model,
          system_instruction: `Design a realistic 7-day study schedule starting on ${startDate} in ${language === 'hi' ? 'Hindi' : 'English'}.`,
          input: `Target Exam: ${String(body.targetExam || 'Final Exam')}\nExam Date: ${String(body.examDate || 'Not specified')}\nSubjects: ${subjects.join(', ') || 'General'}\nDaily Budget: ${dailyMinutes} min`,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: {
              type: 'object',
              properties: {
                strategySummary: { type: 'string' },
                tasks: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      subject: { type: 'string' },
                      chapter: { type: 'string' },
                      scheduledDate: { type: 'string' },
                      startTime: { type: 'string' },
                      durationMinutes: { type: 'integer' },
                      priority: { type: 'string', enum: ['low', 'medium', 'high'] },
                      taskType: { type: 'string', enum: ['study', 'revision', 'quiz', 'break'] },
                      notes: { type: 'string' },
                    },
                    required: ['title', 'subject', 'chapter', 'scheduledDate', 'startTime', 'durationMinutes', 'priority', 'taskType', 'notes'],
                  },
                },
              },
              required: ['strategySummary', 'tasks'],
            },
          },
        });
        return JSON.parse(out.output_text || '{}');
      });
      res.json(jsonRes);
      return;
    }

    res.status(404).json({ error: 'NOT_FOUND', message: 'Endpoint not found.' });
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({ error: 'AI_REQUEST_FAILED', message: err instanceof Error ? err.message : 'Function error' });
    } else {
      res.end();
    }
  }
});
