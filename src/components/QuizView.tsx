import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Download, RotateCcw, Sparkles, XCircle } from 'lucide-react';
import { t } from '../i18n/translations';
import { generateAiQuiz, type AiStatusResponse } from '../services/aiClient';
import {
  completeQuizSession,
  createQuizSession,
  loadDocumentPages,
  logStudySession,
  updateQuestionBankAttempt,
} from '../services/firestoreData';
import { exportQuizToPdf } from '../services/pdfExport';
import type {
  LanguageCode,
  QuestionBankItem,
  QuestionType,
  QuizDifficulty,
  QuizQuestion,
  QuizSession,
  StudyDocument,
  UserProfile,
} from '../types/studymind';

interface QuizViewProps {
  uid: string;
  profile: UserProfile;
  language: LanguageCode;
  documents: StudyDocument[];
  quizzes: QuizSession[];
  questionBank: QuestionBankItem[];
  aiStatus: AiStatusResponse | null;
  onManageSubjects?: () => void;
}

export const QuizView: React.FC<QuizViewProps> = ({
  uid,
  profile,
  language,
  documents,
  quizzes,
  questionBank,
  aiStatus,
  onManageSubjects,
}) => {
  const [subTab, setSubTab] = useState<'create' | 'history' | 'bank'>('create');
  const [sourceType, setSourceType] = useState<'topic' | 'subject' | 'pdf'>('topic');
  const [sourceDocId, setSourceDocId] = useState(documents[0]?.id || '');
  const [subject, setSubject] = useState(profile.subjects[0] || 'General');
  const [chapter, setChapter] = useState('');
  const [topic, setTopic] = useState('');
  const [difficulty, setDifficulty] = useState<QuizDifficulty>('medium');
  const [count, setCount] = useState(5);
  const [timeLimitMin, setTimeLimitMin] = useState(10);
  const [selectedTypes, setSelectedTypes] = useState<QuestionType[]>(['mcq', 'true_false']);

  const [generating, setGenerating] = useState(false);
  const [genElapsed, setGenElapsed] = useState(0);
  const [error, setError] = useState('');

  // Active quiz state
  const [activeQuizId, setActiveQuizId] = useState('');
  const [activeQuizMeta, setActiveQuizMeta] = useState<{
    title: string;
    subject: string;
    chapter: string;
    topic: string;
    difficulty: QuizDifficulty;
    timeLimitSeconds: number;
  } | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [completedQuiz, setCompletedQuiz] = useState<QuizSession | null>(null);

  // Question bank filters
  const [bankFilter, setBankFilter] = useState<'all' | 'incorrect'>('all');
  const [bankSubject, setBankSubject] = useState('all');

  useEffect(() => {
    if (profile.subjects.length > 0 && !profile.subjects.includes(subject)) {
      setSubject(profile.subjects[0]);
    }
  }, [profile.subjects]);

  useEffect(() => {
    if (documents.length > 0 && !documents.some((d) => d.id === sourceDocId)) {
      setSourceDocId(documents[0].id);
    }
  }, [documents, sourceDocId]);

  useEffect(() => {
    if (!generating) {
      setGenElapsed(0);
      return;
    }
    const id = window.setInterval(() => setGenElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [generating]);

  useEffect(() => {
    if (!activeQuizId || completedQuiz || secondsLeft <= 0) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeQuizId, completedQuiz, secondsLeft]);

  const toggleType = (qt: QuestionType) => {
    setSelectedTypes((prev) =>
      prev.includes(qt) ? (prev.length > 1 ? prev.filter((x) => x !== qt) : prev) : [...prev, qt],
    );
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aiStatus?.configured) {
      setError(t(language, 'aiNotConfigured'));
      return;
    }
    setGenerating(true);
    setError('');
    setCompletedQuiz(null);
    try {
      const docPages =
        sourceType === 'pdf' && sourceDocId
          ? (await loadDocumentPages(uid, sourceDocId)).map((p) => ({ pageNumber: p.pageNumber, text: p.text }))
          : [];

      const res = await generateAiQuiz({
        subject,
        chapter: chapter.trim(),
        topic: topic.trim() || subject,
        difficulty,
        questionTypes: selectedTypes,
        count,
        language,
        pages: docPages,
      });

      if (!res.questions || res.questions.length === 0) {
        throw new Error('AI could not generate questions for this topic. Please try a clearer topic.');
      }

      const formattedQuestions: QuizQuestion[] = res.questions.map((q, idx) => ({
        id: `q_${idx + 1}`,
        type: q.type,
        prompt: q.prompt,
        options: q.options || [],
        correctAnswer: q.correctAnswer,
        userAnswer: '',
        isCorrect: false,
        verified: q.verified,
        uncertaintyNote: q.uncertaintyNote || '',
        explanation: q.explanation,
        topic: q.topic || topic || subject,
      }));

      const limitSec = timeLimitMin * 60;
      const quizId = await createQuizSession(uid, {
        title: res.title || `${subject} Quiz`,
        subject,
        chapter: chapter.trim(),
        topic: topic.trim() || subject,
        sourceType,
        sourceDocumentId: sourceType === 'pdf' ? sourceDocId : '',
        difficulty,
        timeLimitSeconds: limitSec,
        timeSpentSeconds: 0,
        status: 'in_progress',
        score: 0,
        totalQuestions: formattedQuestions.length,
        correctCount: 0,
        questions: formattedQuestions,
      });

      setActiveQuizId(quizId);
      setActiveQuizMeta({
        title: res.title || `${subject} Quiz`,
        subject,
        chapter: chapter.trim(),
        topic: topic.trim() || subject,
        difficulty,
        timeLimitSeconds: limitSec,
      });
      setQuestions(formattedQuestions);
      setSecondsLeft(limitSec);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quiz generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  const handleSubmitQuiz = async () => {
    if (!activeQuizId || !activeQuizMeta) return;
    const graded = questions.map((q) => {
      const normUser = q.userAnswer.trim().toLowerCase();
      const normCorrect = q.correctAnswer.trim().toLowerCase();
      const isCorrect =
        normUser.length > 0 &&
        (normUser === normCorrect || (q.type === 'short_answer' && normCorrect.includes(normUser) && normUser.length >= 3));
      return { ...q, isCorrect };
    });

    const correctCount = graded.filter((g) => g.isCorrect).length;
    const score = Math.round((correctCount / Math.max(1, graded.length)) * 100);
    const timeSpent = Math.max(1, activeQuizMeta.timeLimitSeconds - secondsLeft);

    await completeQuizSession(uid, activeQuizId, {
      timeSpentSeconds: timeSpent,
      score,
      correctCount,
      questions: graded,
      subject: activeQuizMeta.subject,
      difficulty: activeQuizMeta.difficulty,
    });

    await logStudySession(uid, profile, {
      subject: activeQuizMeta.subject,
      topic: activeQuizMeta.topic || 'AI Quiz',
      durationMinutes: Math.max(1, Math.round(timeSpent / 60)),
      mode: 'quiz',
      sessionDate: new Date().toISOString().slice(0, 10),
      completed: true,
    });

    setCompletedQuiz({
      id: activeQuizId,
      ownerId: uid,
      ...activeQuizMeta,
      sourceType,
      sourceDocumentId: '',
      timeSpentSeconds: timeSpent,
      status: 'completed',
      score,
      totalQuestions: graded.length,
      correctCount,
      questions: graded,
    });
    setActiveQuizId('');
  };

  const handleRetryIncorrect = async (quiz: QuizSession) => {
    const incorrect = quiz.questions.filter((q) => !q.isCorrect);
    if (incorrect.length === 0) return;
    const resetQs = incorrect.map((q, idx) => ({ ...q, id: `retry_${idx + 1}`, userAnswer: '', isCorrect: false }));
    const quizId = await createQuizSession(uid, {
      title: `Retry Incorrect · ${quiz.title}`,
      subject: quiz.subject,
      chapter: quiz.chapter,
      topic: quiz.topic,
      sourceType: quiz.sourceType,
      sourceDocumentId: quiz.sourceDocumentId,
      difficulty: quiz.difficulty,
      timeLimitSeconds: resetQs.length * 120,
      timeSpentSeconds: 0,
      status: 'in_progress',
      score: 0,
      totalQuestions: resetQs.length,
      correctCount: 0,
      questions: resetQs,
    });
    setSubTab('create');
    setCompletedQuiz(null);
    setActiveQuizId(quizId);
    setActiveQuizMeta({
      title: `Retry Incorrect · ${quiz.title}`,
      subject: quiz.subject,
      chapter: quiz.chapter,
      topic: quiz.topic,
      difficulty: quiz.difficulty,
      timeLimitSeconds: resetQs.length * 120,
    });
    setQuestions(resetQs);
    setSecondsLeft(resetQs.length * 120);
  };

  const filteredBank = questionBank.filter((item) => {
    if (bankFilter === 'incorrect' && item.incorrectCount === 0) return false;
    if (bankSubject !== 'all' && item.subject !== bankSubject) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">AI Quiz & Question Bank</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Timed adaptive quizzes · Uncertainty transparency · Incorrect answer retry · PDF export
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
          {(
            [
              ['create', 'Quiz Studio'],
              ['history', `History (${quizzes.length})`],
              ['bank', `Question Bank (${questionBank.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                subTab === id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {subTab === 'create' && (
        <div className="space-y-6">
          {!activeQuizId && !completedQuiz && (
            <form
              onSubmit={handleGenerate}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Source</label>
                  <select
                    value={sourceType}
                    onChange={(e) => setSourceType(e.target.value as 'topic' | 'subject' | 'pdf')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="topic">Custom Topic</option>
                    <option value="subject">Subject & Chapter</option>
                    <option value="pdf">Uploaded PDF</option>
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Subject</label>
                    {onManageSubjects && (
                      <button
                        type="button"
                        onClick={onManageSubjects}
                        className="text-[11px] font-medium text-blue-700 dark:text-sky-400 hover:underline"
                      >
                        Manage Subjects
                      </button>
                    )}
                  </div>
                  <select
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    {(profile.subjects.length ? profile.subjects : ['General']).map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                {sourceType === 'pdf' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Select PDF</label>
                    <select
                      value={sourceDocId}
                      onChange={(e) => setSourceDocId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      {documents.length === 0 && <option value="">No PDFs uploaded</option>}
                      {documents.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.title}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                      {sourceType === 'subject' ? 'Chapter Name' : 'Custom Topic'}
                    </label>
                    <input
                      type="text"
                      value={sourceType === 'subject' ? chapter : topic}
                      onChange={(e) => (sourceType === 'subject' ? setChapter(e.target.value) : setTopic(e.target.value))}
                      placeholder={sourceType === 'subject' ? 'e.g. Thermodynamics' : 'e.g. Bayes Theorem & Conditional Probability'}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Difficulty</label>
                  <select
                    value={difficulty}
                    onChange={(e) => setDifficulty(e.target.value as QuizDifficulty)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="easy">Easy</option>
                    <option value="medium">Medium</option>
                    <option value="hard">Hard</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Question Count</label>
                  <input
                    type="number"
                    min={3}
                    max={15}
                    value={count}
                    onChange={(e) => setCount(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Time Limit (Minutes)</label>
                  <input
                    type="number"
                    min={2}
                    max={60}
                    value={timeLimitMin}
                    onChange={(e) => setTimeLimitMin(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Question Types</label>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ['mcq', 'Multiple Choice'],
                      ['true_false', 'True / False'],
                      ['short_answer', 'Short Answer'],
                      ['fill_blank', 'Fill in the Blanks'],
                    ] as const
                  ).map(([qt, label]) => (
                    <button
                      key={qt}
                      type="button"
                      onClick={() => toggleType(qt)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-medium ${
                        selectedTypes.includes(qt)
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-sky-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/60 p-3 text-xs text-red-700 dark:text-red-200">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={generating || (sourceType === 'pdf' && !sourceDocId)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4" />
                {generating ? `Generating Quiz... (${genElapsed}s)` : t(language, 'generateQuiz')}
              </button>
            </form>
          )}

          {/* Active Timed Quiz */}
          {activeQuizId && activeQuizMeta && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{activeQuizMeta.title}</h2>
                  <p className="text-xs text-slate-500">
                    {activeQuizMeta.subject} · {activeQuizMeta.difficulty} · {questions.length} questions
                  </p>
                </div>
                <div className="flex items-center gap-2 text-sm font-mono tabular-nums text-slate-800 dark:text-slate-100">
                  <Clock className="w-4 h-4 text-blue-600" />
                  {String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:{String(secondsLeft % 60).padStart(2, '0')}
                </div>
              </div>

              <div className="space-y-6">
                {questions.map((q, idx) => (
                  <div key={q.id} className="space-y-3 pb-4 border-b border-slate-100 dark:border-slate-800 last:border-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {idx + 1}. {q.prompt}
                    </p>

                    {q.options.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {q.options.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() =>
                              setQuestions((prev) =>
                                prev.map((item) => (item.id === q.id ? { ...item, userAnswer: opt } : item)),
                              )
                            }
                            className={`text-left px-3.5 py-2.5 rounded-lg border text-xs transition-colors ${
                              q.userAnswer === opt
                                ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-sky-300 font-medium'
                                : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                            }`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={q.userAnswer}
                        onChange={(e) =>
                          setQuestions((prev) =>
                            prev.map((item) => (item.id === q.id ? { ...item, userAnswer: e.target.value } : item)),
                          )
                        }
                        placeholder="Type your answer..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      />
                    )}
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() => void handleSubmitQuiz()}
                className="px-6 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-medium hover:bg-blue-800"
              >
                Submit & Grade Quiz
              </button>
            </div>
          )}

          {/* Completed Quiz Review */}
          {completedQuiz && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {completedQuiz.title} — {completedQuiz.score}% ({completedQuiz.correctCount}/{completedQuiz.totalQuestions})
                  </h2>
                  <p className="text-xs text-slate-500">
                    Time spent: {Math.round(completedQuiz.timeSpentSeconds / 60)}m · {completedQuiz.subject}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {completedQuiz.questions.some((q) => !q.isCorrect) && (
                    <button
                      type="button"
                      onClick={() => void handleRetryIncorrect(completedQuiz)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-700 text-xs font-medium text-amber-800 dark:text-amber-300"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Retry Incorrect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => exportQuizToPdf(completedQuiz)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export PDF Report
                  </button>
                  <button
                    type="button"
                    onClick={() => setCompletedQuiz(null)}
                    className="px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium"
                  >
                    New Quiz
                  </button>
                </div>
              </div>

              <div className="space-y-4">
                {completedQuiz.questions.map((q, i) => (
                  <div key={q.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {i + 1}. {q.prompt}
                      </p>
                      {q.isCorrect ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                      )}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Your answer: <strong>{q.userAnswer || 'No answer'}</strong> · Correct answer:{' '}
                      <strong>{q.correctAnswer}</strong>
                    </p>
                    {!q.verified && q.uncertaintyNote && (
                      <div className="flex items-start gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>Verification Note: {q.uncertaintyNote}</span>
                      </div>
                    )}
                    <p className="text-xs text-slate-500 dark:text-slate-400">{q.explanation}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === 'history' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
          {quizzes.length === 0 ? (
            <p className="p-10 text-center text-sm text-slate-500">No completed quizzes yet.</p>
          ) : (
            quizzes.map((qz) => (
              <div key={qz.id} className="p-4 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{qz.title}</h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {qz.subject} · {qz.difficulty} · {qz.correctCount}/{qz.totalQuestions} correct ({qz.score}%)
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {qz.questions.some((q) => !q.isCorrect) && (
                    <button
                      type="button"
                      onClick={() => void handleRetryIncorrect(qz)}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 text-xs font-medium text-amber-800 dark:text-amber-300"
                    >
                      Retry Incorrect
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => exportQuizToPdf(qz)}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
                  >
                    Export PDF
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'bank' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setBankFilter('all')}
                className={`px-3 py-1 rounded text-xs font-medium ${bankFilter === 'all' ? 'bg-white dark:bg-slate-900' : ''}`}
              >
                All Questions
              </button>
              <button
                type="button"
                onClick={() => setBankFilter('incorrect')}
                className={`px-3 py-1 rounded text-xs font-medium ${bankFilter === 'incorrect' ? 'bg-white dark:bg-slate-900' : ''}`}
              >
                Missed / Weak
              </button>
            </div>
            <select
              value={bankSubject}
              onChange={(e) => setBankSubject(e.target.value)}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            >
              <option value="all">All Subjects</option>
              {(profile.subjects.length ? profile.subjects : ['General']).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-3">
            {filteredBank.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-slate-500">
                Complete quizzes to build your Smart Question Bank.
              </div>
            ) : (
              filteredBank.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>
                      {item.subject} · {item.topic} · {item.difficulty}
                    </span>
                    <span className="tabular-nums">
                      Attempts: {item.attemptsCount} · Missed: {item.incorrectCount}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100">{item.prompt}</p>
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">Answer: {item.correctAnswer}</p>
                  {item.options.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {item.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            void updateQuestionBankAttempt(
                              uid,
                              item,
                              opt,
                              opt.trim().toLowerCase() === item.correctAnswer.trim().toLowerCase(),
                            )
                          }
                          className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 text-xs hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Practice: {opt}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
