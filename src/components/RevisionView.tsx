import React, { useMemo, useState } from 'react';
import { Bell, Calendar, Download, Layers, Plus, RotateCw, Trash2 } from 'lucide-react';
import { deleteRevisionItem, logStudySession, saveRevisionItem } from '../services/firestoreData';
import { exportFlashcardsToPdf, exportSummaryToPdf } from '../services/pdfExport';
import type { RevisionItem, UserProfile } from '../types/studymind';

interface RevisionViewProps {
  uid: string;
  profile: UserProfile;
  revisions: RevisionItem[];
  onManageSubjects?: () => void;
}

export const RevisionView: React.FC<RevisionViewProps> = ({ uid, profile, revisions, onManageSubjects }) => {
  const [topic, setTopic] = useState('');
  const [subject, setSubject] = useState(profile.subjects[0] || 'General');
  const [chapter, setChapter] = useState('');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [customInterval, setCustomInterval] = useState(0);
  const [statusFilter, setStatusFilter] = useState<'all' | 'due' | 'weak' | 'stale'>('all');

  // Flashcard review mode
  const [reviewingId, setReviewingId] = useState<string>('');
  const [flipped, setFlipped] = useState(false);

  React.useEffect(() => {
    if (profile.subjects.length > 0 && !profile.subjects.includes(subject)) {
      setSubject(profile.subjects[0]);
    }
  }, [profile.subjects]);

  const nowMs = Date.now();
  const sevenDaysMs = 7 * 86400000;

  const stats = useMemo(() => {
    const nowIso = new Date().toISOString();
    const due = revisions.filter((r) => !r.nextReviewAt || r.nextReviewAt <= nowIso);
    const weak = revisions.filter((r) => r.status === 'weak');
    const stale = revisions.filter((r) => {
      if (!r.lastReviewedAt) return true;
      return nowMs - new Date(r.lastReviewedAt).getTime() > sevenDaysMs;
    });
    return { due, weak, stale };
  }, [revisions]);

  const filtered = useMemo(() => {
    const nowIso = new Date().toISOString();
    if (statusFilter === 'due') return revisions.filter((r) => !r.nextReviewAt || r.nextReviewAt <= nowIso);
    if (statusFilter === 'weak') return revisions.filter((r) => r.status === 'weak');
    if (statusFilter === 'stale') return stats.stale;
    return revisions;
  }, [revisions, statusFilter, stats.stale]);

  const activeCard = useMemo(
    () => revisions.find((r) => r.id === reviewingId) || stats.due[0] || revisions[0] || null,
    [revisions, reviewingId, stats.due],
  );

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || !front.trim() || !back.trim()) return;
    await saveRevisionItem(uid, {
      topic: topic.trim(),
      subject,
      chapter: chapter.trim(),
      front: front.trim(),
      back: back.trim(),
      status: 'weak',
      intervalDays: Math.max(1, customInterval || 1),
      customIntervalDays: customInterval,
      repetitions: 0,
      easeFactor: 2.5,
      nextReviewAt: new Date().toISOString(),
      lastReviewedAt: '',
      reviewCount: 0,
      linkedDocumentId: '',
    });
    setTopic('');
    setChapter('');
    setFront('');
    setBack('');
  };

  // SM-2 spaced repetition update
  const handleRateReview = async (item: RevisionItem, quality: 'again' | 'good' | 'easy') => {
    let repetitions = item.repetitions || 0;
    let ease = item.easeFactor || 2.5;
    let nextInterval = 1;
    let nextStatus: 'weak' | 'learning' | 'learned' = item.status;

    if (quality === 'again') {
      repetitions = 0;
      nextInterval = 1;
      ease = Math.max(1.3, ease - 0.2);
      nextStatus = 'weak';
    } else {
      repetitions += 1;
      if (item.customIntervalDays > 0) {
        nextInterval = item.customIntervalDays;
      } else if (repetitions === 1) {
        nextInterval = 1;
      } else if (repetitions === 2) {
        nextInterval = 3;
      } else {
        nextInterval = Math.round((item.intervalDays || 3) * (quality === 'easy' ? ease * 1.3 : ease));
      }
      if (quality === 'easy') ease = Math.min(3.5, ease + 0.15);
      nextStatus = repetitions >= 3 || quality === 'easy' ? 'learned' : 'learning';
    }

    const nowIso = new Date().toISOString();
    const nextReviewAt = new Date(Date.now() + nextInterval * 86400000).toISOString();

    await saveRevisionItem(
      uid,
      {
        ...item,
        status: nextStatus,
        intervalDays: nextInterval,
        repetitions,
        easeFactor: Number(ease.toFixed(2)),
        lastReviewedAt: nowIso,
        nextReviewAt,
        reviewCount: (item.reviewCount || 0) + 1,
      },
      item.id,
    );

    await logStudySession(uid, profile, {
      subject: item.subject || 'General',
      topic: item.topic,
      durationMinutes: 5,
      mode: 'revision',
      sessionDate: nowIso.slice(0, 10),
      completed: true,
    });

    setFlipped(false);
    setReviewingId('');
  };

  const handleLastMinuteExport = () => {
    const targets = stats.weak.length > 0 ? stats.weak : filtered;
    const summaryText = targets
      .map((item, idx) => `${idx + 1}. [${item.subject}] ${item.topic}\nQ: ${item.front}\nKey Point: ${item.back}`)
      .join('\n\n');
    exportSummaryToPdf('Last-Minute Revision Sheet', profile.targetExam || 'All Subjects', summaryText, []);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Smart Revision & Flashcards</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Spaced repetition · Customizable intervals · Last-minute revision mode · Printable cards
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={revisions.length === 0}
            onClick={handleLastMinuteExport}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Last-Minute Sheet PDF
          </button>
          <button
            type="button"
            disabled={revisions.length === 0}
            onClick={() => exportFlashcardsToPdf(filtered)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Printable Flashcards PDF
          </button>
        </div>
      </div>

      {/* Revision notifications summary strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-500">Due Today</p>
            <p className="text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">{stats.due.length}</p>
          </div>
          <Bell className="w-5 h-5 text-blue-600 dark:text-sky-400" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-500">Weak Topics</p>
            <p className="text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">{stats.weak.length}</p>
          </div>
          <Layers className="w-5 h-5 text-amber-600 dark:text-amber-400" />
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between">
          <div>
            <p className="text-xs text-slate-500">Not Revised Recently (&gt;7d)</p>
            <p className="text-xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">{stats.stale.length}</p>
          </div>
          <Calendar className="w-5 h-5 text-slate-500" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Flashcard Active Reviewer + Add Card */}
        <div className="lg:col-span-5 space-y-6">
          {activeCard && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>
                  {activeCard.subject} · {activeCard.topic}
                </span>
                <span className="tabular-nums">Status: {activeCard.status}</span>
              </div>

              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                className="w-full min-h-[160px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-6 text-left flex flex-col justify-between hover:border-blue-500 transition-colors"
              >
                <span className="text-[11px] text-slate-400">{flipped ? 'Answer / Explanation' : 'Prompt (Click to flip)'}</span>
                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap my-3">
                  {flipped ? activeCard.back : activeCard.front}
                </p>
                <span className="inline-flex items-center gap-1 text-xs text-blue-700 dark:text-sky-400">
                  <RotateCw className="w-3.5 h-3.5" /> Flip card
                </span>
              </button>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() => void handleRateReview(activeCard, 'again')}
                  className="py-2 rounded-lg border border-red-200 dark:border-red-800 text-xs font-medium text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  Weak (1d)
                </button>
                <button
                  type="button"
                  onClick={() => void handleRateReview(activeCard, 'good')}
                  className="py-2 rounded-lg border border-blue-200 dark:border-blue-800 text-xs font-medium text-blue-700 dark:text-sky-300 hover:bg-blue-50 dark:hover:bg-blue-950/40"
                >
                  Good ({activeCard.customIntervalDays || Math.max(1, activeCard.intervalDays * 2)}d)
                </button>
                <button
                  type="button"
                  onClick={() => void handleRateReview(activeCard, 'easy')}
                  className="py-2 rounded-lg border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                >
                  Learned
                </button>
              </div>
            </div>
          )}

          <form
            onSubmit={handleAdd}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Add Revision Topic / Flashcard</h2>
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
            <div className="grid grid-cols-2 gap-2">
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              >
                {(profile.subjects.length ? profile.subjects : ['General']).map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Topic name"
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={chapter}
                onChange={(e) => setChapter(e.target.value)}
                placeholder="Chapter (optional)"
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
              <input
                type="number"
                min={0}
                max={365}
                value={customInterval}
                onChange={(e) => setCustomInterval(Number(e.target.value))}
                placeholder="Custom interval days (0=auto)"
                title="Custom interval days (0 for adaptive SM-2)"
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
              />
            </div>
            <input
              type="text"
              required
              value={front}
              onChange={(e) => setFront(e.target.value)}
              placeholder="Front: Question or concept"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
            <textarea
              rows={2}
              required
              value={back}
              onChange={(e) => setBack(e.target.value)}
              placeholder="Back: Answer, formula, or key points"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800"
            >
              <Plus className="w-3.5 h-3.5" />
              Save Flashcard
            </button>
          </form>
        </div>

        {/* Deck list */}
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Revision Queue ({filtered.length})</h2>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {(
                [
                  ['all', 'All'],
                  ['due', 'Due Now'],
                  ['weak', 'Weak'],
                  ['stale', 'Stale'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStatusFilter(id)}
                  className={`px-2.5 py-1 rounded text-xs font-medium ${
                    statusFilter === id ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 max-h-[540px] overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-500">
                No flashcards in this view. Add topics manually or generate them from your PDFs.
              </p>
            ) : (
              filtered.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 flex items-start justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setReviewingId(item.id);
                      setFlipped(false);
                    }}
                    className="text-left flex-1 space-y-1"
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{item.front}</p>
                    <p className="text-[11px] text-slate-500">
                      {item.subject} · {item.topic} · Status: {item.status} · Next:{' '}
                      {item.nextReviewAt ? item.nextReviewAt.slice(0, 10) : 'Today'}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteRevisionItem(uid, item.id)}
                    aria-label="Delete flashcard"
                    className="p-1.5 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
