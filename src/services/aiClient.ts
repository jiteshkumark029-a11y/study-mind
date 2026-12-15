import { auth } from '../firebase/client';

export interface AiStatusResponse {
  configured: boolean;
  provider: string;
  model: string;
  ocrConfigured: boolean;
  usage: {
    usedThisHour: number;
    limitPerHour: number;
    remaining: number;
  };
}

async function postAuthed<T>(url: string, body: unknown, timeoutMs = 50000): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use AI features.');
  }
  const token = await user.getIdToken();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error((data as { message?: string; error?: string }).message || `Request failed (${res.status})`);
    }
    return data as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('AI request timed out. Please try again.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function fetchAiStatus(): Promise<AiStatusResponse> {
  const user = auth.currentUser;
  if (!user) {
    return {
      configured: false,
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      ocrConfigured: false,
      usage: { usedThisHour: 0, limitPerHour: 60, remaining: 60 },
    };
  }
  const token = await user.getIdToken();
  const res = await fetch('/api/ai/status', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string }).message || 'Unable to check AI service status');
  }
  return data as AiStatusResponse;
}

export async function analyzePdfWithAi(payload: {
  action: 'summarize' | 'explain' | 'keypoints' | 'flashcards' | 'questions' | 'ask' | 'last_minute';
  documentTitle: string;
  subject: string;
  language: 'en' | 'hi';
  pages: Array<{ pageNumber: number; text: string }>;
  question?: string;
  selectionText?: string;
  focusPage?: number;
}) {
  return postAuthed<{
    documentAnswer?: string;
    generalKnowledge?: string;
    keyPoints?: string[];
    citedPages?: number[];
    foundInDocument?: boolean;
    flashcards?: Array<{ topic: string; front: string; back: string; pageRef: string }>;
    questions?: Array<{ question: string; hint: string; answer: string; pageRef: string }>;
  }>('/api/ai/pdf-analyze', payload);
}

export async function streamAskPdfWithAi(
  payload: {
    documentTitle: string;
    subject: string;
    language: 'en' | 'hi';
    pages: Array<{ pageNumber: number; text: string }>;
    question: string;
    focusPage?: number;
    history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  },
  callbacks: {
    onDelta: (chunk: string) => void;
    onDone?: (meta: { citedPages: number[] }) => void;
  },
): Promise<{ text: string; citedPages: number[] }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use AI features.');
  }
  const token = await user.getIdToken();
  const res = await fetch('/api/ai/pdf-ask-stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error((errData as { message?: string }).message || `Request failed (${res.status})`);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Streaming response body unavailable.');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let citedPages: number[] = [];

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr) continue;
      try {
        const evt = JSON.parse(jsonStr) as
          | { type: 'delta'; text: string }
          | { type: 'done'; citedPages?: number[] }
          | { type: 'error'; message?: string };
        if (evt.type === 'delta' && evt.text) {
          fullText += evt.text;
          callbacks.onDelta(evt.text);
        } else if (evt.type === 'done') {
          citedPages = evt.citedPages || [];
          callbacks.onDone?.({ citedPages });
        } else if (evt.type === 'error') {
          throw new Error(evt.message || 'AI stream failed.');
        }
      } catch (e) {
        if (e instanceof Error && !e.message.includes('JSON')) {
          throw e;
        }
      }
    }
  }

  return { text: fullText, citedPages };
}

export async function runPageOcr(imageBase64: string, pageNumber: number) {
  return postAuthed<{ text: string }>('/api/ai/ocr', { imageBase64, pageNumber });
}

export async function askAiTutor(payload: {
  message: string;
  subject: string;
  teachingStyle: 'beginner' | 'exam' | 'step_by_step' | 'quick_revision' | 'example_based';
  difficulty: 'foundation' | 'intermediate' | 'advanced';
  language: 'en' | 'hi';
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  documentPages?: Array<{ pageNumber: number; text: string }>;
}) {
  return postAuthed<{
    reply: string;
    followUpPrompts: string[];
    citations: string[];
    sourceType: 'document' | 'general' | 'mixed';
  }>('/api/ai/tutor', payload);
}

export async function streamAskAiTutor(
  payload: {
    message: string;
    subject: string;
    teachingStyle: 'beginner' | 'exam' | 'step_by_step' | 'quick_revision' | 'example_based';
    difficulty: 'foundation' | 'intermediate' | 'advanced';
    language: 'en' | 'hi';
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    documentPages?: Array<{ pageNumber: number; text: string }>;
  },
  callbacks: {
    onDelta: (chunk: string) => void;
    onDone?: (meta: { citations: string[]; sourceType: 'document' | 'general' | 'mixed' }) => void;
  },
): Promise<{ text: string; citations: string[]; sourceType: 'document' | 'general' | 'mixed' }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to use AI features.');
  }
  const token = await user.getIdToken();
  const res = await fetch('/api/ai/tutor-stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => ({}));
    throw new Error((errData as { message?: string }).message || `Request failed (${res.status})`);
  }

  const reader = res.body?.getReader();
  if (!reader) {
    throw new Error('Streaming response body unavailable.');
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let citations: string[] = [];
  let sourceType: 'document' | 'general' | 'mixed' = 'general';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const jsonStr = trimmed.slice(5).trim();
      if (!jsonStr) continue;
      try {
        const evt = JSON.parse(jsonStr) as
          | { type: 'delta'; text: string }
          | { type: 'done'; citations?: string[]; sourceType?: 'document' | 'general' | 'mixed' }
          | { type: 'error'; message?: string };
        if (evt.type === 'delta' && evt.text) {
          fullText += evt.text;
          callbacks.onDelta(evt.text);
        } else if (evt.type === 'done') {
          citations = evt.citations || [];
          sourceType = evt.sourceType || 'general';
          callbacks.onDone?.({ citations, sourceType });
        } else if (evt.type === 'error') {
          throw new Error(evt.message || 'AI Tutor stream failed.');
        }
      } catch (e) {
        if (e instanceof Error && !e.message.includes('JSON')) {
          throw e;
        }
      }
    }
  }

  return { text: fullText, citations, sourceType };
}

export async function generateAiQuiz(payload: {
  subject: string;
  chapter: string;
  topic: string;
  difficulty: 'easy' | 'medium' | 'hard';
  questionTypes: Array<'mcq' | 'true_false' | 'short_answer' | 'fill_blank'>;
  count: number;
  language: 'en' | 'hi';
  pages?: Array<{ pageNumber: number; text: string }>;
}) {
  return postAuthed<{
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
  }>('/api/ai/quiz', payload);
}

export async function generateAiStudyPlan(payload: {
  subjects: string[];
  targetExam: string;
  examDate: string;
  dailyMinutes: number;
  weakTopics: string[];
  startDate: string;
  language: 'en' | 'hi';
}) {
  return postAuthed<{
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
  }>('/api/ai/study-plan', payload);
}
