import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, MessageSquarePlus, Send } from 'lucide-react';
import { t } from '../i18n/translations';
import { streamAskAiTutor, type AiStatusResponse } from '../services/aiClient';
import { addTutorMessage, createTutorThread, loadDocumentPages, loadTutorMessages } from '../services/firestoreData';
import type {
  DifficultyLevel,
  LanguageCode,
  StudyDocument,
  TeachingStyle,
  TutorMessage,
  TutorThread,
  UserProfile,
} from '../types/studymind';

interface AiTutorViewProps {
  uid: string;
  profile: UserProfile;
  language: LanguageCode;
  threads: TutorThread[];
  documents: StudyDocument[];
  aiStatus: AiStatusResponse | null;
}

const TEACHING_STYLES: Array<{ value: TeachingStyle; label: string; hiLabel: string }> = [
  { value: 'beginner', label: "Explain Like I'm a Beginner", hiLabel: 'शुरुआती स्तर (सरल भाषा)' },
  { value: 'exam', label: 'Exam-Oriented Explanation', hiLabel: 'परीक्षा-उन्मुख व्याख्या' },
  { value: 'step_by_step', label: 'Step-by-Step Learning', hiLabel: 'चरण-दर-चरण सीखना' },
  { value: 'quick_revision', label: 'Quick Revision', hiLabel: 'त्वरित रिवीज़न' },
  { value: 'example_based', label: 'Example-Based Learning', hiLabel: 'उदाहरण आधारित सीखना' },
];

export const AiTutorView: React.FC<AiTutorViewProps> = ({
  uid,
  profile,
  language,
  threads,
  documents,
  aiStatus,
}) => {
  const [activeThreadId, setActiveThreadId] = useState<string>('');
  const [messages, setMessages] = useState<TutorMessage[]>([]);
  const [subject, setSubject] = useState(profile.subjects[0] || 'General');
  const [teachingStyle, setTeachingStyle] = useState<TeachingStyle>('step_by_step');
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('intermediate');
  const [tutorLang, setTutorLang] = useState<LanguageCode>(language);
  const [attachedDocId, setAttachedDocId] = useState('');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [followUps, setFollowUps] = useState<string[]>([]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setTutorLang(language);
  }, [language]);

  useEffect(() => {
    if (profile.subjects.length > 0 && !profile.subjects.includes(subject)) {
      setSubject(profile.subjects[0]);
    }
  }, [profile.subjects]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length, messages[messages.length - 1]?.content.length]);

  useEffect(() => {
    if (!activeThreadId && threads.length > 0) {
      setActiveThreadId(threads[0].id);
    }
  }, [threads, activeThreadId]);

  useEffect(() => {
    if (!activeThreadId) {
      setMessages([]);
      return;
    }
    loadTutorMessages(uid, activeThreadId)
      .then((msgs) => setMessages(msgs))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load conversation.'));
  }, [uid, activeThreadId]);

  const handleNewThread = async () => {
    setError('');
    const title = `${subject} · ${TEACHING_STYLES.find((s) => s.value === teachingStyle)?.label.slice(0, 32) || 'Tutor'}`;
    const id = await createTutorThread(uid, {
      title,
      subject,
      teachingStyle,
      language: tutorLang,
      difficulty,
    });
    setActiveThreadId(id);
    setMessages([]);
    setFollowUps([]);
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text) return;
    if (!aiStatus?.configured) {
      setError(t(language, 'aiNotConfigured'));
      return;
    }

    setSending(true);
    setError('');
    if (!overrideText) setInput('');

    try {
      let threadId = activeThreadId;
      if (!threadId) {
        threadId = await createTutorThread(uid, {
          title: text.slice(0, 60),
          subject,
          teachingStyle,
          language: tutorLang,
          difficulty,
        });
        setActiveThreadId(threadId);
      }

      const userMsgLocal: TutorMessage = {
        id: `local_${Date.now()}`,
        ownerId: uid,
        threadId,
        role: 'user',
        content: text,
        teachingStyle,
        language: tutorLang,
        citations: [],
        sourceType: attachedDocId ? 'document' : 'general',
        createdAt: null,
      };
      setMessages((prev) => [...prev, userMsgLocal]);

      await addTutorMessage(uid, threadId, {
        role: 'user',
        content: text,
        teachingStyle,
        language: tutorLang,
        citations: [],
        sourceType: attachedDocId ? 'document' : 'general',
      });

      const docPages = attachedDocId
        ? (await loadDocumentPages(uid, attachedDocId)).map((p) => ({ pageNumber: p.pageNumber, text: p.text }))
        : [];

      const assistantMsgId = `local_a_${Date.now()}`;
      const streamingPlaceholder: TutorMessage = {
        id: assistantMsgId,
        ownerId: uid,
        threadId,
        role: 'assistant',
        content: '',
        teachingStyle,
        language: tutorLang,
        citations: [],
        sourceType: attachedDocId ? 'document' : 'general',
        createdAt: null,
      };
      setMessages((prev) => [...prev, streamingPlaceholder]);

      const history = [...messages, userMsgLocal].map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const res = await streamAskAiTutor(
        {
          message: text,
          subject,
          teachingStyle,
          difficulty,
          language: tutorLang,
          history,
          documentPages: docPages,
        },
        {
          onDelta: (chunk) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, content: m.content + chunk } : m)),
            );
          },
          onDone: ({ citations, sourceType }) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, citations, sourceType } : m,
              ),
            );
          },
        },
      );

      await addTutorMessage(uid, threadId, {
        role: 'assistant',
        content: res.text,
        teachingStyle,
        language: tutorLang,
        citations: res.citations,
        sourceType: res.sourceType,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tutor response failed.');
      setMessages((prev) => prev.filter((m) => !(m.role === 'assistant' && !m.content.trim())));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Left controls & threads */}
      <div className="lg:col-span-4 space-y-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">AI Tutor</h1>
            <button
              type="button"
              onClick={() => void handleNewThread()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              New Chat
            </button>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Teaching Style</label>
              <select
                value={teachingStyle}
                onChange={(e) => setTeachingStyle(e.target.value as TeachingStyle)}
                className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                {TEACHING_STYLES.map((st) => (
                  <option key={st.value} value={st.value}>
                    {tutorLang === 'hi' ? st.hiLabel : st.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Subject</label>
                <select
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  {(profile.subjects.length ? profile.subjects : ['General']).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Difficulty</label>
                <select
                  value={difficulty}
                  onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="foundation">Foundation</option>
                  <option value="intermediate">Intermediate</option>
                  <option value="advanced">Advanced</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Language</label>
                <select
                  value={tutorLang}
                  onChange={(e) => setTutorLang(e.target.value as LanguageCode)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="en">English</option>
                  <option value="hi">हिन्दी (Hindi)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Attach PDF</label>
                <select
                  value={attachedDocId}
                  onChange={(e) => setAttachedDocId(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="">None (General)</option>
                  {documents.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400">Recent Sessions</h2>
            <div className="space-y-1 max-h-56 overflow-y-auto">
              {threads.map((th) => (
                <button
                  key={th.id}
                  type="button"
                  onClick={() => setActiveThreadId(th.id)}
                  className={`w-full text-left px-3 py-2 rounded-lg text-xs transition-colors ${
                    activeThreadId === th.id
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-sky-300 font-medium'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <div className="truncate">{th.title}</div>
                  <div className="text-[11px] text-slate-400">{th.subject} · {th.language.toUpperCase()}</div>
                </button>
              ))}
              {threads.length === 0 && <p className="text-xs text-slate-400">Start your first tutor thread.</p>}
            </div>
          </div>
        </div>
      </div>

      {/* Right chat workspace */}
      <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col min-h-[540px]">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <BookOpen className="w-4 h-4 text-blue-600 dark:text-sky-400" />
            <span>Socratic reasoning mode · Guides understanding step by step</span>
          </div>
          <span className="text-xs text-slate-400">{tutorLang === 'hi' ? 'हिन्दी' : 'English'}</span>
        </div>

        <div className="flex-1 p-6 space-y-4 overflow-y-auto max-h-[520px]">
          {messages.length === 0 && (
            <div className="py-12 text-center space-y-4">
              <p className="text-sm text-slate-600 dark:text-slate-300 max-w-md mx-auto">
                Ask any concept, request worked examples, or share a homework problem to learn the reasoning step by step.
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                {[
                  'Explain Bayes Theorem with a real example',
                  'Newton के तीनों नियम आसान हिन्दी में समझाएं',
                  'Walk me through solving quadratic equations step by step',
                  'Give me 3 practice problems on Photosynthesis',
                ].map((starter) => (
                  <button
                    key={starter}
                    type="button"
                    onClick={() => void handleSend(starter)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {starter}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m) => (
            <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed space-y-2 ${
                  m.role === 'user'
                    ? 'bg-blue-700 text-white'
                    : 'border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-200'
                }`}
              >
                <p className="whitespace-pre-wrap">{m.content || (sending ? 'Thinking and writing...' : '')}</p>
                {m.role === 'assistant' && m.content && (
                  <div className="text-[11px] text-slate-400 pt-1 border-t border-slate-200/60 dark:border-slate-800">
                    Source: {m.sourceType === 'document' ? 'Uploaded PDF' : m.sourceType === 'mixed' ? 'PDF + General Knowledge' : 'General AI Knowledge'}
                    {m.citations.length > 0 ? ` · ${m.citations.join(', ')}` : ''}
                  </div>
                )}
              </div>
            </div>
          ))}

          <div ref={chatEndRef} />
          {error && (
            <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/60 p-3 text-xs text-red-700 dark:text-red-200">
              {error}
            </div>
          )}
        </div>

        {followUps.length > 0 && (
          <div className="px-6 py-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-2">
            {followUps.map((f, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => void handleSend(f)}
                className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {f}
              </button>
            ))}
          </div>
        )}

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && input.trim() && !sending) void handleSend();
            }}
            placeholder={t(language, 'tutorPlaceholder')}
            className="flex-1 px-4 py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
          />
          <button
            type="button"
            disabled={sending || !input.trim()}
            onClick={() => void handleSend()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-medium disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
            Send
          </button>
        </div>
      </div>
    </div>
  );
};
