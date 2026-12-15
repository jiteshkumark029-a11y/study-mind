import React, { useState } from 'react';
import { deleteUser } from 'firebase/auth';
import { Download, Save, Shield, Trash2 } from 'lucide-react';
import { auth } from '../firebase/client';
import { t } from '../i18n/translations';
import type { AiStatusResponse } from '../services/aiClient';
import { deleteAllUserData, exportAllUserData, updateUserProfile } from '../services/firestoreData';
import type { LanguageCode, ThemeMode, UserProfile } from '../types/studymind';
import { PWAInstallButton } from './PWAControls';
import { SubjectManager } from './SubjectManager';

interface SettingsViewProps {
  uid: string;
  profile: UserProfile;
  language: LanguageCode;
  theme: ThemeMode;
  aiStatus: AiStatusResponse | null;
  onChangeTheme: (next: ThemeMode) => void;
  onChangeLanguage: (next: LanguageCode) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  uid,
  profile,
  language,
  theme,
  aiStatus,
  onChangeTheme,
  onChangeLanguage,
}) => {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [photoURL, setPhotoURL] = useState(profile.photoURL);
  const [educationLevel, setEducationLevel] = useState(profile.educationLevel);
  const [targetExam, setTargetExam] = useState(profile.targetExam);
  const [examDate, setExamDate] = useState(profile.examDate);
  const [dailyTarget, setDailyTarget] = useState(profile.dailyStudyTargetMinutes);
  const [notificationsEnabled, setNotificationsEnabled] = useState(profile.notificationsEnabled);

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg('');
    try {
      await updateUserProfile(uid, {
        displayName: displayName.trim() || 'Student',
        photoURL: photoURL.trim(),
        educationLevel: educationLevel.trim(),
        targetExam: targetExam.trim(),
        examDate,
        dailyStudyTargetMinutes: dailyTarget,
        preferredLanguage: language,
        theme,
        notificationsEnabled,
      });
      setStatusMsg('Profile and study preferences saved.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleDataExport = async () => {
    const dump = await exportAllUserData(uid);
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `studymind-account-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    try {
      await deleteAllUserData(uid);
      if (auth.currentUser) {
        await deleteUser(auth.currentUser);
      }
    } catch (err) {
      setStatusMsg(
        err instanceof Error
          ? `${err.message} (If required by Firebase Auth, sign out and sign back in recently before deleting your account.)`
          : 'Account deletion failed.',
      );
      setDeleting(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Settings & Privacy</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Student profile, subject management, study preferences, AI usage transparency, and account controls
        </p>
      </div>

      {/* Install on Phone / Home Screen */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <img src="/pwa-192x192.png" alt="StudyMind" className="w-10 h-10 rounded-xl shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {language === 'hi' ? 'फ़ोन ऐप (Home Screen App)' : 'Mobile App & Home Screen'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {language === 'hi'
                ? 'StudyMind को अपने Android फ़ोन की होम स्क्रीन पर लोगो के साथ इंस्टॉल करें।'
                : 'Install StudyMind with its app icon onto your phone home screen for instant launch.'}
            </p>
          </div>
        </div>
        <PWAInstallButton language={language} showFallbackGuide />
      </div>

      {/* Interactive Subject Manager (Add / Edit / Delete) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-3">
        <SubjectManager
          uid={uid}
          subjects={profile.subjects}
          language={language}
          title={language === 'hi' ? 'विषय प्रबंधित करें (जोड़ें, संपादित करें, हटाएं)' : 'Subjects (Add, Edit & Delete)'}
        />
      </div>

      <form
        onSubmit={handleSave}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
      >
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Student Profile & Goals</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Full Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Profile Image URL</label>
            <input
              type="url"
              value={photoURL}
              onChange={(e) => setPhotoURL(e.target.value)}
              placeholder="https://..."
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Education Level</label>
            <input
              type="text"
              value={educationLevel}
              onChange={(e) => setEducationLevel(e.target.value)}
              placeholder="e.g. Class 12 / B.Tech / UPSC"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Target Exam</label>
            <input
              type="text"
              value={targetExam}
              onChange={(e) => setTargetExam(e.target.value)}
              placeholder="e.g. JEE Main / Semester Finals"
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Exam Date</label>
            <input
              type="date"
              value={examDate}
              onChange={(e) => setExamDate(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              Daily Study Target (minutes)
            </label>
            <input
              type="number"
              min={15}
              max={720}
              value={dailyTarget}
              onChange={(e) => setDailyTarget(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Preferred Language</label>
            <select
              value={language}
              onChange={(e) => onChangeLanguage(e.target.value as LanguageCode)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी (Hindi)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">Theme</label>
            <select
              value={theme}
              onChange={(e) => onChangeTheme(e.target.value as ThemeMode)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
            >
              <option value="light">Light Mode</option>
              <option value="dark">Dark Mode</option>
            </select>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pt-6">
            <input
              type="checkbox"
              checked={notificationsEnabled}
              onChange={(e) => setNotificationsEnabled(e.target.checked)}
            />
            Revision & Break Reminders
          </label>
        </div>

        {statusMsg && <p className="text-xs text-blue-700 dark:text-sky-400">{statusMsg}</p>}

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? 'Saving...' : t(language, 'saveChanges')}
        </button>
      </form>

      {/* AI Usage & Privacy Controls */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <Shield className="w-4 h-4 text-blue-600 dark:text-sky-400" />
            <span>AI Service & Privacy</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Provider: <strong>{aiStatus?.provider || 'gemini'}</strong> · Model: <strong>{aiStatus?.model || 'gemini-4-hydrogen'}</strong>
            <br />
            Status: <strong>{aiStatus?.configured ? 'Active (server-side)' : 'Not configured on server'}</strong>
            <br />
            OCR Service: <strong>{aiStatus?.ocrConfigured ? 'Configured' : 'Not configured (searchable PDFs supported)'}</strong>
            <br />
            Hourly AI Requests: <span className="tabular-nums">{aiStatus?.usage.usedThisHour ?? 0} / {aiStatus?.usage.limitPerHour ?? 60}</span>
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            All uploaded PDFs, notes, quizzes, and study logs are strictly private to your verified account.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Data Export & Account Deletion</h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleDataExport()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              Export All My Data (JSON)
            </button>
            <button
              type="button"
              onClick={() => setConfirmDelete((c) => !c)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-red-200 dark:border-red-800 text-xs font-medium text-red-700 dark:text-red-300"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Account
            </button>
          </div>
          {confirmDelete && (
            <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/60 p-3 space-y-2">
              <p className="text-xs text-red-800 dark:text-red-200">
                This permanently deletes all your PDFs, notes, quizzes, flashcards, and profile data.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleDeleteAccount()}
                  className="px-3 py-1.5 rounded bg-red-700 text-white text-xs font-medium"
                >
                  {deleting ? 'Deleting...' : 'Confirm Permanent Delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
