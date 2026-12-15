export type LanguageCode = 'en' | 'hi';
export type ThemeMode = 'light' | 'dark';
export type TeachingStyle = 'beginner' | 'exam' | 'step_by_step' | 'quick_revision' | 'example_based';
export type DifficultyLevel = 'foundation' | 'intermediate' | 'advanced';
export type QuizDifficulty = 'easy' | 'medium' | 'hard';
export type QuestionType = 'mcq' | 'true_false' | 'short_answer' | 'fill_blank';

export const SCHEMA_LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  TITLE_MAX: 200,
  SUBJECT_MAX: 100,
  CHAPTER_MAX: 120,
  TOPIC_MAX: 200,
  NOTE_CONTENT_MAX: 60000,
  TAGS_MAX: 10,
  PAGE_TEXT_MAX: 25000,
  SUMMARY_MAX: 20000,
  KEYPOINTS_MAX: 30,
  QUESTIONS_MAX: 25,
} as const;

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  educationLevel: string;
  subjects: string[];
  targetExam: string;
  preferredLanguage: LanguageCode;
  dailyStudyTargetMinutes: number;
  examDate: string;
  theme: ThemeMode;
  notificationsEnabled: boolean;
  aiUsageCount: number;
  lastStudyDate: string;
  studyStreakDays: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudyDocument {
  id: string;
  ownerId: string;
  title: string;
  fileName: string;
  subject: string;
  chapter: string;
  fileSizeBytes: number;
  pageCount: number;
  storagePath: string;
  downloadUrl: string;
  ocrUsed: boolean;
  processingStatus: 'processing' | 'ready' | 'error';
  summary: string;
  keyPoints: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DocumentPage {
  id: string;
  ownerId: string;
  documentId: string;
  pageNumber: number;
  text: string;
  createdAt?: unknown;
}

export interface StudyNote {
  id: string;
  ownerId: string;
  title: string;
  content: string;
  plainText: string;
  subject: string;
  chapter: string;
  tags: string[];
  pinned: boolean;
  linkedDocumentId: string;
  linkedDocumentTitle: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuizQuestion {
  id: string;
  type: QuestionType;
  prompt: string;
  options: string[];
  correctAnswer: string;
  userAnswer: string;
  isCorrect: boolean;
  verified: boolean;
  uncertaintyNote: string;
  explanation: string;
  topic: string;
}

export interface QuizSession {
  id: string;
  ownerId: string;
  title: string;
  subject: string;
  chapter: string;
  topic: string;
  sourceType: 'pdf' | 'subject' | 'topic';
  sourceDocumentId: string;
  difficulty: QuizDifficulty;
  timeLimitSeconds: number;
  timeSpentSeconds: number;
  status: 'in_progress' | 'completed';
  score: number;
  totalQuestions: number;
  correctCount: number;
  questions: QuizQuestion[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuestionBankItem {
  id: string;
  ownerId: string;
  quizId: string;
  subject: string;
  topic: string;
  difficulty: QuizDifficulty;
  type: QuestionType;
  prompt: string;
  options: string[];
  correctAnswer: string;
  userAnswer: string;
  isCorrect: boolean;
  verified: boolean;
  uncertaintyNote: string;
  explanation: string;
  attemptsCount: number;
  incorrectCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RevisionItem {
  id: string;
  ownerId: string;
  topic: string;
  subject: string;
  chapter: string;
  front: string;
  back: string;
  status: 'weak' | 'learning' | 'learned';
  intervalDays: number;
  customIntervalDays: number;
  repetitions: number;
  easeFactor: number;
  nextReviewAt: string;
  lastReviewedAt: string;
  reviewCount: number;
  linkedDocumentId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlannerTask {
  id: string;
  ownerId: string;
  title: string;
  subject: string;
  chapter: string;
  scheduledDate: string;
  startTime: string;
  durationMinutes: number;
  priority: 'low' | 'medium' | 'high';
  status: 'pending' | 'completed' | 'rescheduled';
  taskType: 'study' | 'revision' | 'quiz' | 'break';
  notes: string;
  sortOrder: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudySession {
  id: string;
  ownerId: string;
  subject: string;
  topic: string;
  durationMinutes: number;
  mode: 'pomodoro' | 'deep_work' | 'revision' | 'quiz';
  sessionDate: string;
  completed: boolean;
  createdAt?: unknown;
}

export interface TutorThread {
  id: string;
  ownerId: string;
  title: string;
  subject: string;
  teachingStyle: TeachingStyle;
  language: LanguageCode;
  difficulty: DifficultyLevel;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TutorMessage {
  id: string;
  ownerId: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  teachingStyle: TeachingStyle;
  language: LanguageCode;
  citations: string[];
  sourceType: 'document' | 'general' | 'mixed';
  createdAt?: unknown;
}

export interface BrandingConfig {
  appName: string;
  tagline: string;
  logoUrl: string;
  faviconUrl: string;
  primaryColor: string;
  accentColor: string;
  defaultTheme: ThemeMode;
  creatorAttribution: string;
  updatedAt?: unknown;
  updatedBy?: string;
}

export const DEFAULT_BRANDING: BrandingConfig = {
  appName: 'StudyMind',
  tagline: 'Intelligent study companion for deep mastery & calm exam prep',
  logoUrl: '',
  faviconUrl: '',
  primaryColor: '#1d4ed8',
  accentColor: '#0284c7',
  defaultTheme: 'light',
  creatorAttribution: 'Crafted by Jitesh Kumar',
};

export type NavTab =
  | 'dashboard'
  | 'pdf'
  | 'tutor'
  | 'notes'
  | 'quiz'
  | 'revision'
  | 'planner'
  | 'analytics'
  | 'branding'
  | 'settings'
  | 'about';
