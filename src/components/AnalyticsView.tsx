import React, { useMemo } from 'react';
import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { exportProgressReportToPdf } from '../services/pdfExport';
import type {
  PlannerTask,
  QuestionBankItem,
  QuizSession,
  RevisionItem,
  StudySession,
  UserProfile,
} from '../types/studymind';

interface AnalyticsViewProps {
  profile: UserProfile;
  sessions: StudySession[];
  quizzes: QuizSession[];
  revisions: RevisionItem[];
  tasks: PlannerTask[];
  questionBank: QuestionBankItem[];
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  profile,
  sessions,
  quizzes,
  revisions,
  tasks,
  questionBank,
}) => {
  const analytics = useMemo(() => {
    const totalMinutes = sessions.reduce((a, s) => a + s.durationMinutes, 0);
    const totalHours = totalMinutes / 60;
    const completedQuizzes = quizzes.filter((q) => q.status === 'completed');
    const avgAccuracy = completedQuizzes.length
      ? completedQuizzes.reduce((a, q) => a + q.score, 0) / completedQuizzes.length
      : 0;
    const completedTasks = tasks.filter((t) => t.status === 'completed').length;
    const goalCompletionPct = tasks.length ? Math.round((completedTasks / tasks.length) * 100) : 0;

    const reviewedCount = revisions.filter((r) => r.reviewCount > 0).length;
    const revisionConsistency = revisions.length ? Math.round((reviewedCount / revisions.length) * 100) : 0;

    // Last 14 days daily study time
    const dailyData = Array.from({ length: 14 }, (_, idx) => {
      const d = new Date(Date.now() - (13 - idx) * 86400000);
      const dateStr = d.toISOString().slice(0, 10);
      const mins = sessions.filter((s) => s.sessionDate === dateStr).reduce((a, s) => a + s.durationMinutes, 0);
      return { date: dateStr.slice(5), minutes: mins };
    });

    // Progress Replay (quiz scores chronologically)
    const progressReplay = [...completedQuizzes]
      .reverse()
      .map((q, idx) => ({
        attempt: `#${idx + 1} ${q.subject.slice(0, 10)}`,
        score: q.score,
      }));

    // Subject breakdown
    const subjects = Array.from(
      new Set([
        ...profile.subjects,
        ...sessions.map((s) => s.subject).filter(Boolean),
        ...completedQuizzes.map((q) => q.subject).filter(Boolean),
      ]),
    );
    const subjectBreakdown = subjects.map((subj) => {
      const mins = sessions.filter((s) => s.subject === subj).reduce((a, s) => a + s.durationMinutes, 0);
      const sq = completedQuizzes.filter((q) => q.subject === subj);
      const acc = sq.length ? sq.reduce((a, q) => a + q.score, 0) / sq.length : 0;
      const revLearned = revisions.filter((r) => r.subject === subj && r.status === 'learned').length;
      const revTotal = revisions.filter((r) => r.subject === subj).length;
      const estimatedMastery = Math.round(
        (sq.length ? acc * 0.65 : 0) + (revTotal ? (revLearned / revTotal) * 35 : Math.min(35, mins / 5)),
      );
      return {
        subject: subj,
        minutes: mins,
        hours: Number((mins / 60).toFixed(1)),
        accuracy: Math.round(acc),
        estimatedMastery: Math.min(100, estimatedMastery),
      };
    });

    const weakSubjects = subjectBreakdown
      .filter((s) => s.accuracy > 0 && s.accuracy < 65)
      .map((s) => s.subject);

    const weakTopics = Array.from(
      new Set([
        ...questionBank.filter((q) => q.incorrectCount > 0).map((q) => `${q.subject}: ${q.topic}`),
        ...revisions.filter((r) => r.status === 'weak').map((r) => `${r.subject}: ${r.topic}`),
      ]),
    ).slice(0, 6);

    return {
      totalHours,
      avgAccuracy,
      completedTasks,
      goalCompletionPct,
      revisionConsistency,
      dailyData,
      progressReplay,
      subjectBreakdown,
      weakSubjects,
      weakTopics,
    };
  }, [sessions, quizzes, tasks, revisions, profile.subjects, questionBank]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Performance Analytics & Progress Replay</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Calculated directly from your study sessions, quiz history, and spaced repetition logs
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            exportProgressReportToPdf({
              studentName: profile.displayName,
              targetExam: profile.targetExam,
              totalHours: analytics.totalHours,
              avgAccuracy: analytics.avgAccuracy,
              streakDays: profile.studyStreakDays || 0,
              completedTasks: analytics.completedTasks,
              weakTopics: analytics.weakTopics,
              subjectBreakdown: analytics.subjectBreakdown,
            })
          }
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium"
        >
          <Download className="w-3.5 h-3.5" />
          Download Monthly Report PDF
        </button>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Total Study Time</p>
          <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {analytics.totalHours.toFixed(1)}h
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Average Quiz Accuracy</p>
          <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {analytics.avgAccuracy.toFixed(0)}%
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Revision Consistency</p>
          <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {analytics.revisionConsistency}%
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <p className="text-xs text-slate-500">Goal Completion</p>
          <p className="text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {analytics.goalCompletionPct}%
          </p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Daily Study Minutes (Last 14 Days)</h2>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.dailyData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="minutes" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Progress Replay (Quiz Score Trajectory)</h2>
          {analytics.progressReplay.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-xs text-slate-500">
              Complete quizzes to visualize your score progression over time.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={analytics.progressReplay}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.2} />
                  <XAxis dataKey="attempt" tick={{ fontSize: 11 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="score" stroke="#0284c7" strokeWidth={2.5} dot={{ r: 4 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Subject Mastery Estimates & Actionable Guidance */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Subject Breakdown & Practice Indicators</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Note: Mastery indicators are self-tracked estimates combining your quiz accuracy, revision status, and logged hours—not a standardized or scientifically validated exam score.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 pr-4 font-medium">Subject</th>
                <th className="py-2 pr-4 font-medium text-right">Hours Studied</th>
                <th className="py-2 pr-4 font-medium text-right">Quiz Accuracy</th>
                <th className="py-2 font-medium text-right">Practice Indicator</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {analytics.subjectBreakdown.map((row) => (
                <tr key={row.subject}>
                  <td className="py-2.5 pr-4 font-medium text-slate-800 dark:text-slate-200">{row.subject}</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">{row.hours}h</td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">{row.accuracy}%</td>
                  <td className="py-2.5 text-right tabular-nums">{row.estimatedMastery}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {analytics.weakSubjects.length > 0 && (
          <p className="text-xs text-amber-700 dark:text-amber-300">
            Actionable recommendation: Prioritize spaced repetition and targeted short quizzes in{' '}
            <strong>{analytics.weakSubjects.join(', ')}</strong> where quiz accuracy is below 65%.
          </p>
        )}
      </div>
    </div>
  );
};
