import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';
import { createAiProvider, getAiProviderStatus } from './server/aiProvider.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfig {
  projectId?: string;
}

function loadFirebaseProjectId(): string | undefined {
  const configPath = path.join(__dirname, 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    return raw.projectId;
  } catch {
    return undefined;
  }
}

const firebaseProjectId = loadFirebaseProjectId();
const adminApp = firebaseProjectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseProjectId })
  : null;

const aiProvider = createAiProvider();

// Per-user hourly rate limiter
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX = Math.max(10, Number(process.env.AI_RATE_LIMIT_PER_HOUR || 60));
const userUsageMap = new Map<string, { count: number; resetAt: number }>();

function checkAndIncrementUsage(uid: string): { allowed: boolean; used: number; remaining: number; resetInSec: number } {
  const now = Date.now();
  const entry = userUsageMap.get(uid);
  if (!entry || now >= entry.resetAt) {
    const next = { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS };
    userUsageMap.set(uid, next);
    return {
      allowed: true,
      used: 1,
      remaining: RATE_LIMIT_MAX - 1,
      resetInSec: Math.ceil(RATE_LIMIT_WINDOW_MS / 1000),
    };
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    return {
      allowed: false,
      used: entry.count,
      remaining: 0,
      resetInSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }
  entry.count += 1;
  return {
    allowed: true,
    used: entry.count,
    remaining: Math.max(0, RATE_LIMIT_MAX - entry.count),
    resetInSec: Math.ceil((entry.resetAt - now) / 1000),
  };
}

function getUsageSnapshot(uid: string): { usedThisHour: number; limitPerHour: number; remaining: number } {
  const now = Date.now();
  const entry = userUsageMap.get(uid);
  if (!entry || now >= entry.resetAt) {
    return { usedThisHour: 0, limitPerHour: RATE_LIMIT_MAX, remaining: RATE_LIMIT_MAX };
  }
  return {
    usedThisHour: entry.count,
    limitPerHour: RATE_LIMIT_MAX,
    remaining: Math.max(0, RATE_LIMIT_MAX - entry.count),
  };
}

interface AuthedRequest extends express.Request {
  authUid?: string;
  authEmail?: string;
}

async function requireVerifiedFirebaseAuth(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction,
): Promise<void> {
  if (!adminApp) {
    res.status(503).json({ error: 'FIREBASE_NOT_CONFIGURED', message: 'Firebase project configuration is missing.' });
    return;
  }
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication token is required.' });
    return;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Empty authentication token.' });
    return;
  }
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    if (!decoded.email_verified) {
      res.status(403).json({ error: 'EMAIL_NOT_VERIFIED', message: 'Please verify your email before using AI features.' });
      return;
    }
    req.authUid = decoded.uid;
    req.authEmail = decoded.email;
    next();
  } catch {
    res.status(401).json({ error: 'INVALID_TOKEN', message: 'Your session token is invalid or expired.' });
  }
}

function handleAiError(res: express.Response, err: unknown): void {
  const e = err as Error & { statusCode?: number; code?: string };
  const msg = e?.message || 'AI request failed.';
  if (e?.code === 'AI_NOT_CONFIGURED' || e?.statusCode === 503) {
    res.status(503).json({ error: 'AI_NOT_CONFIGURED', message: msg });
    return;
  }
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    res.status(502).json({
      error: 'AI_KEY_ERROR',
      message: 'The configured AI API key was rejected. Please verify GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    res.status(429).json({
      error: 'AI_QUOTA_EXCEEDED',
      message: 'AI provider rate limit reached. Please wait a moment and try again.',
    });
    return;
  }
  res.status(500).json({ error: 'AI_REQUEST_FAILED', message: msg });
}

interface PageChunkInput {
  pageNumber: number;
  text: string;
}

function selectRelevantPages(
  pages: PageChunkInput[],
  queryText = '',
  focusPage?: number,
  maxChars = 24000,
): { contextText: string; validPages: number[]; totalNonEmptyPages: number } {
  const cleanPages = (Array.isArray(pages) ? pages : [])
    .filter((p) => p && typeof p.pageNumber === 'number' && typeof p.text === 'string' && p.text.trim().length > 0)
    .map((p) => ({ pageNumber: p.pageNumber, text: p.text.trim() }));

  if (cleanPages.length === 0) {
    return { contextText: '', validPages: [], totalNonEmptyPages: 0 };
  }

  const qLower = queryText.toLowerCase();

  // Extract explicit page numbers mentioned (e.g. "page 5", "pg 12", "p.3", "पृष्ठ 4")
  const mentionedPages = new Set<number>();
  const pageMatches = qLower.matchAll(/(?:page|pg|p\.?|पृष्ठ|पेज)\s*(\d{1,4})/gi);
  for (const m of pageMatches) {
    const num = Number(m[1]);
    if (Number.isFinite(num)) mentionedPages.add(num);
  }
  if (typeof focusPage === 'number' && focusPage >= 1) {
    mentionedPages.add(focusPage);
  }

  // Extract chapter / unit numbers mentioned (e.g. "chapter 1", "ch 2", "अध्याय 1", "unit 1")
  const chapterNums: string[] = [];
  const chapMatches = qLower.matchAll(/(?:chapter|ch\.?|unit|lesson|module|अध्याय|पाठ)\s*(\d{1,3})/gi);
  for (const m of chapMatches) {
    chapterNums.push(m[1]);
  }

  // Meaningful keywords (excluding ultra-common filler words across EN & Hinglish)
  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'this', 'that', 'from', 'what', 'explain', 'please', 'tell', 'about',
    'chapter', 'page', 'hindi', 'english', 'karo', 'kya', 'hai', 'mein', 'mujhe', 'batao', 'samjhao',
    'ise', 'isko', 'iska', 'karke', 'summary', 'notes', 'pdf', 'short',
  ]);
  const tokens = Array.from(
    new Set(
      qLower
        .split(/[\s,.;:!?()"'\/\\-]+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 2 && !stopWords.has(w)),
    ),
  );

  // Score every page
  const scored = cleanPages.map((p, idx) => {
    let score = 0;
    const textLower = p.text.toLowerCase();

    if (mentionedPages.has(p.pageNumber)) score += 100;
    if (p.pageNumber <= 2) score += 18; // Title, TOC, or Chapter 1 opening pages

    for (const ch of chapterNums) {
      const chRegex = new RegExp(`(?:chapter|ch\\.?|unit|lesson|अध्याय)\\s*0?${ch}\\b`, 'i');
      if (chRegex.test(textLower)) score += 60;
      // Often Chapter 1 starts in early pages if heading wasn't matched literally
      if (ch === '1' && idx < 6) score += 20 - idx * 2;
    }

    for (const tok of tokens) {
      if (textLower.includes(tok)) score += 12;
    }

    // Small tie-breaker favoring earlier pages in order
    return { page: p, score, idx };
  });

  // Sort by highest relevance score first, then page order; pick until budget full, then re-sort by pageNumber
  const prioritized = [...scored].sort((a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber);
  const picked: PageChunkInput[] = [];
  let total = 0;

  for (const item of prioritized) {
    const blockLen = item.page.text.length + 18;
    if (total + blockLen > maxChars && picked.length > 0) continue;
    picked.push(item.page);
    total += blockLen;
    if (total >= maxChars) break;
  }

  picked.sort((a, b) => a.pageNumber - b.pageNumber);

  const parts = picked.map((p) => `[Page ${p.pageNumber}]\n${p.text}`);
  return {
    contextText: parts.join('\n\n'),
    validPages: picked.map((p) => p.pageNumber),
    totalNonEmptyPages: cleanPages.length,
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
  const wantsHindiExplicit =
    /\b(hindi|hin|hindi me|hindi mein|hinglish)\b/i.test(lower) || /हिन्दी|हिंदी/.test(txt);
  const hasHinglishCue =
    /\b(samjhao|samjha|batao|bataiye|kya hai|kya hota|kaise|ise|isko|iska|mujhe|padhao|matlab|explain karo|bata do|kar do|asan bhasha)\b/i.test(
      lower,
    );

  if (!wantsEnglish && (wantsHindiExplicit || hasDevanagari || hasHinglishCue || uiLanguage === 'hi')) {
    return {
      targetLang: 'hi',
      instruction:
        'Respond in clear, natural, easy-to-understand Hindi (Devanagari script). Even if the uploaded PDF is in English, translate and explain its concepts smoothly in Hindi while keeping key English academic/technical terms in parentheses where helpful (e.g., प्रकाश संश्लेषण (Photosynthesis)).',
    };
  }

  return {
    targetLang: 'en',
    instruction: 'Respond in clear, concise, easy-to-understand scholarly English.',
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.get('/api/ai/status', requireVerifiedFirebaseAuth, (req: AuthedRequest, res) => {
    const status = getAiProviderStatus(aiProvider);
    const usage = getUsageSnapshot(req.authUid || 'anonymous');
    res.json({ ...status, usage });
  });

  app.post('/api/ai/ocr', requireVerifiedFirebaseAuth, async (req: AuthedRequest, res) => {
    try {
      const { imageBase64, pageNumber } = req.body as { imageBase64?: string; pageNumber?: number };
      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res.status(400).json({ error: 'INVALID_INPUT', message: 'imageBase64 is required.' });
        return;
      }

      const ocrUrl = process.env.OCR_SERVICE_URL?.trim();
      if (ocrUrl) {
        const upstream = await fetch(ocrUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(process.env.OCR_SERVICE_TOKEN ? { Authorization: `Bearer ${process.env.OCR_SERVICE_TOKEN}` } : {}),
          },
          body: JSON.stringify({ imageBase64, pageNumber }),
        });
        if (!upstream.ok) {
          res.status(502).json({ error: 'OCR_UPSTREAM_ERROR', message: `OCR service returned HTTP ${upstream.status}.` });
          return;
        }
        const data = await upstream.json();
        res.json(data);
        return;
      }

      // Built-in Gemini Vision OCR for scanned PDFs and image-based pages
      const text = await aiProvider.extractTextFromImage(imageBase64, 'image/png');
      res.json({ text, pageNumber });
    } catch (err) {
      handleAiError(res, err);
    }
  });

  // Fast real-time streaming PDF Q&A endpoint (SSE)
  app.post('/api/ai/pdf-ask-stream', requireVerifiedFirebaseAuth, async (req: AuthedRequest, res) => {
    const usage = checkAndIncrementUsage(req.authUid!);
    if (!usage.allowed) {
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Hourly AI limit reached (${RATE_LIMIT_MAX}/hr). Try again in ${usage.resetInSec}s.`,
      });
      return;
    }

    try {
      const {
        documentTitle = 'Uploaded Document',
        subject = 'General',
        language = 'en',
        pages = [],
        question = '',
        focusPage,
        history = [],
      } = req.body as {
        documentTitle?: string;
        subject?: string;
        language?: 'en' | 'hi';
        pages?: PageChunkInput[];
        question?: string;
        focusPage?: number;
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
      };

      const trimmedQ = (question || '').trim();
      if (!trimmedQ) {
        res.status(400).json({ error: 'INVALID_INPUT', message: 'Please enter a question about the PDF.' });
        return;
      }

      const { contextText, validPages } = selectRelevantPages(pages, trimmedQ, focusPage, 24000);
      if (!contextText) {
        res.status(400).json({
          error: 'NO_EXTRACTABLE_TEXT',
          message:
            'No readable text was found inside this PDF (it may be an image-only scan). Upload a searchable PDF or configure OCR.',
        });
        return;
      }

      const { instruction: langInstruction } = resolveLanguageInstruction(trimmedQ, language);
      const recentChat = (Array.isArray(history) ? history : [])
        .slice(-4)
        .map((h) => `${h.role === 'user' ? 'Student' : 'Assistant'}: ${String(h.content || '').slice(0, 800)}`)
        .join('\n');

      const systemInstruction = `You are StudyMind's intelligent, accurate, and friendly PDF Study Assistant for "${documentTitle}" (${subject}).
${langInstruction}

YOUR MISSION & TRAINING:
- Follow the student's exact request immediately and thoroughly (whether they ask to explain a chapter, summarize a page, solve a question, translate/explain an English PDF into Hindi, create revision points, or clarify doubts).
- Read the provided PDF excerpts carefully. Answer directly, clearly, and completely using well-structured headings, bullet points, and intuitive examples so the student truly understands.
- Grounding & Citations: Cite ONLY page numbers from [${validPages.join(', ')}] using [Page X]. Never invent a page number.
- Separation of Sources: Present what is in the uploaded PDF first (with [Page X] citations). If the student asks for broader context or something outside the PDF, add a short clearly labeled section "General AI Knowledge (Outside PDF):" after the PDF explanation.
- Understand English, Hindi, and Hinglish seamlessly (e.g., "chapter 1 samjhao", "ise explain karo", "hindi me batao"). If they say "ise explain karo" or "explain this", explain Page ${focusPage || validPages[0]} in full clarity.`;

      const userPrompt = `${recentChat ? `Previous Q&A:\n${recentChat}\n\n` : ''}Currently Viewing: Page ${focusPage || validPages[0]}
Student Request: ${trimmedQ.slice(0, 2000)}

Uploaded PDF Excerpts:
${contextText}`;

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const fullText = await aiProvider.streamText(
        {
          systemInstruction,
          input: userPrompt,
          thinkingLevel: 'low',
        },
        (chunk) => {
          res.write(`data: ${JSON.stringify({ type: 'delta', text: chunk })}\n\n`);
        },
      );

      // Extract only verified page numbers actually cited in response
      const citedSet = new Set<number>();
      for (const m of fullText.matchAll(/\[?Page\s+(\d{1,4})\]?/gi)) {
        const pg = Number(m[1]);
        if (validPages.includes(pg)) citedSet.add(pg);
      }
      const citedPages = Array.from(citedSet).sort((a, b) => a - b);

      res.write(`data: ${JSON.stringify({ type: 'done', citedPages, usage })}\n\n`);
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        handleAiError(res, err);
      } else {
        const msg = err instanceof Error ? err.message : 'Streaming failed.';
        res.write(`data: ${JSON.stringify({ type: 'error', message: msg })}\n\n`);
        res.end();
      }
    }
  });

  app.post('/api/ai/pdf-analyze', requireVerifiedFirebaseAuth, async (req: AuthedRequest, res) => {
    const usage = checkAndIncrementUsage(req.authUid!);
    if (!usage.allowed) {
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Hourly AI limit reached (${RATE_LIMIT_MAX}/hr). Try again in ${usage.resetInSec}s.`,
      });
      return;
    }

    try {
      const {
        action,
        documentTitle = 'Uploaded Document',
        subject = 'General',
        language = 'en',
        pages = [],
        question = '',
        selectionText = '',
        focusPage,
      } = req.body as {
        action: 'summarize' | 'explain' | 'keypoints' | 'flashcards' | 'questions' | 'ask' | 'last_minute';
        documentTitle?: string;
        subject?: string;
        language?: 'en' | 'hi';
        pages?: PageChunkInput[];
        question?: string;
        selectionText?: string;
        focusPage?: number;
      };

      const querySeed = `${question || ''} ${selectionText || ''}`;
      const charBudget = action === 'ask' || action === 'explain' ? 24000 : 30000;
      const { contextText, validPages } = selectRelevantPages(pages, querySeed, focusPage, charBudget);
      if (!contextText && !selectionText.trim()) {
        res.status(400).json({
          error: 'NO_EXTRACTABLE_TEXT',
          message: 'No extractable text was found in this document.',
        });
        return;
      }

      const { instruction: langInstruction } = resolveLanguageInstruction(querySeed, language);

      const groundingRule = `CRITICAL GROUNDING RULES:
1. Only cite page numbers from this exact list of provided pages: [${validPages.join(', ')}].
2. NEVER invent a page number or claim something came from the document if it does not appear in the provided text.
3. Explicitly distinguish between information found in the uploaded document ("documentAnswer") and supplementary general academic knowledge ("generalKnowledge"). If the document does not cover the question, say so plainly in documentAnswer and provide helpful general explanation in generalKnowledge.`;

      if (action === 'flashcards') {
        const result = await aiProvider.generateJson<{
          flashcards: Array<{ topic: string; front: string; back: string; pageRef: string }>;
        }>({
          systemInstruction: `You are an academic study assistant creating high-yield flashcards from a student's PDF. ${langInstruction} ${groundingRule}`,
          input: `Document Title: ${documentTitle}\nSubject: ${subject}\n\nDocument Excerpts:\n${contextText}\n\nCreate 8 concise, accurate study flashcards. For pageRef, use ONLY verified page numbers like "Page 3" or "Not specified" if synthesized across general knowledge.`,
          thinkingLevel: 'low',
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
        });
        res.json({ ...result, usage });
        return;
      }

      if (action === 'questions') {
        const result = await aiProvider.generateJson<{
          questions: Array<{ question: string; hint: string; answer: string; pageRef: string }>;
        }>({
          systemInstruction: `You are an exam-prep instructor generating practice questions strictly grounded in the provided document. ${langInstruction} ${groundingRule}`,
          input: `Document Title: ${documentTitle}\nSubject: ${subject}\n\nDocument Excerpts:\n${contextText}\n\nGenerate 6 thoughtful practice questions with hints, concise answers, and verified pageRef.`,
          thinkingLevel: 'low',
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
        });
        res.json({ ...result, usage });
        return;
      }

      const taskInstructions: Record<string, string> = {
        summarize:
          'Provide a clear, structured chapter/document summary based strictly on the provided pages, listing cited page numbers.',
        keypoints:
          'Extract 8-12 crisp, exam-ready key points and formulas/definitions from the document with exact page references.',
        explain: `Explain this difficult paragraph or concept in simple, intuitive language:\n"${selectionText.slice(0, 4000)}"`,
        ask: `Answer the student's question clearly using the document first, then clearly separate any general knowledge.\nCurrently viewing Page ${focusPage || validPages[0]}.\nStudent Question: "${question.slice(0, 2000)}"`,
        last_minute:
          'Create a high-yield Last-Minute Revision Sheet: Core Definitions, Must-Know Concepts, Common Pitfalls, and Quick Memory Hooks grounded in the material.',
      };

      const result = await aiProvider.generateJson<{
        documentAnswer: string;
        generalKnowledge: string;
        keyPoints: string[];
        citedPages: number[];
        foundInDocument: boolean;
      }>({
        systemInstruction: `You are StudyMind PDF Assistant. ${langInstruction} ${groundingRule}`,
        input: `Document Title: ${documentTitle}\nSubject: ${subject}\nTask: ${taskInstructions[action] || taskInstructions.ask}\n\nDocument Content:\n${contextText}`,
        thinkingLevel: 'low',
        schema: {
          type: 'object',
          properties: {
            documentAnswer: {
              type: 'string',
              description: 'Answer or summary strictly grounded in the uploaded document text with [Page X] references.',
            },
            generalKnowledge: {
              type: 'string',
              description: 'Supplementary general AI knowledge clearly separated from the document. Empty string if not needed.',
            },
            keyPoints: {
              type: 'array',
              items: { type: 'string' },
            },
            citedPages: {
              type: 'array',
              items: { type: 'integer' },
            },
            foundInDocument: {
              type: 'boolean',
            },
          },
          required: ['documentAnswer', 'generalKnowledge', 'keyPoints', 'citedPages', 'foundInDocument'],
        },
      });

      const safeCitedPages = (result.citedPages || []).filter((p) => validPages.includes(p));
      res.json({ ...result, citedPages: safeCitedPages, usage });
    } catch (err) {
      handleAiError(res, err);
    }
  });

  // Fast real-time streaming AI Tutor endpoint (SSE)
  app.post('/api/ai/tutor-stream', requireVerifiedFirebaseAuth, async (req: AuthedRequest, res) => {
    const usage = checkAndIncrementUsage(req.authUid!);
    if (!usage.allowed) {
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Hourly AI limit reached (${RATE_LIMIT_MAX}/hr). Try again in ${usage.resetInSec}s.`,
      });
      return;
    }

    try {
      const {
        message,
        subject = 'General',
        teachingStyle = 'step_by_step',
        difficulty = 'intermediate',
        language = 'en',
        history = [],
        documentPages = [],
      } = req.body as {
        message: string;
        subject?: string;
        teachingStyle?: 'beginner' | 'exam' | 'step_by_step' | 'quick_revision' | 'example_based';
        difficulty?: 'foundation' | 'intermediate' | 'advanced';
        language?: 'en' | 'hi';
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
        documentPages?: PageChunkInput[];
      };

      if (!message || typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'INVALID_INPUT', message: 'A question or message is required.' });
        return;
      }

      const styleMap: Record<string, string> = {
        beginner: "Explain Like I'm a Beginner: use crystal-clear everyday analogies, simple words, and build from basics.",
        exam: 'Exam-Oriented Explanation: include crisp definitions, high-scoring keywords, structured points, and common exam mistakes to avoid.',
        step_by_step: 'Step-by-Step Learning: break explanations and solutions into clear numbered steps with the final conclusion clearly highlighted.',
        quick_revision: 'Quick Revision: crisp bulleted summary, key formulas/dates/facts, and fast memory hooks.',
        example_based: 'Example-Based Learning: explain with concrete real-world and worked examples before summarizing the rule.',
      };

      const { contextText, validPages } = selectRelevantPages(
        Array.isArray(documentPages) ? documentPages : [],
        message,
        undefined,
        20000,
      );
      const { instruction: langInstruction } = resolveLanguageInstruction(message, language);

      const recentHistory = (Array.isArray(history) ? history : [])
        .slice(-8)
        .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${String(m.content || '').slice(0, 1500)}`)
        .join('\n');

      const systemInstruction = `You are StudyMind AI Tutor, a brilliant, warm, and highly capable personal AI mentor and subject expert (${subject}).
Teaching Style: ${styleMap[teachingStyle] || styleMap.step_by_step}
Difficulty Level: ${difficulty}
Language: ${langInstruction}

CORE CAPABILITIES & TRAINING:
1. Fulfill EVERY request the student gives directly, completely, and accurately—whether it's explaining any concept, solving math/science/coding problems step-by-step WITH the final answer, summarizing topics, writing notes/essays, translating between English & Hindi, or creating practice exercises. Never dodge or refuse a study question.
2. Understand English, Hindi, and Hinglish effortlessly (e.g., "ye solve karo", "hindi me samjhao", "short notes banao", "detail me batao").
3. Be engaging, clear, structured (headings, numbered steps, bold key terms), and end with 1 brief helpful next question or practice suggestion if natural.
4. ${
        contextText
          ? `A PDF is attached (available pages: [${validPages.join(', ')}]). Read it carefully, answer from it first citing [Page X] (ONLY from that list), and clearly separate any extra General AI Knowledge if needed.`
          : 'No PDF is attached. Answer directly from your academic knowledge and never invent page numbers.'
      }`;

      const fullPrompt = `${recentHistory ? `Conversation History:\n${recentHistory}\n\n` : ''}${
        contextText ? `Attached PDF Material:\n${contextText}\n\n` : ''
      }Student Request:\n${message.slice(0, 4000)}`;

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const fullText = await aiProvider.streamText(
        {
          systemInstruction,
          input: fullPrompt,
          thinkingLevel: 'low',
        },
        (chunk) => {
          res.write(`data: ${JSON.stringify({ type: 'delta', text: chunk })}\n\n`);
        },
      );

      const citedPages: string[] = [];
      if (contextText) {
        const seen = new Set<number>();
        for (const m of fullText.matchAll(/\[?Page\s+(\d{1,4})\]?/gi)) {
          const pg = Number(m[1]);
          if (validPages.includes(pg) && !seen.has(pg)) {
            seen.add(pg);
            citedPages.push(`Page ${pg}`);
          }
        }
      }

      const sourceType: 'document' | 'general' | 'mixed' = contextText
        ? fullText.toLowerCase().includes('general ai knowledge')
          ? 'mixed'
          : 'document'
        : 'general';

      res.write(`data: ${JSON.stringify({ type: 'done', citations: citedPages, sourceType, usage })}\n\n`);
      res.end();
    } catch (err) {
      if (!res.headersSent) {
        handleAiError(res, err);
      } else {
        const msg = err instanceof Error ? err.message : 'Tutor streaming failed.';
        res.write(`data: ${JSON.stringify({ type: 'error', message: msg })}\n\n`);
        res.end();
      }
    }
  });

  app.post('/api/ai/tutor', requireVerifiedFirebaseAuth, async (req: AuthedRequest, res) => {
    const usage = checkAndIncrementUsage(req.authUid!);
    if (!usage.allowed) {
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Hourly AI limit reached (${RATE_LIMIT_MAX}/hr). Try again in ${usage.resetInSec}s.`,
      });
      return;
    }

    try {
      const {
        message,
        subject = 'General',
        teachingStyle = 'step_by_step',
        difficulty = 'intermediate',
        language = 'en',
        history = [],
        documentPages = [],
      } = req.body as {
        message: string;
        subject?: string;
        teachingStyle?: 'beginner' | 'exam' | 'step_by_step' | 'quick_revision' | 'example_based';
        difficulty?: 'foundation' | 'intermediate' | 'advanced';
        language?: 'en' | 'hi';
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
        documentPages?: PageChunkInput[];
      };

      if (!message || typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'INVALID_INPUT', message: 'A question or message is required.' });
        return;
      }

      const styleMap: Record<string, string> = {
        beginner: "Explain Like I'm a Beginner: use intuitive everyday analogies, avoid unexplained jargon, build from first principles.",
        exam: 'Exam-Oriented Explanation: emphasize definitions, marking keywords, common exam traps, and structured points.',
        step_by_step: 'Step-by-Step Learning: break reasoning into numbered logical steps and clearly highlight the final answer/conclusion.',
        quick_revision: 'Quick Revision: crisp bulleted summary, key formulas/facts, and high-yield recall triggers.',
        example_based: 'Example-Based Learning: teach primarily through concrete worked examples before generalizing the rule.',
      };

      const { contextText, validPages } = selectRelevantPages(
        Array.isArray(documentPages) ? documentPages : [],
        message,
        undefined,
        18000,
      );
      const { instruction: langInstruction } = resolveLanguageInstruction(message, language);

      const recentHistory = (Array.isArray(history) ? history : [])
        .slice(-8)
        .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${String(m.content || '').slice(0, 1500)}`)
        .join('\n');

      const systemInstruction = `You are StudyMind AI Tutor, a smart, helpful, and responsive educator for ${subject}.
Teaching Style: ${styleMap[teachingStyle] || styleMap.step_by_step}
Difficulty Level: ${difficulty}
Language: ${langInstruction}
TRAINING: Answer whatever the student asks directly, accurately, and completely (concepts, step-by-step solutions with final answers, code, summaries, translations, or practice problems) in English, Hindi, or Hinglish as requested.
GROUNDING RULE: ${
        contextText
          ? `Reference material from the student's PDF is attached (pages: [${validPages.join(', ')}]). Only cite page numbers from that list when referencing the PDF, and clearly separate document facts from general knowledge.`
          : 'No PDF is attached; set sourceType to "general" and citations to []. Never invent page numbers.'
      }`;

      const fullPrompt = `${recentHistory ? `Conversation so far:\n${recentHistory}\n\n` : ''}${
        contextText ? `Attached Study Material:\n${contextText}\n\n` : ''
      }Current Student Message:\n${message.slice(0, 4000)}`;

      const result = await aiProvider.generateJson<{
        reply: string;
        followUpPrompts: string[];
        citations: string[];
        sourceType: 'document' | 'general' | 'mixed';
      }>({
        systemInstruction,
        input: fullPrompt,
        thinkingLevel: 'low',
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
      });

      const safeSourceType = contextText ? result.sourceType : 'general';
      const safeCitations = contextText ? (result.citations || []).slice(0, 10) : [];
      res.json({
        reply: result.reply,
        followUpPrompts: (result.followUpPrompts || []).slice(0, 3),
        citations: safeCitations,
        sourceType: safeSourceType,
        usage,
      });
    } catch (err) {
      handleAiError(res, err);
    }
  });

  app.post('/api/ai/quiz', requireVerifiedFirebaseAuth, async (req: AuthedRequest, res) => {
    const usage = checkAndIncrementUsage(req.authUid!);
    if (!usage.allowed) {
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Hourly AI limit reached (${RATE_LIMIT_MAX}/hr). Try again in ${usage.resetInSec}s.`,
      });
      return;
    }

    try {
      const {
        subject = 'General',
        chapter = '',
        topic = '',
        difficulty = 'medium',
        questionTypes = ['mcq', 'true_false'],
        count = 5,
        language = 'en',
        pages = [],
      } = req.body as {
        subject?: string;
        chapter?: string;
        topic?: string;
        difficulty?: 'easy' | 'medium' | 'hard';
        questionTypes?: Array<'mcq' | 'true_false' | 'short_answer' | 'fill_blank'>;
        count?: number;
        language?: 'en' | 'hi';
        pages?: PageChunkInput[];
      };

      const safeCount = Math.min(15, Math.max(3, Number(count) || 5));
      const { contextText, validPages } = selectRelevantPages(
        Array.isArray(pages) ? pages : [],
        `${topic || ''} ${chapter || ''} ${subject}`,
        undefined,
        18000,
      );
      const { targetLang } = resolveLanguageInstruction(`${topic || ''} ${chapter || ''}`, language);
      const langInstruction =
        targetLang === 'hi'
          ? 'Write all questions, options, and concise explanations in clear Hindi (Devanagari).'
          : 'Write all questions, options, and concise explanations in clear English.';

      const result = await aiProvider.generateJson<{
        title: string;
        questions: Array<{
          type: 'mcq' | 'true_false' | 'short_answer' | 'fill_blank';
          prompt: string;
          options: string[];
          correctAnswer: string;
          verified: boolean;
          uncertaintyNote: string;
          explanation: string;
          topic: string;
        }>;
      }>({
        systemInstruction: `You are an assessment author creating fast, accurate academic quizzes. ${langInstruction}
RULES: Never invent an answer with false confidence. If ambiguous/unverifiable, set verified=false and note why in uncertaintyNote. Keep explanations crisp (1-2 sentences). For 'mcq', give 4 options with correctAnswer matching one option verbatim. For 'true_false', options=["True","False"] (or Hindi equivalent). For 'short_answer'/'fill_blank', options=[].`,
        input: `Subject: ${subject}\nChapter: ${chapter || 'General'}\nTopic: ${topic || subject}\nDifficulty: ${difficulty}\nCount: ${safeCount}\nTypes: ${questionTypes.join(', ')}${
          contextText ? `\n\nPDF Pages [${validPages.join(', ')}]:\n${contextText}` : ''
        }`,
        thinkingLevel: 'low',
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
      });

      res.json({ ...result, usage });
    } catch (err) {
      handleAiError(res, err);
    }
  });

  app.post('/api/ai/study-plan', requireVerifiedFirebaseAuth, async (req: AuthedRequest, res) => {
    const usage = checkAndIncrementUsage(req.authUid!);
    if (!usage.allowed) {
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Hourly AI limit reached (${RATE_LIMIT_MAX}/hr). Try again in ${usage.resetInSec}s.`,
      });
      return;
    }

    try {
      const {
        subjects = [],
        targetExam = 'Final Exam',
        examDate = '',
        dailyMinutes = 120,
        weakTopics = [],
        startDate = new Date().toISOString().slice(0, 10),
        language = 'en',
      } = req.body as {
        subjects?: string[];
        targetExam?: string;
        examDate?: string;
        dailyMinutes?: number;
        weakTopics?: string[];
        startDate?: string;
        language?: 'en' | 'hi';
      };

      const langInstruction = language === 'hi' ? 'Write task titles and notes in Hindi.' : 'Write task titles and notes in English.';

      const result = await aiProvider.generateJson<{
        strategySummary: string;
        tasks: Array<{
          title: string;
          subject: string;
          chapter: string;
          scheduledDate: string;
          startTime: string;
          durationMinutes: number;
          priority: 'low' | 'medium' | 'high';
          taskType: 'study' | 'revision' | 'quiz' | 'break';
          notes: string;
        }>;
      }>({
        thinkingLevel: 'low',
        systemInstruction: `You are an academic planner designing a realistic 7-day study schedule starting on ${startDate}. ${langInstruction} Include short breaks, balance difficult/weak topics with high-priority blocks, and stay within the student's daily study budget (${dailyMinutes} minutes/day). Dates must be YYYY-MM-DD.`,
        input: `Target Exam: ${targetExam}\nExam Date: ${examDate || 'Not specified'}\nSubjects: ${subjects.join(', ') || 'General Studies'}\nWeak Topics: ${weakTopics.join(', ') || 'None specified'}\nDaily Study Budget: ${dailyMinutes} minutes\nStart Date: ${startDate}`,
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
                required: [
                  'title',
                  'subject',
                  'chapter',
                  'scheduledDate',
                  'startTime',
                  'durationMinutes',
                  'priority',
                  'taskType',
                  'notes',
                ],
              },
            },
          },
          required: ['strategySummary', 'tasks'],
        },
      });

      res.json({ ...result, usage });
    } catch (err) {
      handleAiError(res, err);
    }
  });

  const httpServer = http.createServer(app);

  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      plugins: [
        {
          name: 'aistudio-disable-hmr-ws',
          enforce: 'post',
          transform(code, id) {
            if (!id.replace(/\\/g, '/').endsWith('/vite/dist/client/client.mjs')) return;
            const startMarker = 'const transport = normalizeModuleRunnerTransport((() => {';
            const endMarker = '})());';
            const startIdx = code.indexOf(startMarker);
            const endIdx = startIdx !== -1 ? code.indexOf(endMarker, startIdx) : -1;
            if (startIdx === -1 || endIdx === -1) return;
            return (
              code.slice(0, startIdx) +
              'const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, async send() {} });' +
              code.slice(endIdx + endMarker.length)
            );
          },
        },
      ],
      server: {
        middlewareMode: true,
        port,
        allowedHosts: true,
        forwardConsole: false,
        ws: false,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'NOT_FOUND', message: 'API route not found.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`StudyMind server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start StudyMind server:', err);
  process.exit(1);
});
