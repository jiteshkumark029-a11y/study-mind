import { lazy, Suspense, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  BarChart3,
  Calendar,
  FileText,
  Globe,
  HelpCircle,
  Info,
  Layers,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Moon,
  MoreHorizontal,
  NotebookPen,
  Palette,
  Settings,
  Sun,
  X,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { DashboardView } from './components/DashboardView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LaunchSplash } from './components/LaunchSplash';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { StudyMindLogo } from './components/StudyMindLogo';
import { SubjectManager } from './components/SubjectManager';

const AboutView = lazy(() => import('./components/AboutView').then((m) => ({ default: m.AboutView })));
const AiTutorView = lazy(() => import('./components/AiTutorView').then((m) => ({ default: m.AiTutorView })));
const AnalyticsView = lazy(() => import('./components/AnalyticsView').then((m) => ({ default: m.AnalyticsView })));
const BrandingStudioView = lazy(() => import('./components/BrandingStudioView').then((m) => ({ default: m.BrandingStudioView })));
const NotesView = lazy(() => import('./components/NotesView').then((m) => ({ default: m.NotesView })));
const PdfAssistantView = lazy(() => import('./components/PdfAssistantView').then((m) => ({ default: m.PdfAssistantView })));
const PlannerView = lazy(() => import('./components/PlannerView').then((m) => ({ default: m.PlannerView })));
const QuizView = lazy(() => import('./components/QuizView').then((m) => ({ default: m.QuizView })));
const RevisionView = lazy(() => import('./components/RevisionView').then((m) => ({ default: m.RevisionView })));
const SettingsView = lazy(() => import('./components/SettingsView').then((m) => ({ default: m.SettingsView })));
import { ADMIN_OWNER_EMAIL, auth, db, handleFirestoreError, OperationType } from './firebase/client';
import { t } from './i18n/translations';
import { fetchAiStatus, type AiStatusResponse } from './services/aiClient';
import { ensureUserProfile, loadBrandingConfig, updateUserProfile } from './services/firestoreData';
import {
  type BrandingConfig,
  DEFAULT_BRANDING,
  type LanguageCode,
  type NavTab,
  type PlannerTask,
  type QuestionBankItem,
  type QuizSession,
  type RevisionItem,
  type StudyDocument,
  type StudyNote,
  type StudySession,
  type ThemeMode,
  type TutorThread,
  type UserProfile,
} from './types/studymind';

function StudyMindShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [branding, setBranding] = useState<BrandingConfig>(DEFAULT_BRANDING);

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [theme, setTheme] = useState<ThemeMode>('light');
  const [language, setLanguage] = useState<LanguageCode>('en');
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);

  // Live collections
  const [documents, setDocuments] = useState<StudyDocument[]>([]);
  const [notes, setNotes] = useState<StudyNote[]>([]);
  const [quizzes, setQuizzes] = useState<QuizSession[]>([]);
  const [questionBank, setQuestionBank] = useState<QuestionBankItem[]>([]);
  const [revisions, setRevisions] = useState<RevisionItem[]>([]);
  const [tasks, setTasks] = useState<PlannerTask[]>([]);
  const [sessions, setSessions] = useState<StudySession[]>([]);
  const [threads, setThreads] = useState<TutorThread[]>([]);

  // Apply theme & branding CSS variables
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.setProperty('--brand-primary', branding.primaryColor);
    root.style.setProperty('--brand-accent', branding.accentColor);
    document.title = `${branding.appName} — AI Study Companion`;
    if (branding.faviconUrl) {
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (link) link.href = branding.faviconUrl;
    }
  }, [theme, branding]);

  // Load global branding once
  useEffect(() => {
    void loadBrandingConfig().then((cfg) => {
      setBranding(cfg);
      if (cfg.defaultTheme === 'dark') setTheme('dark');
    });
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Ensure profile + check AI status once verified
  const verifiedUid = authReady && user?.emailVerified ? user.uid : '';
  useEffect(() => {
    if (!verifiedUid || !user) {
      setProfile(null);
      return;
    }
    ensureUserProfile({
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || 'Student',
      photoURL: user.photoURL || '',
    }).then((p) => {
      setProfile(p);
      setTheme(p.theme || 'light');
      setLanguage(p.preferredLanguage || 'en');
    });

    fetchAiStatus()
      .then((s) => setAiStatus(s))
      .catch(() => setAiStatus(null));
  }, [verifiedUid]);

  // Live Firestore subscriptions gated on verifiedUid
  useEffect(() => {
    if (!verifiedUid) return;

    const unsubProfile = onSnapshot(
      doc(db, 'users', verifiedUid),
      (snap) => {
        if (snap.exists()) setProfile(snap.data() as UserProfile);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `users/${verifiedUid}`),
    );

    const sortDesc = <T extends { id: string; updatedAt?: unknown; createdAt?: unknown }>(items: T[]): T[] => {
      const toMs = (item: T): number => {
        const ts = item.updatedAt ?? item.createdAt;
        if (ts && typeof ts === 'object' && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
          return (ts as { toMillis: () => number }).toMillis();
        }
        const m = item.id.match(/_(\d{10,})_/);
        return m ? Number(m[1]) : 0;
      };
      return [...items].sort((a, b) => toMs(b) - toMs(a));
    };

    const unsubDocs = onSnapshot(
      query(collection(db, 'users', verifiedUid, 'documents'), where('ownerId', '==', verifiedUid), limit(60)),
      (snap) => setDocuments(sortDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyDocument, 'id'>) })))),
      (err) => console.error('Documents listener error:', err),
    );

    const unsubNotes = onSnapshot(
      query(collection(db, 'users', verifiedUid, 'notes'), where('ownerId', '==', verifiedUid), limit(80)),
      (snap) => setNotes(sortDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudyNote, 'id'>) })))),
      (err) => console.error('Notes listener error:', err),
    );

    const unsubQuizzes = onSnapshot(
      query(collection(db, 'users', verifiedUid, 'quizzes'), where('ownerId', '==', verifiedUid), limit(60)),
      (snap) => setQuizzes(sortDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<QuizSession, 'id'>) })))),
      (err) => console.error('Quizzes listener error:', err),
    );

    const unsubBank = onSnapshot(
      query(collection(db, 'users', verifiedUid, 'questionBank'), where('ownerId', '==', verifiedUid), limit(100)),
      (snap) => setQuestionBank(sortDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<QuestionBankItem, 'id'>) })))),
      (err) => console.error('QuestionBank listener error:', err),
    );

    const unsubRevisions = onSnapshot(
      query(collection(db, 'users', verifiedUid, 'revisions'), where('ownerId', '==', verifiedUid), limit(100)),
      (snap) => setRevisions(sortDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<RevisionItem, 'id'>) })))),
      (err) => console.error('Revisions listener error:', err),
    );

    const unsubTasks = onSnapshot(
      query(collection(db, 'users', verifiedUid, 'plannerTasks'), where('ownerId', '==', verifiedUid), limit(120)),
      (snap) => setTasks(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PlannerTask, 'id'>) }))),
      (err) => console.error('Tasks listener error:', err),
    );

    const unsubSessions = onSnapshot(
      query(collection(db, 'users', verifiedUid, 'studySessions'), where('ownerId', '==', verifiedUid), limit(120)),
      (snap) => setSessions(sortDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudySession, 'id'>) })))),
      (err) => console.error('Sessions listener error:', err),
    );

    const unsubThreads = onSnapshot(
      query(collection(db, 'users', verifiedUid, 'tutorThreads'), where('ownerId', '==', verifiedUid), limit(40)),
      (snap) => setThreads(sortDesc(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TutorThread, 'id'>) })))),
      (err) => console.error('Threads listener error:', err),
    );

    return () => {
      unsubProfile();
      unsubDocs();
      unsubNotes();
      unsubQuizzes();
      unsubBank();
      unsubRevisions();
      unsubTasks();
      unsubSessions();
      unsubThreads();
    };
  }, [verifiedUid]);

  const handleThemeChange = (next: ThemeMode) => {
    setTheme(next);
    if (verifiedUid) {
      void updateUserProfile(verifiedUid, { theme: next });
    }
  };

  const handleLanguageChange = (next: LanguageCode) => {
    setLanguage(next);
    if (verifiedUid) {
      void updateUserProfile(verifiedUid, { preferredLanguage: next });
    }
  };

  if (!authReady) {
    return (
      <>
        <LaunchSplash branding={branding} />
        <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-50 dark:bg-slate-950 text-sm text-slate-500">
          <StudyMindLogo branding={branding} size="lg" />
          <span>Loading {branding.appName}...</span>
        </div>
      </>
    );
  }

  if (!user || !user.emailVerified) {
    return (
      <>
        <LaunchSplash branding={branding} />
        <AuthGate
          user={user}
          branding={branding}
          language={language}
          theme={theme}
          onToggleLanguage={() => handleLanguageChange(language === 'en' ? 'hi' : 'en')}
          onToggleTheme={() => handleThemeChange(theme === 'light' ? 'dark' : 'light')}
        />
      </>
    );
  }

  const isAdmin = Boolean(user.emailVerified && user.email === ADMIN_OWNER_EMAIL);
  const currentProfile: UserProfile = profile || {
    uid: user.uid,
    email: user.email || '',
    displayName: user.displayName || 'Student',
    photoURL: user.photoURL || '',
    educationLevel: 'Undergraduate',
    subjects: ['Mathematics', 'Physics', 'Computer Science'],
    targetExam: 'Semester Finals',
    preferredLanguage: language,
    dailyStudyTargetMinutes: 120,
    examDate: '',
    theme,
    notificationsEnabled: true,
    aiUsageCount: 0,
    lastStudyDate: '',
    studyStreakDays: 0,
  };

  const navItems: Array<{ id: NavTab; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: t(language, 'navDashboard'), icon: LayoutDashboard },
    { id: 'pdf', label: t(language, 'navPdf'), icon: FileText },
    { id: 'tutor', label: t(language, 'navTutor'), icon: MessageSquare },
    { id: 'notes', label: t(language, 'navNotes'), icon: NotebookPen },
    { id: 'quiz', label: t(language, 'navQuiz'), icon: HelpCircle },
    { id: 'revision', label: t(language, 'navRevision'), icon: Layers },
    { id: 'planner', label: t(language, 'navPlanner'), icon: Calendar },
    { id: 'analytics', label: t(language, 'navAnalytics'), icon: BarChart3 },
    ...(isAdmin ? [{ id: 'branding' as const, label: t(language, 'navBranding'), icon: Palette }] : []),
    { id: 'settings', label: t(language, 'navSettings'), icon: Settings },
    { id: 'about', label: t(language, 'navAbout'), icon: Info },
  ];

  const mobileTabs = navItems.slice(0, 4);
  const mobileMoreTabs = navItems.slice(4);
  const isMoreTabActive = mobileMoreTabs.some((item) => item.id === activeTab);

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-x-hidden">
      <LaunchSplash branding={branding} />
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex md:w-64 md:flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 no-print">
        <div className="px-5 py-5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2.5">
          <StudyMindLogo branding={branding} size="xs" />
          <span className="text-base font-bold tracking-tight truncate">{branding.appName}</span>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {currentProfile.photoURL ? (
              <img
                src={currentProfile.photoURL}
                alt={currentProfile.displayName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-xs font-semibold shrink-0">
                {currentProfile.displayName.slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold truncate">{currentProfile.displayName}</p>
              <p className="text-[11px] text-slate-400 truncate">{currentProfile.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="w-full flex items-center gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <LogOut className="w-3.5 h-3.5" />
            {t(language, 'signOut')}
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0 pb-16 md:pb-0">
        {/* Top Utility Bar */}
        <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 sm:px-6 py-2.5 md:py-3.5 flex items-center justify-between gap-2 sm:gap-4 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <StudyMindLogo branding={branding} size="xs" className="md:hidden" />
            <span className="md:hidden text-sm font-bold tracking-tight truncate">{branding.appName}</span>
            <span className="hidden md:inline text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
              {navItems.find((n) => n.id === activeTab)?.label}
            </span>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton language={language} />
            <button
              type="button"
              onClick={() => handleLanguageChange(language === 'en' ? 'hi' : 'en')}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Globe className="w-3.5 h-3.5" />
              {language === 'en' ? 'EN' : 'हिं'}
            </button>
            <button
              type="button"
              onClick={() => handleThemeChange(theme === 'light' ? 'dark' : 'light')}
              aria-label="Toggle theme"
              className="p-2 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Active View */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6">
          <Suspense
            fallback={
              <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                {language === 'hi' ? 'लोड हो रहा है...' : 'Loading section...'}
              </div>
            }
          >
            {activeTab === 'dashboard' && (
              <DashboardView
                uid={user.uid}
                profile={currentProfile}
                language={language}
                documents={documents}
                notes={notes}
                quizzes={quizzes}
                questionBank={questionBank}
                revisions={revisions}
                tasks={tasks}
                sessions={sessions}
                onNavigate={setActiveTab}
                onManageSubjects={() => setShowSubjectModal(true)}
              />
            )}
            {activeTab === 'pdf' && (
              <PdfAssistantView
                uid={user.uid}
                profile={currentProfile}
                language={language}
                documents={documents}
                aiStatus={aiStatus}
                onManageSubjects={() => setShowSubjectModal(true)}
              />
            )}
            {activeTab === 'tutor' && (
              <AiTutorView
                uid={user.uid}
                profile={currentProfile}
                language={language}
                threads={threads}
                documents={documents}
                aiStatus={aiStatus}
              />
            )}
            {activeTab === 'notes' && (
              <NotesView
                uid={user.uid}
                profile={currentProfile}
                language={language}
                notes={notes}
                documents={documents}
                onManageSubjects={() => setShowSubjectModal(true)}
              />
            )}
            {activeTab === 'quiz' && (
              <QuizView
                uid={user.uid}
                profile={currentProfile}
                language={language}
                documents={documents}
                quizzes={quizzes}
                questionBank={questionBank}
                aiStatus={aiStatus}
                onManageSubjects={() => setShowSubjectModal(true)}
              />
            )}
            {activeTab === 'revision' && (
              <RevisionView
                uid={user.uid}
                profile={currentProfile}
                revisions={revisions}
                onManageSubjects={() => setShowSubjectModal(true)}
              />
            )}
            {activeTab === 'planner' && (
              <PlannerView
                uid={user.uid}
                profile={currentProfile}
                language={language}
                tasks={tasks}
                revisions={revisions}
                aiStatus={aiStatus}
                onManageSubjects={() => setShowSubjectModal(true)}
              />
            )}
            {activeTab === 'analytics' && (
              <AnalyticsView
                profile={currentProfile}
                sessions={sessions}
                quizzes={quizzes}
                revisions={revisions}
                tasks={tasks}
                questionBank={questionBank}
              />
            )}
            {activeTab === 'branding' && (
              <BrandingStudioView
                uid={user.uid}
                isAdmin={isAdmin}
                branding={branding}
                onUpdated={(next) => setBranding(next)}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsView
                uid={user.uid}
                profile={currentProfile}
                language={language}
                theme={theme}
                aiStatus={aiStatus}
                onChangeTheme={handleThemeChange}
                onChangeLanguage={handleLanguageChange}
              />
            )}
            {activeTab === 'about' && <AboutView branding={branding} />}
          </Suspense>
        </main>

        {/* Subtle Creator Signature Footer */}
        <footer className="max-w-7xl w-full mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 dark:text-slate-500 border-t border-slate-200/70 dark:border-slate-800/70 no-print">
          <span>{branding.appName}</span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[9px] font-bold tracking-tight text-white"
              style={{ backgroundColor: branding.primaryColor }}
            >
              JK
            </span>
            <span>{branding.creatorAttribution || 'Crafted by Jitesh Kumar'}</span>
          </span>
        </footer>
      </div>

      {/* Stylish Non-Intrusive Creator Watermark (desktop corner, click-through) */}
      <div
        aria-hidden="true"
        className="fixed bottom-4 right-5 z-30 pointer-events-none select-none hidden md:flex items-center gap-2 px-3 py-1.5 rounded-full border border-slate-200/70 dark:border-slate-800/70 bg-white/65 dark:bg-slate-900/65 backdrop-blur-sm opacity-65 shadow-xs no-print"
      >
        <span
          className="w-5 h-5 rounded-full inline-flex items-center justify-center text-[9px] font-bold tracking-tighter text-white shrink-0"
          style={{ backgroundColor: branding.primaryColor }}
        >
          JK
        </span>
        <span className="text-[11px] tracking-wide text-slate-600 dark:text-slate-300">
          {branding.creatorAttribution ? (
            branding.creatorAttribution.toLowerCase().includes('jitesh kumar') ? (
              <>
                Crafted by{' '}
                <span className="font-serif italic font-semibold tracking-normal text-slate-800 dark:text-slate-100">
                  Jitesh Kumar
                </span>
              </>
            ) : (
              branding.creatorAttribution
            )
          ) : (
            <>
              Crafted by{' '}
              <span className="font-serif italic font-semibold tracking-normal text-slate-800 dark:text-slate-100">
                Jitesh Kumar
              </span>
            </>
          )}
        </span>
      </div>

      {/* Quick Subject Add / Edit / Delete Modal */}
      {showSubjectModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4 no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="subject-modal-title"
        >
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div>
                <h2 id="subject-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {language === 'hi' ? 'विषय जोड़ें, बदलें या हटाएं' : 'Manage Your Subjects'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {language === 'hi'
                    ? 'नाम बदलने पर आपके नोट्स, PDF और प्लानर में भी विषय अपडेट हो जाएगा।'
                    : 'Renaming updates your notes, PDFs, revision cards, and planner tasks.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSubjectModal(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <SubjectManager
              uid={user.uid}
              subjects={currentProfile.subjects}
              language={language}
              title={language === 'hi' ? 'आपके विषय' : 'Active Subjects'}
            />

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowSubjectModal(false)}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium"
              >
                {language === 'hi' ? 'पूर्ण' : 'Done'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile "More" Slide-Up Sheet for 360px+ Devices (Oppo A37f Friendly) */}
      {showMobileMenu && (
        <div
          className="md:hidden fixed inset-0 z-50 flex flex-col justify-end bg-slate-950/60 no-print"
          role="dialog"
          aria-modal="true"
          aria-label={language === 'hi' ? 'अन्य विकल्प' : 'More navigation options'}
          onClick={() => setShowMobileMenu(false)}
        >
          <div
            className="w-full rounded-t-3xl border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 pt-3 pb-6 space-y-4 max-h-[82vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto" />

            <div className="flex items-center justify-between gap-3 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <StudyMindLogo branding={branding} size="sm" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{currentProfile.displayName}</p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{currentProfile.email}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileMenu(false)}
                aria-label="Close menu"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {mobileMoreTabs.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setShowMobileMenu(false);
                    }}
                    className={`min-h-[46px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-xs font-medium text-left transition-colors ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                        : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <PWAInstallButton language={language} showFallbackGuide fullWidth />
              <button
                type="button"
                onClick={() => {
                  setShowMobileMenu(false);
                  void signOut(auth);
                }}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
              >
                <LogOut className="w-4 h-4" />
                <span>{t(language, 'signOut')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation (<= 10% sticky viewport cap on 640px Oppo A37f) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-5 items-center no-print">
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setShowMobileMenu(false);
              }}
              className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium ${
                active ? 'text-blue-700 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-[62px]">{item.label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setShowMobileMenu((prev) => !prev)}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium ${
            showMobileMenu || isMoreTabActive ? 'text-blue-700 dark:text-sky-400' : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          <MoreHorizontal className="w-4 h-4 shrink-0" />
          <span>{language === 'hi' ? 'अधिक' : 'More'}</span>
        </button>
      </nav>

      <OfflineIndicator language={language} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <StudyMindShell />
    </ErrorBoundary>
  );
}
