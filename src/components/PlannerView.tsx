import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Circle, Download, Plus, RefreshCw, Sparkles, Trash2 } from 'lucide-react';
import { generateAiStudyPlan, type AiStatusResponse } from '../services/aiClient';
import { deletePlannerTask, savePlannerTask } from '../services/firestoreData';
import { exportTimetableToPdf } from '../services/pdfExport';
import type { LanguageCode, PlannerTask, RevisionItem, UserProfile } from '../types/studymind';

interface PlannerViewProps {
  uid: string;
  profile: UserProfile;
  language: LanguageCode;
  tasks: PlannerTask[];
  revisions: RevisionItem[];
  aiStatus: AiStatusResponse | null;
  onManageSubjects?: () => void;
}

export const PlannerView: React.FC<PlannerViewProps> = ({
  uid,
  profile,
  language,
  tasks,
  revisions,
  aiStatus,
  onManageSubjects,
}) => {
  const todayStr = new Date().toISOString().slice(0, 10);
  const [viewMode, setViewMode] = useState<'daily' | 'weekly'>('weekly');
  const [selectedDate, setSelectedDate] = useState(todayStr);

  // Manual task creation
  const [title, setTitle] = useState('');
  const [subject, setSubject] = useState(profile.subjects[0] || 'General');
  const [chapter, setChapter] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [durationMinutes, setDurationMinutes] = useState(45);
  const [priority, setPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [taskType, setTaskType] = useState<'study' | 'revision' | 'quiz' | 'break'>('study');

  // AI Plan generator
  const [generating, setGenerating] = useState(false);
  const [planNote, setPlanNote] = useState('');
  const [dragTaskId, setDragTaskId] = useState<string>('');

  React.useEffect(() => {
    if (profile.subjects.length > 0 && !profile.subjects.includes(subject)) {
      setSubject(profile.subjects[0]);
    }
  }, [profile.subjects]);

  const weekDates = useMemo(() => {
    const start = new Date(selectedDate);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(start.getTime() + i * 86400000);
      return d.toISOString().slice(0, 10);
    });
  }, [selectedDate]);

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    await savePlannerTask(uid, {
      title: title.trim(),
      subject,
      chapter: chapter.trim(),
      scheduledDate: selectedDate,
      startTime,
      durationMinutes,
      priority,
      status: 'pending',
      taskType,
      notes: '',
      sortOrder: tasks.length + 1,
    });
    setTitle('');
    setChapter('');
  };

  const handleToggleTask = async (task: PlannerTask) => {
    await savePlannerTask(
      uid,
      {
        ...task,
        status: task.status === 'completed' ? 'pending' : 'completed',
      },
      task.id,
    );
  };

  const handleRescheduleIncomplete = async () => {
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    const overdue = tasks.filter((tk) => tk.status !== 'completed' && tk.scheduledDate < todayStr);
    for (const tk of overdue) {
      await savePlannerTask(
        uid,
        {
          ...tk,
          scheduledDate: tomorrow,
          status: 'rescheduled',
        },
        tk.id,
      );
    }
    setPlanNote(
      overdue.length > 0
        ? `Rescheduled ${overdue.length} incomplete past tasks to ${tomorrow}.`
        : 'No overdue incomplete tasks to reschedule.',
    );
  };

  const handleGenerateExamPlan = async () => {
    if (!aiStatus?.configured) {
      setPlanNote('AI provider is not configured on the server.');
      return;
    }
    setGenerating(true);
    setPlanNote('');
    try {
      const weakTopics = revisions.filter((r) => r.status === 'weak').map((r) => r.topic).slice(0, 6);
      const res = await generateAiStudyPlan({
        subjects: profile.subjects.length ? profile.subjects : ['General'],
        targetExam: profile.targetExam || 'Upcoming Exam',
        examDate: profile.examDate || '',
        dailyMinutes: profile.dailyStudyTargetMinutes || 120,
        weakTopics,
        startDate: selectedDate,
        language,
      });

      for (let i = 0; i < res.tasks.length; i++) {
        const item = res.tasks[i];
        await savePlannerTask(uid, {
          title: item.title,
          subject: item.subject,
          chapter: item.chapter,
          scheduledDate: item.scheduledDate,
          startTime: item.startTime,
          durationMinutes: item.durationMinutes,
          priority: item.priority,
          status: 'pending',
          taskType: item.taskType,
          notes: item.notes,
          sortOrder: i + 1,
        });
      }
      setPlanNote(res.strategySummary);
    } catch (err) {
      setPlanNote(err instanceof Error ? err.message : 'Failed to generate study plan.');
    } finally {
      setGenerating(false);
    }
  };

  const handleDropOnDate = async (targetDate: string) => {
    if (!dragTaskId) return;
    const task = tasks.find((tk) => tk.id === dragTaskId);
    setDragTaskId('');
    if (!task || task.scheduledDate === targetDate) return;
    await savePlannerTask(uid, { ...task, scheduledDate: targetDate }, task.id);
  };

  const visibleDates = viewMode === 'daily' ? [selectedDate] : weekDates;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Study & Exam Countdown Planner</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Daily & weekly schedule · Drag tasks between days · Exam countdown scheduling
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setViewMode('daily')}
              className={`px-3 py-1 rounded text-xs font-medium ${viewMode === 'daily' ? 'bg-white dark:bg-slate-900' : ''}`}
            >
              Daily
            </button>
            <button
              type="button"
              onClick={() => setViewMode('weekly')}
              className={`px-3 py-1 rounded text-xs font-medium ${viewMode === 'weekly' ? 'bg-white dark:bg-slate-900' : ''}`}
            >
              Weekly
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleRescheduleIncomplete()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reschedule Overdue
          </button>

          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateExamPlan()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {generating ? 'Planning...' : 'AI Exam Countdown Plan'}
          </button>

          <button
            type="button"
            disabled={tasks.length === 0}
            onClick={() => exportTimetableToPdf(tasks)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export PDF
          </button>
        </div>
      </div>

      {planNote && (
        <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 p-3 text-xs text-blue-800 dark:text-blue-200">
          {planNote}
        </div>
      )}

      {/* Add Task Form */}
      <form
        onSubmit={handleAddTask}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end"
      >
        <div className="lg:col-span-2">
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Task Title</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Solve Calculus Chapter 4 problems"
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />
        </div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="block text-[11px] font-medium text-slate-500">Subject</label>
            {onManageSubjects && (
              <button
                type="button"
                onClick={onManageSubjects}
                className="text-[11px] font-medium text-blue-700 dark:text-sky-400 hover:underline"
              >
                Manage
              </button>
            )}
          </div>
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
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Date</label>
          <input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-full px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Time & Mins</label>
          <div className="flex gap-1">
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="w-1/2 px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
            <input
              type="number"
              min={5}
              max={300}
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="w-1/2 px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Type / Priority</label>
          <div className="flex gap-1">
            <select
              value={taskType}
              onChange={(e) => setTaskType(e.target.value as PlannerTask['taskType'])}
              className="w-1/2 px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            >
              <option value="study">Study</option>
              <option value="revision">Revision</option>
              <option value="quiz">Quiz</option>
              <option value="break">Break</option>
            </select>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as PlannerTask['priority'])}
              className="w-1/2 px-2 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            >
              <option value="high">High</option>
              <option value="medium">Med</option>
              <option value="low">Low</option>
            </select>
          </div>
        </div>
        <button
          type="submit"
          className="inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Block
        </button>
      </form>

      {/* Schedule Grid (drag-and-drop enabled) */}
      <div className={`grid gap-4 ${viewMode === 'daily' ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7'}`}>
        {visibleDates.map((dateStr) => {
          const dayTasks = tasks
            .filter((tk) => tk.scheduledDate === dateStr)
            .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.sortOrder - b.sortOrder);
          return (
            <div
              key={dateStr}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => void handleDropOnDate(dateStr)}
              className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3 min-h-[220px]"
            >
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <span className="tabular-nums">{dateStr}</span>
                </div>
                <span className="text-[11px] text-slate-400 tabular-nums">{dayTasks.length}</span>
              </div>

              <div className="space-y-2">
                {dayTasks.map((tk) => (
                  <div
                    key={tk.id}
                    draggable
                    onDragStart={() => setDragTaskId(tk.id)}
                    className={`rounded-lg border p-2.5 space-y-1 cursor-grab active:cursor-grabbing ${
                      tk.status === 'completed'
                        ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 opacity-75'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleTask(tk)}
                        className="text-left flex items-start gap-1.5 flex-1 min-w-0"
                      >
                        {tk.status === 'completed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <Circle className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                        )}
                        <span
                          className={`text-xs font-medium leading-snug ${
                            tk.status === 'completed' ? 'line-through text-slate-500' : 'text-slate-900 dark:text-slate-100'
                          }`}
                        >
                          {tk.title}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePlannerTask(uid, tk.id)}
                        aria-label="Delete task"
                        className="text-slate-400 hover:text-red-600 shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      {tk.startTime || '--:--'} · {tk.durationMinutes}m · {tk.subject} · {tk.priority}
                    </p>
                  </div>
                ))}
                {dayTasks.length === 0 && (
                  <p className="text-[11px] text-slate-400 py-6 text-center">Drop task here or add above</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
