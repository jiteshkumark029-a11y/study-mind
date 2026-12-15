import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { deleteObject, getDownloadURL, ref, uploadBytes } from 'firebase/storage';
import { db, handleFirestoreError, OperationType, storage } from '../firebase/client';
import {
  type BrandingConfig,
  DEFAULT_BRANDING,
  type DocumentPage,
  type PlannerTask,
  type QuestionBankItem,
  type QuizSession,
  type RevisionItem,
  SCHEMA_LIMITS,
  type StudyDocument,
  type StudyNote,
  type StudySession,
  type TutorMessage,
  type TutorThread,
  type UserProfile,
} from '../types/studymind';

export function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, SCHEMA_LIMITS.ID_MAX);
}

export async function ensureUserProfile(params: {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
}): Promise<UserProfile> {
  const path = `users/${params.uid}`;
  try {
    const refDoc = doc(db, 'users', params.uid);
    const snap = await getDoc(refDoc);
    if (snap.exists()) {
      return snap.data() as UserProfile;
    }
    const profile: UserProfile = {
      uid: params.uid,
      email: (params.email || '').slice(0, 254),
      displayName: (params.displayName || 'Student').slice(0, 120),
      photoURL: (params.photoURL || '').slice(0, 1000),
      educationLevel: 'Undergraduate',
      subjects: ['Mathematics', 'Physics', 'Computer Science'],
      targetExam: 'Semester Finals',
      preferredLanguage: 'en',
      dailyStudyTargetMinutes: 120,
      examDate: new Date(Date.now() + 45 * 86400000).toISOString().slice(0, 10),
      theme: 'light',
      notificationsEnabled: true,
      aiUsageCount: 0,
      lastStudyDate: '',
      studyStreakDays: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(refDoc, profile);
    return profile;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfile(uid: string, patch: Partial<UserProfile>): Promise<void> {
  const path = `users/${uid}`;
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.displayName !== undefined) clean.displayName = patch.displayName.slice(0, 120);
    if (patch.photoURL !== undefined) clean.photoURL = patch.photoURL.slice(0, 1000);
    if (patch.educationLevel !== undefined) clean.educationLevel = patch.educationLevel.slice(0, 80);
    if (patch.subjects !== undefined) clean.subjects = patch.subjects.slice(0, 20).map((s) => s.slice(0, 60));
    if (patch.targetExam !== undefined) clean.targetExam = patch.targetExam.slice(0, 120);
    if (patch.preferredLanguage !== undefined) clean.preferredLanguage = patch.preferredLanguage;
    if (patch.dailyStudyTargetMinutes !== undefined)
      clean.dailyStudyTargetMinutes = Math.min(720, Math.max(15, Math.round(patch.dailyStudyTargetMinutes)));
    if (patch.examDate !== undefined) clean.examDate = patch.examDate.slice(0, 32);
    if (patch.theme !== undefined) clean.theme = patch.theme;
    if (patch.notificationsEnabled !== undefined) clean.notificationsEnabled = Boolean(patch.notificationsEnabled);
    if (patch.aiUsageCount !== undefined) clean.aiUsageCount = Math.max(0, Math.round(patch.aiUsageCount));
    if (patch.lastStudyDate !== undefined) clean.lastStudyDate = patch.lastStudyDate.slice(0, 32);
    if (patch.studyStreakDays !== undefined) clean.studyStreakDays = Math.max(0, Math.round(patch.studyStreakDays));

    await updateDoc(doc(db, 'users', uid), clean);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveUserSubjects(uid: string, subjects: string[]): Promise<void> {
  const normalized = Array.from(
    new Set(
      subjects
        .map((s) => s.trim().slice(0, 60))
        .filter(Boolean),
    ),
  ).slice(0, 20);
  await updateUserProfile(uid, { subjects: normalized });
}

export async function renameSubjectAcrossUserData(
  uid: string,
  oldName: string,
  newName: string,
  currentSubjects: string[],
): Promise<void> {
  const cleanOld = oldName.trim();
  const cleanNew = newName.trim().slice(0, 60);
  if (!cleanOld || !cleanNew) return;

  const updatedList = Array.from(
    new Set(
      currentSubjects
        .map((s) => (s === cleanOld ? cleanNew : s).trim().slice(0, 60))
        .filter(Boolean),
    ),
  ).slice(0, 20);
  await updateUserProfile(uid, { subjects: updatedList });

  if (cleanOld === cleanNew) return;

  // Propagate rename across collections whose rules allow owner subject updates
  const editableCols = ['documents', 'notes', 'revisions', 'plannerTasks'] as const;
  for (const colName of editableCols) {
    try {
      const snap = await getDocs(
        query(
          collection(db, 'users', uid, colName),
          where('ownerId', '==', uid),
          where('subject', '==', cleanOld),
          limit(200),
        ),
      );
      if (!snap.empty) {
        const batch = writeBatch(db);
        snap.docs.forEach((d) => {
          batch.update(d.ref, { subject: cleanNew.slice(0, SCHEMA_LIMITS.SUBJECT_MAX), updatedAt: serverTimestamp() });
        });
        await batch.commit();
      }
    } catch {
      // Non-fatal if a collection has no matching docs or fails index lookup
    }
  }
}

export async function loadBrandingConfig(): Promise<BrandingConfig> {
  const path = 'branding/global';
  try {
    const snap = await getDoc(doc(db, 'branding', 'global'));
    if (!snap.exists()) return DEFAULT_BRANDING;
    return { ...DEFAULT_BRANDING, ...(snap.data() as Partial<BrandingConfig>) };
  } catch {
    return DEFAULT_BRANDING;
  }
}

export async function saveBrandingConfig(uid: string, config: BrandingConfig): Promise<void> {
  const path = 'branding/global';
  try {
    await setDoc(doc(db, 'branding', 'global'), {
      appName: config.appName.slice(0, 60) || 'StudyMind',
      tagline: config.tagline.slice(0, 140),
      logoUrl: config.logoUrl.slice(0, 1500),
      faviconUrl: config.faviconUrl.slice(0, 1500),
      primaryColor: /^#[0-9a-fA-F]{6}$/.test(config.primaryColor) ? config.primaryColor : '#1d4ed8',
      accentColor: /^#[0-9a-fA-F]{6}$/.test(config.accentColor) ? config.accentColor : '#0284c7',
      defaultTheme: config.defaultTheme === 'dark' ? 'dark' : 'light',
      creatorAttribution: config.creatorAttribution.slice(0, 100) || 'Crafted by Jitesh Kumar',
      updatedAt: serverTimestamp(),
      updatedBy: uid,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// Documents & Pages
export async function saveStudyDocumentWithPages(params: {
  uid: string;
  file: File;
  title: string;
  subject: string;
  chapter: string;
  pages: Array<{ pageNumber: number; text: string }>;
  ocrUsed: boolean;
  onStorageAttempt?: (status: 'uploaded' | 'local_fallback') => void;
}): Promise<StudyDocument> {
  const docId = makeSafeId('doc');
  const path = `users/${params.uid}/documents/${docId}`;

  const docPayload: Omit<StudyDocument, 'id'> = {
    ownerId: params.uid,
    title: params.title.slice(0, SCHEMA_LIMITS.TITLE_MAX) || params.file.name.slice(0, SCHEMA_LIMITS.TITLE_MAX),
    fileName: params.file.name.slice(0, 255),
    subject: params.subject.slice(0, SCHEMA_LIMITS.SUBJECT_MAX),
    chapter: params.chapter.slice(0, SCHEMA_LIMITS.CHAPTER_MAX),
    fileSizeBytes: params.file.size,
    pageCount: params.pages.length,
    storagePath: '',
    downloadUrl: '',
    ocrUsed: params.ocrUsed,
    processingStatus: 'ready',
    summary: '',
    keyPoints: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    // Index document and searchable pages first so AI Q&A works immediately without waiting for Storage
    await setDoc(doc(db, 'users', params.uid, 'documents', docId), docPayload);
    for (let i = 0; i < params.pages.length; i += 400) {
      const batch = writeBatch(db);
      const slice = params.pages.slice(i, i + 400);
      for (const p of slice) {
        const pageId = `page_${p.pageNumber}`;
        batch.set(doc(db, 'users', params.uid, 'documents', docId, 'pages', pageId), {
          ownerId: params.uid,
          documentId: docId,
          pageNumber: p.pageNumber,
          text: p.text.slice(0, SCHEMA_LIMITS.PAGE_TEXT_MAX),
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    // Attempt Storage binary upload with a fast 5s timeout so missing Storage CORS never stalls the user
    try {
      const fileRef = ref(storage, `users/${params.uid}/documents/${docId}/${params.file.name.slice(0, 120)}`);
      const uploadRes = await Promise.race([
        uploadBytes(fileRef, params.file, { contentType: 'application/pdf' }).then(async () => ({
          storagePath: fileRef.fullPath,
          downloadUrl: await getDownloadURL(fileRef),
        })),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000)),
      ]);
      if (uploadRes) {
        await updateDoc(doc(db, 'users', params.uid, 'documents', docId), {
          storagePath: uploadRes.storagePath.slice(0, 500),
          downloadUrl: uploadRes.downloadUrl.slice(0, 2000),
          updatedAt: serverTimestamp(),
        });
        params.onStorageAttempt?.('uploaded');
      } else {
        params.onStorageAttempt?.('local_fallback');
      }
    } catch {
      params.onStorageAttempt?.('local_fallback');
    }

    return { id: docId, ...docPayload };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStudyDocumentSummary(
  uid: string,
  docId: string,
  summary: string,
  keyPoints: string[],
): Promise<void> {
  const path = `users/${uid}/documents/${docId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'documents', docId), {
      summary: summary.slice(0, SCHEMA_LIMITS.SUMMARY_MAX),
      keyPoints: keyPoints.slice(0, SCHEMA_LIMITS.KEYPOINTS_MAX).map((k) => k.slice(0, 500)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadDocumentPages(uid: string, docId: string): Promise<DocumentPage[]> {
  const path = `users/${uid}/documents/${docId}/pages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'documents', docId, 'pages'),
      where('ownerId', '==', uid),
      limit(300),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<DocumentPage, 'id'>) }))
      .sort((a, b) => a.pageNumber - b.pageNumber);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteStudyDocument(uid: string, docItem: StudyDocument): Promise<void> {
  const path = `users/${uid}/documents/${docItem.id}`;
  try {
    const pagesSnap = await getDocs(
      query(collection(db, 'users', uid, 'documents', docItem.id, 'pages'), where('ownerId', '==', uid), limit(450)),
    );
    if (!pagesSnap.empty) {
      const batch = writeBatch(db);
      pagesSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    await deleteDoc(doc(db, 'users', uid, 'documents', docItem.id));
    if (docItem.storagePath) {
      try {
        await deleteObject(ref(storage, docItem.storagePath));
      } catch {
        // Ignore storage cleanup error if file was already removed
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Notes
export async function saveStudyNote(
  uid: string,
  note: Omit<StudyNote, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const noteId = existingId || makeSafeId('note');
  const path = `users/${uid}/notes/${noteId}`;
  try {
    if (existingId) {
      await updateDoc(doc(db, 'users', uid, 'notes', noteId), {
        title: (note.title || 'Untitled Note').slice(0, SCHEMA_LIMITS.TITLE_MAX),
        content: note.content.slice(0, SCHEMA_LIMITS.NOTE_CONTENT_MAX),
        plainText: note.plainText.slice(0, SCHEMA_LIMITS.NOTE_CONTENT_MAX),
        subject: note.subject.slice(0, SCHEMA_LIMITS.SUBJECT_MAX),
        chapter: note.chapter.slice(0, SCHEMA_LIMITS.CHAPTER_MAX),
        tags: note.tags.slice(0, SCHEMA_LIMITS.TAGS_MAX).map((t) => t.slice(0, 40)),
        pinned: Boolean(note.pinned),
        linkedDocumentId: note.linkedDocumentId.slice(0, 128),
        linkedDocumentTitle: note.linkedDocumentTitle.slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'users', uid, 'notes', noteId), {
        ownerId: uid,
        title: (note.title || 'Untitled Note').slice(0, SCHEMA_LIMITS.TITLE_MAX),
        content: note.content.slice(0, SCHEMA_LIMITS.NOTE_CONTENT_MAX),
        plainText: note.plainText.slice(0, SCHEMA_LIMITS.NOTE_CONTENT_MAX),
        subject: note.subject.slice(0, SCHEMA_LIMITS.SUBJECT_MAX),
        chapter: note.chapter.slice(0, SCHEMA_LIMITS.CHAPTER_MAX),
        tags: note.tags.slice(0, SCHEMA_LIMITS.TAGS_MAX).map((t) => t.slice(0, 40)),
        pinned: Boolean(note.pinned),
        linkedDocumentId: note.linkedDocumentId.slice(0, 128),
        linkedDocumentTitle: note.linkedDocumentTitle.slice(0, 200),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return noteId;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteStudyNote(uid: string, noteId: string): Promise<void> {
  const path = `users/${uid}/notes/${noteId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'notes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Quizzes & Question Bank
export async function createQuizSession(
  uid: string,
  quiz: Omit<QuizSession, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const quizId = makeSafeId('quiz');
  const path = `users/${uid}/quizzes/${quizId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'quizzes', quizId), {
      ownerId: uid,
      title: quiz.title.slice(0, SCHEMA_LIMITS.TITLE_MAX) || 'Practice Quiz',
      subject: quiz.subject.slice(0, SCHEMA_LIMITS.SUBJECT_MAX),
      chapter: quiz.chapter.slice(0, SCHEMA_LIMITS.CHAPTER_MAX),
      topic: quiz.topic.slice(0, SCHEMA_LIMITS.TOPIC_MAX),
      sourceType: quiz.sourceType,
      sourceDocumentId: quiz.sourceDocumentId.slice(0, 128),
      difficulty: quiz.difficulty,
      timeLimitSeconds: Math.max(0, Math.min(14400, Math.round(quiz.timeLimitSeconds))),
      timeSpentSeconds: Math.max(0, Math.min(14400, Math.round(quiz.timeSpentSeconds))),
      status: quiz.status,
      score: Math.min(100, Math.max(0, Number(quiz.score))),
      totalQuestions: quiz.questions.length,
      correctCount: Math.max(0, Math.round(quiz.correctCount)),
      questions: quiz.questions.slice(0, SCHEMA_LIMITS.QUESTIONS_MAX),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return quizId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function completeQuizSession(
  uid: string,
  quizId: string,
  payload: Pick<QuizSession, 'timeSpentSeconds' | 'score' | 'correctCount' | 'questions' | 'subject' | 'difficulty'>,
): Promise<void> {
  const path = `users/${uid}/quizzes/${quizId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'quizzes', quizId), {
      timeSpentSeconds: Math.max(0, Math.min(14400, Math.round(payload.timeSpentSeconds))),
      status: 'completed',
      score: Math.min(100, Math.max(0, Number(payload.score))),
      correctCount: Math.max(0, Math.round(payload.correctCount)),
      questions: payload.questions.slice(0, SCHEMA_LIMITS.QUESTIONS_MAX),
      updatedAt: serverTimestamp(),
    });

    // Populate Smart Question Bank atomically in batch
    const batch = writeBatch(db);
    for (const q of payload.questions.slice(0, 25)) {
      const qId = makeSafeId('qb');
      batch.set(doc(db, 'users', uid, 'questionBank', qId), {
        ownerId: uid,
        quizId,
        subject: payload.subject.slice(0, 100),
        topic: (q.topic || payload.subject).slice(0, 200),
        difficulty: payload.difficulty,
        type: q.type,
        prompt: q.prompt.slice(0, 2000),
        options: (q.options || []).slice(0, 6),
        correctAnswer: (q.correctAnswer || '').slice(0, 1000),
        userAnswer: (q.userAnswer || '').slice(0, 1000),
        isCorrect: Boolean(q.isCorrect),
        verified: Boolean(q.verified),
        uncertaintyNote: (q.uncertaintyNote || '').slice(0, 500),
        explanation: (q.explanation || '').slice(0, 3000),
        attemptsCount: 1,
        incorrectCount: q.isCorrect ? 0 : 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateQuestionBankAttempt(
  uid: string,
  item: QuestionBankItem,
  userAnswer: string,
  isCorrect: boolean,
): Promise<void> {
  const path = `users/${uid}/questionBank/${item.id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'questionBank', item.id), {
      userAnswer: userAnswer.slice(0, 1000),
      isCorrect,
      attemptsCount: item.attemptsCount + 1,
      incorrectCount: item.incorrectCount + (isCorrect ? 0 : 1),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

// Revisions & Spaced Repetition
export async function saveRevisionItem(
  uid: string,
  item: Omit<RevisionItem, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const revId = existingId || makeSafeId('rev');
  const path = `users/${uid}/revisions/${revId}`;
  try {
    const clean = {
      topic: item.topic.slice(0, 200) || 'Study Topic',
      subject: item.subject.slice(0, 100),
      chapter: item.chapter.slice(0, 120),
      front: item.front.slice(0, 2000),
      back: item.back.slice(0, 5000),
      status: item.status,
      intervalDays: Math.max(0, Math.min(3650, Math.round(item.intervalDays))),
      customIntervalDays: Math.max(0, Math.min(365, Math.round(item.customIntervalDays))),
      repetitions: Math.max(0, Math.round(item.repetitions)),
      easeFactor: Math.min(5, Math.max(1, Number(item.easeFactor))),
      nextReviewAt: item.nextReviewAt.slice(0, 40),
      lastReviewedAt: item.lastReviewedAt.slice(0, 40),
      reviewCount: Math.max(0, Math.round(item.reviewCount)),
      updatedAt: serverTimestamp(),
    };
    if (existingId) {
      await updateDoc(doc(db, 'users', uid, 'revisions', revId), clean);
    } else {
      await setDoc(doc(db, 'users', uid, 'revisions', revId), {
        ownerId: uid,
        ...clean,
        linkedDocumentId: (item.linkedDocumentId || '').slice(0, 128),
        createdAt: serverTimestamp(),
      });
    }
    return revId;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deleteRevisionItem(uid: string, revId: string): Promise<void> {
  const path = `users/${uid}/revisions/${revId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'revisions', revId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Planner Tasks
export async function savePlannerTask(
  uid: string,
  task: Omit<PlannerTask, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string,
): Promise<string> {
  const taskId = existingId || makeSafeId('task');
  const path = `users/${uid}/plannerTasks/${taskId}`;
  try {
    const clean = {
      title: (task.title || 'Study Block').slice(0, 200),
      subject: task.subject.slice(0, 100),
      chapter: task.chapter.slice(0, 120),
      scheduledDate: /^\d{4}-\d{2}-\d{2}$/.test(task.scheduledDate)
        ? task.scheduledDate
        : new Date().toISOString().slice(0, 10),
      startTime: task.startTime.slice(0, 10),
      durationMinutes: Math.min(600, Math.max(5, Math.round(task.durationMinutes))),
      priority: task.priority,
      status: task.status,
      taskType: task.taskType,
      notes: task.notes.slice(0, 1000),
      sortOrder: Math.max(0, Math.round(task.sortOrder)),
      updatedAt: serverTimestamp(),
    };
    if (existingId) {
      await updateDoc(doc(db, 'users', uid, 'plannerTasks', taskId), clean);
    } else {
      await setDoc(doc(db, 'users', uid, 'plannerTasks', taskId), {
        ownerId: uid,
        ...clean,
        createdAt: serverTimestamp(),
      });
    }
    return taskId;
  } catch (error) {
    handleFirestoreError(error, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function deletePlannerTask(uid: string, taskId: string): Promise<void> {
  const path = `users/${uid}/plannerTasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'plannerTasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// Study Sessions & Streak Calculation
export async function logStudySession(
  uid: string,
  profile: UserProfile,
  session: Omit<StudySession, 'id' | 'ownerId' | 'createdAt'>,
): Promise<void> {
  const sessionId = makeSafeId('sess');
  const path = `users/${uid}/studySessions/${sessionId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'studySessions', sessionId), {
      ownerId: uid,
      subject: session.subject.slice(0, 100) || 'General',
      topic: session.topic.slice(0, 200) || 'Focused Study',
      durationMinutes: Math.min(720, Math.max(1, Math.round(session.durationMinutes))),
      mode: session.mode,
      sessionDate: session.sessionDate,
      completed: true,
      createdAt: serverTimestamp(),
    });

    const today = session.sessionDate;
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    let nextStreak = profile.studyStreakDays || 0;
    if (profile.lastStudyDate === today) {
      nextStreak = Math.max(1, nextStreak);
    } else if (profile.lastStudyDate === yesterday) {
      nextStreak += 1;
    } else {
      nextStreak = 1;
    }
    await updateUserProfile(uid, { lastStudyDate: today, studyStreakDays: nextStreak });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// Tutor Threads & Messages
export async function createTutorThread(
  uid: string,
  thread: Omit<TutorThread, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const threadId = makeSafeId('thread');
  const path = `users/${uid}/tutorThreads/${threadId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'tutorThreads', threadId), {
      ownerId: uid,
      title: (thread.title || 'New Study Session').slice(0, 200),
      subject: thread.subject.slice(0, 100),
      teachingStyle: thread.teachingStyle,
      language: thread.language,
      difficulty: thread.difficulty,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return threadId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function addTutorMessage(
  uid: string,
  threadId: string,
  msg: Omit<TutorMessage, 'id' | 'ownerId' | 'threadId' | 'createdAt'>,
): Promise<string> {
  const msgId = makeSafeId('msg');
  const path = `users/${uid}/tutorThreads/${threadId}/messages/${msgId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'tutorThreads', threadId, 'messages', msgId), {
      ownerId: uid,
      threadId,
      role: msg.role,
      content: msg.content.slice(0, 30000),
      teachingStyle: msg.teachingStyle,
      language: msg.language,
      citations: msg.citations.slice(0, 10),
      sourceType: msg.sourceType,
      createdAt: serverTimestamp(),
    });
    return msgId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

function extractOrderMillis(ts: unknown, fallbackId = ''): number {
  if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  const match = fallbackId.match(/_(\d{10,})_/);
  return match ? Number(match[1]) : 0;
}

export async function loadTutorMessages(uid: string, threadId: string): Promise<TutorMessage[]> {
  const path = `users/${uid}/tutorThreads/${threadId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'tutorThreads', threadId, 'messages'),
      where('ownerId', '==', uid),
      limit(150),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<TutorMessage, 'id'>) }))
      .sort((a, b) => extractOrderMillis(a.createdAt, a.id) - extractOrderMillis(b.createdAt, b.id));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// Backup Export & Account Deletion
export async function exportAllUserData(uid: string): Promise<Record<string, unknown>> {
  const subcollections = ['documents', 'notes', 'quizzes', 'questionBank', 'revisions', 'plannerTasks', 'studySessions', 'tutorThreads'];
  const out: Record<string, unknown> = { exportedAt: new Date().toISOString() };
  const profileSnap = await getDoc(doc(db, 'users', uid));
  out.profile = profileSnap.exists() ? profileSnap.data() : null;

  for (const sub of subcollections) {
    const snap = await getDocs(query(collection(db, 'users', uid, sub), where('ownerId', '==', uid), limit(250)));
    out[sub] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
  return out;
}

export async function restoreNotesBackup(uid: string, notes: Array<Partial<StudyNote>>): Promise<number> {
  let restored = 0;
  for (const n of notes.slice(0, 50)) {
    if (!n.title) continue;
    await saveStudyNote(uid, {
      title: n.title,
      content: n.content || n.plainText || '',
      plainText: n.plainText || n.content || '',
      subject: n.subject || 'General',
      chapter: n.chapter || '',
      tags: Array.isArray(n.tags) ? n.tags : [],
      pinned: Boolean(n.pinned),
      linkedDocumentId: '',
      linkedDocumentTitle: '',
    });
    restored += 1;
  }
  return restored;
}

export async function deleteAllUserData(uid: string): Promise<void> {
  const subcollections = ['notes', 'quizzes', 'questionBank', 'revisions', 'plannerTasks', 'studySessions'];
  for (const sub of subcollections) {
    const snap = await getDocs(query(collection(db, 'users', uid, sub), where('ownerId', '==', uid), limit(450)));
    if (!snap.empty) {
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
  const docsSnap = await getDocs(query(collection(db, 'users', uid, 'documents'), where('ownerId', '==', uid), limit(100)));
  for (const d of docsSnap.docs) {
    await deleteStudyDocument(uid, { id: d.id, ...(d.data() as Omit<StudyDocument, 'id'>) });
  }
  const threadsSnap = await getDocs(query(collection(db, 'users', uid, 'tutorThreads'), where('ownerId', '==', uid), limit(100)));
  for (const t of threadsSnap.docs) {
    const msgSnap = await getDocs(query(collection(db, 'users', uid, 'tutorThreads', t.id, 'messages'), where('ownerId', '==', uid), limit(300)));
    if (!msgSnap.empty) {
      const batch = writeBatch(db);
      msgSnap.docs.forEach((m) => batch.delete(m.ref));
      await batch.commit();
    }
    await deleteDoc(t.ref);
  }
  await deleteDoc(doc(db, 'users', uid));
}
