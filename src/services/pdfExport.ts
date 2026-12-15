import { jsPDF } from 'jspdf';
import type { PlannerTask, QuizSession, RevisionItem, StudyNote } from '../types/studymind';

const FOOTER_TEXT = 'Created with StudyMind | Crafted by Jitesh Kumar';

function addPageDecorations(doc: jsPDF, title: string, attribution = FOOTER_TEXT): void {
  const pageCount = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    // Subtle header rule on pages after page 1
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(18, pageHeight - 16, pageWidth - 18, pageHeight - 16);

    // Small, low-contrast footer that never obstructs content
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(attribution, 18, pageHeight - 10);
    doc.text(`${title.slice(0, 42)} · Page ${i} of ${pageCount}`, pageWidth - 18, pageHeight - 10, {
      align: 'right',
    });
  }
}

function createA4Doc(title: string, subtitle: string): { doc: jsPDF; y: number } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 18, 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(100, 116, 139);
  doc.text(subtitle, 18, 29);

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(18, 33, 192, 33);
  return { doc, y: 42 };
}

function writeWrappedText(doc: jsPDF, text: string, x: number, y: number, maxWidth: number, lineHeight = 5.5): number {
  const lines = doc.splitTextToSize(text || '', maxWidth) as string[];
  const pageHeight = doc.internal.pageSize.getHeight();
  let curY = y;
  for (const line of lines) {
    if (curY > pageHeight - 24) {
      doc.addPage();
      curY = 20;
    }
    doc.text(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}

export function exportNoteToPdf(note: StudyNote): void {
  const { doc, y: startY } = createA4Doc(
    note.title || 'Study Note',
    `${note.subject || 'General'}${note.chapter ? ` · ${note.chapter}` : ''}${note.tags.length ? ` · ${note.tags.join(', ')}` : ''}`,
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(30, 41, 59);
  writeWrappedText(doc, note.plainText || note.content, 18, startY, 174, 6);
  addPageDecorations(doc, note.title || 'Study Note');
  doc.save(`${(note.title || 'studymind-note').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`);
}

export function exportSummaryToPdf(title: string, subject: string, summary: string, keyPoints: string[]): void {
  const { doc, y: startY } = createA4Doc(title, `AI Study Summary · ${subject || 'General'}`);
  let y = startY;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('Summary', 18, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(30, 41, 59);
  y = writeWrappedText(doc, summary, 18, y, 174, 5.8);

  if (keyPoints.length > 0) {
    y += 6;
    if (y > 265) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text('Key Takeaways', 18, y);
    y += 7;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    for (const kp of keyPoints) {
      y = writeWrappedText(doc, `• ${kp}`, 20, y, 170, 5.6);
      y += 1.5;
    }
  }

  addPageDecorations(doc, title);
  doc.save(`${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-summary.pdf`);
}

export function exportFlashcardsToPdf(items: RevisionItem[], title = 'StudyMind Flashcards'): void {
  const { doc, y: startY } = createA4Doc(title, `${items.length} printable flashcards`);
  let y = startY;
  const pageHeight = doc.internal.pageSize.getHeight();

  items.forEach((item, idx) => {
    const frontLines = doc.splitTextToSize(`Q${idx + 1}: ${item.front}`, 166) as string[];
    const backLines = doc.splitTextToSize(`A: ${item.back}`, 166) as string[];
    const cardHeight = Math.max(28, 12 + (frontLines.length + backLines.length) * 5.2);

    if (y + cardHeight > pageHeight - 24) {
      doc.addPage();
      y = 20;
    }

    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(18, y, 174, cardHeight, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(frontLines, 22, y + 7);

    const answerY = y + 9 + frontLines.length * 5.2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85);
    doc.text(backLines, 22, answerY);

    y += cardHeight + 5;
  });

  addPageDecorations(doc, title);
  doc.save('studymind-flashcards.pdf');
}

export function exportQuizToPdf(quiz: QuizSession): void {
  const { doc, y: startY } = createA4Doc(
    quiz.title || 'Quiz Report',
    `${quiz.subject} · Difficulty: ${quiz.difficulty} · Score: ${quiz.score}% (${quiz.correctCount}/${quiz.totalQuestions})`,
  );
  let y = startY;

  quiz.questions.forEach((q, idx) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    y = writeWrappedText(doc, `${idx + 1}. ${q.prompt}`, 18, y, 174, 5.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(51, 65, 85);
    if (q.options.length > 0) {
      q.options.forEach((opt, oi) => {
        y = writeWrappedText(doc, `   ${String.fromCharCode(65 + oi)}) ${opt}`, 22, y, 168, 5);
      });
    }
    y = writeWrappedText(doc, `Correct Answer: ${q.correctAnswer}`, 22, y + 1, 168, 5);
    if (q.userAnswer) {
      y = writeWrappedText(doc, `Your Answer: ${q.userAnswer} (${q.isCorrect ? 'Correct' : 'Incorrect'})`, 22, y, 168, 5);
    }
    if (!q.verified && q.uncertaintyNote) {
      y = writeWrappedText(doc, `Verification Note: ${q.uncertaintyNote}`, 22, y, 168, 5);
    }
    if (q.explanation) {
      y = writeWrappedText(doc, `Explanation: ${q.explanation}`, 22, y, 168, 5);
    }
    y += 4;
  });

  addPageDecorations(doc, quiz.title || 'Quiz Report');
  doc.save(`${(quiz.title || 'studymind-quiz').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`);
}

export function exportTimetableToPdf(tasks: PlannerTask[], title = 'StudyMind Weekly Timetable'): void {
  const { doc, y: startY } = createA4Doc(title, `${tasks.length} scheduled study blocks`);
  let y = startY;
  const sorted = [...tasks].sort((a, b) =>
    `${a.scheduledDate} ${a.startTime}`.localeCompare(`${b.scheduledDate} ${b.startTime}`),
  );

  for (const t of sorted) {
    const line = `${t.scheduledDate} · ${t.startTime || '--:--'} (${t.durationMinutes}m) — [${t.subject || 'General'}] ${t.title} [${t.status.toUpperCase()}]`;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    y = writeWrappedText(doc, line, 18, y, 174, 5.5);
    if (t.notes) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(71, 85, 105);
      y = writeWrappedText(doc, t.notes, 22, y, 168, 4.8);
    }
    y += 2.5;
  }

  addPageDecorations(doc, title);
  doc.save('studymind-timetable.pdf');
}

export function exportProgressReportToPdf(params: {
  studentName: string;
  targetExam: string;
  totalHours: number;
  avgAccuracy: number;
  streakDays: number;
  completedTasks: number;
  weakTopics: string[];
  subjectBreakdown: Array<{ subject: string; minutes: number; accuracy: number }>;
}): void {
  const { doc, y: startY } = createA4Doc(
    'Monthly Academic Progress Report',
    `Student: ${params.studentName} · Target: ${params.targetExam || 'General'} · Generated ${new Date().toLocaleDateString()}`,
  );
  let y = startY;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Overview Metrics', 18, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(30, 41, 59);
  const metrics = [
    `Total Study Hours Logged: ${params.totalHours.toFixed(1)} hrs`,
    `Average Quiz Accuracy: ${params.avgAccuracy.toFixed(0)}%`,
    `Active Study Streak: ${params.streakDays} days`,
    `Completed Study Tasks: ${params.completedTasks}`,
  ];
  for (const m of metrics) {
    doc.text(m, 20, y);
    y += 6;
  }

  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text('Subject Breakdown', 18, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  for (const s of params.subjectBreakdown) {
    y = writeWrappedText(
      doc,
      `${s.subject}: ${(s.minutes / 60).toFixed(1)} hrs studied · ${s.accuracy.toFixed(0)}% avg quiz accuracy`,
      20,
      y,
      170,
      5.5,
    );
  }

  if (params.weakTopics.length > 0) {
    y += 5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text('Priority Focus Topics (Weakness Detector)', 18, y);
    y += 7;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    for (const wt of params.weakTopics) {
      y = writeWrappedText(doc, `• ${wt}`, 20, y, 170, 5.5);
    }
  }

  addPageDecorations(doc, 'Monthly Academic Progress Report');
  doc.save('studymind-progress-report.pdf');
}
