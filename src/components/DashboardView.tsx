import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CalendarClock,
  CheckSquare,
  Clock,
  FileText,
  Flame,
  Pause,
  Play,
  RotateCcw,
  Target,
} from 'lucide-react';
import { t } from '../i18n/translations';
import { logStudySession } from '../services/firestoreData';
import type {
  LanguageCode,
  NavTab,
  PlannerTask,
  QuestionBankItem,
  QuizSession,
  RevisionItem,
  StudyDocument,
  StudyNote,
  StudySession,
  UserProfile,
} from '../types/studymind';

interface DashboardViewProps {
  uid: string;
  profile: UserProfile;
  language: LanguageCode;
  documents: StudyDocument[];
  notes: StudyNote[];
  quizzes: QuizSession[];
  questionBank: QuestionBankItem[];
  revisions: RevisionItem[];
  tasks: PlannerTask[];
  sessions: StudySession[];
  onNavigate: (tab: NavTab) => void;
  onManageSubjects?: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  uid,
  profile,
  language,
  documents,
  notes,
  quizzes,
  questionBank,
  revisions,
  tasks,
  sessions,
  onNavigate,
  onManageSubjects,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const weekAgoStr = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);

  // Focus Pomodoro Timer state
  const [focusMinutes, setFocusMinutes] = useState(25);
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [focusSubject, setFocusSubject] = useState(profile.subjects[0] || 'General');
  const [focusTopic, setFocusTopic] = useState('');
  const [savingSession, setSavingSession] = useState(false);
  const [sessionMsg, setSessionMsg] = useState('');

  useEffect(() => {
    if (profile.subjects.length > 0 && !profile.subjects.includes(focusSubject)) {
      setFocusSubject(profile.subjects[0]);
    }
  }, [profile.subjects]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          setRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const handleLogFocusSession = async () => {
    const elapsedMin = Math.max(1, Math.round((focusMinutes * 60 - secondsLeft) / 60) || focusMinutes);
    setSavingSession(true);
    setSessionMsg('');
    try {
      await logStudySession(uid, profile, {
        subject: focusSubject || 'General',
        topic: focusTopic.trim() || 'Pomodoro Focus Session',
        durationMinutes: elapsedMin,
        mode: 'pomodoro',
        sessionDate: todayStr,
        completed: true,
      });
      setSessionMsg(`Logged ${elapsedMin} minutes for ${focusSubject}.`);
      setRunning(false);
      setSecondsLeft(focusMinutes * 60);
      setFocusTopic('');
    } catch (err) {
      setSessionMsg(err instanceof Error ? err.message : 'Failed to log session.');
    } finally {
      setSavingSession(false);
    }
  };

  const stats = useMemo(() => {
    const todayMinutes = sessions
      .filter((s) => s.sessionDate === todayStr)
      .reduce((acc, s) => acc + s.durationMinutes, 0);
    const weeklyMinutes = sessions
      .filter((s) => s.sessionDate >= weekAgoStr)
      .reduce((acc, s) => acc + s.durationMinutes, 0);
    const pendingTasks = tasks.filter((tk) => tk.status !== 'completed');
    const completedTasks = tasks.filter((tk) => tk.status === 'completed');
    const nowIso = new Date().toISOString();
    const dueRevisions = revisions.filter((r) => !r.nextReviewAt || r.nextReviewAt <= nowIso);
    const examDaysLeft = profile.examDate
      ? Math.ceil((new Date(profile.examDate).getTime() - Date.now()) / 86400000)
      : null;

    // Weakness Detector: topics from incorrect questionBank + weak revisions
    const weakCounter = new Map<string, number>();
    for (const q of questionBank) {
      if (q.incorrectCount > 0) {
        const key = `${q.subject || 'General'} · ${q.topic || 'Concept'}`;
        weakCounter.set(key, (weakCounter.get(key) || 0) + q.incorrectCount);
      }
    }
    for (const r of revisions) {
      if (r.status === 'weak') {
        const key = `${r.subject || 'General'} · ${r.topic}`;
        weakCounter.set(key, (weakCounter.get(key) || 0) + 2);
      }
    }
    const weakTopics = [...weakCounter.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, score]) => ({ name, score }));

    // Subject progress (tasks completed + study minutes)
    const subjectList = Array.from(
      new Set([
        ...profile.subjects,
        ...tasks.map((tk) => tk.subject).filter(Boolean),
        ...sessions.map((s) => s.subject).filter(Boolean),
      ]),
    ).slice(0, 6);

    const subjectProgress = subjectList.map((subj) => {
      const subjTasks = tasks.filter((tk) => tk.subject === subj);
      const subjDone = subjTasks.filter((tk) => tk.status === 'completed').length;
      const subjMin = sessions.filter((s) => s.subject === subj).reduce((a, b) => a + b.durationMinutes, 0);
      const subjQuizzes = quizzes.filter((q) => q.subject === subj && q.status === 'completed');
      const avgScore = subjQuizzes.length
        ? Math.round(subjQuizzes.reduce((a, b) => a + b.score, 0) / subjQuizzes.length)
        : null;
      const pct = subjTasks.length ? Math.round((subjDone / subjTasks.length) * 100) : Math.min(100, Math.round((subjMin / 120) * 100));
      return { subject: subj, minutes: subjMin, done: subjDone, total: subjTasks.length, avgScore, pct };
    });

    // Learning Gap Finder: subjects with 0 recent sessions and 0 completed tasks
    const learningGaps = profile.subjects.filter((subj) => {
      const hasSession = sessions.some((s) => s.subject === subj && s.sessionDate >= weekAgoStr);
      const hasDoneTask = tasks.some((tk) => tk.subject === subj && tk.status === 'completed');
      return !hasSession && !hasDoneTask;
    });

    return {
      todayMinutes,
      weeklyHours: (weeklyMinutes / 60).toFixed(1),
      pendingCount: pendingTasks.length,
      completedCount: completedTasks.length,
      dueRevisionsCount: dueRevisions.length,
      examDaysLeft,
      weakTopics,
      subjectProgress,
      learningGaps,
    };
  }, [sessions, tasks, revisions, profile, questionBank, quizzes, todayStr, weekAgoStr]);

  const targetPct = Math.min(100, Math.round((stats.todayMinutes / Math.max(1, profile.dailyStudyTargetMinutes)) * 100));
  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div className="space-y-8">
      {/* Header summary */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {profile.targetExam || 'Personal Study Workspace'} · {profile.educationLevel || 'Student'}
          </p>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1">
            {language === 'hi' ? `नमस्ते, ${profile.displayName}` : `Welcome back, ${profile.displayName}`}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('pdf')}
            className="px-4 py-2 rounded-lg text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
          >
            {t(language, 'uploadPdf')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('quiz')}
            className="px-4 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            {t(language, 'generateQuiz')}
          </button>
        </div>
      </div>

      {/* Top 4 KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t(language, 'studiedToday')}</span>
            <Target className="w-4 h-4 text-blue-600 dark:text-sky-400" />
          </div>
          <div className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {stats.todayMinutes}m <span className="text-sm font-normal text-slate-500">/ {profile.dailyStudyTargetMinutes}m</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div className="h-full bg-blue-600 dark:bg-sky-400 transition-all" style={{ width: `${targetPct}%` }} />
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t(language, 'weeklyHours')}</span>
            <Clock className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {stats.weeklyHours} <span className="text-sm font-normal text-slate-500">hrs</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {sessions.length} total sessions logged
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t(language, 'studyStreak')}</span>
            <Flame className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {profile.studyStreakDays || 0} <span className="text-sm font-normal text-slate-500">days</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {stats.dueRevisionsCount} {t(language, 'revisionDue').toLowerCase()}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{t(language, 'upcomingExam')}</span>
            <CalendarClock className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {stats.examDaysLeft !== null ? (stats.examDaysLeft >= 0 ? `${stats.examDaysLeft}d` : 'Past') : '—'}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {profile.examDate ? `${profile.targetExam || 'Exam'} · ${profile.examDate}` : 'Set exam date in Settings'}
          </p>
        </div>
      </div>

      {/* Focus Pomodoro & Tasks / Subject Progress */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Focus Session Pomodoro Widget */}
        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Focus Session</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">Customizable Pomodoro timer synced to study logs</p>
            </div>
            <select
              value={focusMinutes}
              onChange={(e) => {
                const val = Number(e.target.value);
                setFocusMinutes(val);
                setRunning(false);
                setSecondsLeft(val * 60);
              }}
              aria-label="Focus duration"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200"
            >
              <option value={15}>15 min</option>
              <option value={25}>25 min</option>
              <option value={45}>45 min</option>
              <option value={60}>60 min</option>
            </select>
          </div>

          <div className="py-4 text-center border-y border-slate-100 dark:border-slate-800">
            <div className="text-4xl font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100 tracking-tight">
              {mm}:{ss}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <select
              value={focusSubject}
              onChange={(e) => setFocusSubject(e.target.value)}
              aria-label="Focus subject"
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
            >
              {(profile.subjects.length ? profile.subjects : ['General']).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={focusTopic}
              onChange={(e) => setFocusTopic(e.target.value)}
              placeholder="Topic (optional)"
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-100"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRunning((r) => !r)}
              className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90"
            >
              {running ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {running ? 'Pause' : 'Start'}
            </button>
            <button
              type="button"
              onClick={() => {
                setRunning(false);
                setSecondsLeft(focusMinutes * 60);
              }}
              aria-label="Reset timer"
              className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={savingSession}
              onClick={() => void handleLogFocusSession()}
              className="px-3.5 py-2.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 whitespace-nowrap"
            >
              {savingSession ? 'Saving...' : 'Log Session'}
            </button>
          </div>
          {sessionMsg && <p className="text-xs text-emerald-700 dark:text-emerald-400">{sessionMsg}</p>}
        </div>

        {/* Subject-wise Progress */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t(language, 'subjectProgress')}</h2>
            <div className="flex items-center gap-3">
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {stats.completedCount} {t(language, 'completedLessons').toLowerCase()} · {stats.pendingCount} pending
              </span>
              {onManageSubjects && (
                <button
                  type="button"
                  onClick={onManageSubjects}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-blue-700 dark:text-sky-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
                >
                  {language === 'hi' ? 'विषय प्रबंधित करें' : 'Manage Subjects'}
                </button>
              )}
            </div>
          </div>

          {stats.subjectProgress.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Add subjects or log study tasks to track subject progress.
              </p>
              <div className="flex items-center justify-center gap-4">
                {onManageSubjects && (
                  <button
                    type="button"
                    onClick={onManageSubjects}
                    className="px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800"
                  >
                    {language === 'hi' ? 'विषय जोड़ें / संपादित करें' : 'Add / Manage Subjects'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('planner')}
                  className="text-xs font-medium text-blue-700 dark:text-sky-400 hover:underline"
                >
                  Open Study Planner
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {stats.subjectProgress.map((sp) => (
                <div key={sp.subject} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200">{sp.subject}</span>
                    <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                      {sp.minutes}m studied · {sp.done}/{sp.total} tasks{sp.avgScore !== null ? ` · ${sp.avgScore}% quiz avg` : ''}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 dark:bg-sky-400 transition-all"
                      style={{ width: `${Math.max(4, sp.pct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom 3-column insight grid: Weakness Detector & Gaps, Recent Notes/PDFs, Pending Tasks */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Weakness Detector & Learning Gap Finder */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Weakness & Gap Finder</h2>
            <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
          </div>

          {stats.weakTopics.length === 0 && stats.learningGaps.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              No recurring weak topics detected yet. Complete quizzes or mark difficult flashcards in Revision to surface targeted focus areas.
            </p>
          ) : (
            <div className="space-y-3">
              {stats.weakTopics.map((wt) => (
                <div
                  key={wt.name}
                  className="flex items-center justify-between text-xs py-2 border-b border-slate-100 dark:border-slate-800 last:border-0"
                >
                  <span className="text-slate-800 dark:text-slate-200 truncate pr-2">{wt.name}</span>
                  <span className="text-amber-700 dark:text-amber-400 tabular-nums shrink-0">Needs review</span>
                </div>
              ))}
              {stats.learningGaps.length > 0 && (
                <div className="pt-2">
                  <p className="text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Unstarted subjects this week:
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{stats.learningGaps.join(' · ')}</p>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => onNavigate('revision')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-sky-400 hover:underline"
          >
            Review due flashcards <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Recent Notes & Uploaded PDFs */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t(language, 'recentMaterials')}</h2>
            <BookOpen className="w-4 h-4 text-blue-600 dark:text-sky-400" />
          </div>

          {documents.length === 0 && notes.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Your study library is empty. Upload a PDF chapter or write your first structured note.
            </p>
          ) : (
            <div className="space-y-2.5">
              {documents.slice(0, 3).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onNavigate('pdf')}
                  className="w-full flex items-center justify-between text-left py-2 border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded px-1"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 text-slate-400 shrink-0" />
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">{d.title}</span>
                  </div>
                  <span className="text-xs text-slate-500 tabular-nums shrink-0">{d.pageCount}p</span>
                </button>
              ))}
              {notes.slice(0, 3).map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => onNavigate('notes')}
                  className="w-full flex items-center justify-between text-left py-2 border-b border-slate-100 dark:border-slate-800 last:border-0 hover:bg-slate-50 dark:hover:bg-slate-800/50 rounded px-1"
                >
                  <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate pr-2">{n.title}</span>
                  <span className="text-xs text-slate-500 shrink-0">{n.subject || 'Note'}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Pending Tasks */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{t(language, 'pendingTasks')}</h2>
            <CheckSquare className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          </div>

          {tasks.filter((tk) => tk.status !== 'completed').length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              No pending study tasks. Generate a weekly timetable in Study Planner.
            </p>
          ) : (
            <div className="space-y-2.5">
              {tasks
                .filter((tk) => tk.status !== 'completed')
                .slice(0, 5)
                .map((tk) => (
                  <div
                    key={tk.id}
                    className="flex items-center justify-between text-xs py-2 border-b border-slate-100 dark:border-slate-800 last:border-0"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="font-medium text-slate-800 dark:text-slate-200 truncate">{tk.title}</p>
                      <p className="text-slate-500 dark:text-slate-400">
                        {tk.subject} · {tk.scheduledDate}
                      </p>
                    </div>
                    <span className="text-slate-600 dark:text-slate-300 tabular-nums shrink-0">{tk.durationMinutes}m</span>
                  </div>
                ))}
            </div>
          )}

          <button
            type="button"
            onClick={() => onNavigate('planner')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-sky-400 hover:underline"
          >
            Open Study Planner <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
