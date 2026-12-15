import React, { useState } from 'react';
import { Palette, Save, ShieldAlert } from 'lucide-react';
import { saveBrandingConfig } from '../services/firestoreData';
import type { BrandingConfig } from '../types/studymind';

interface BrandingStudioViewProps {
  uid: string;
  isAdmin: boolean;
  branding: BrandingConfig;
  onUpdated: (next: BrandingConfig) => void;
}

export const BrandingStudioView: React.FC<BrandingStudioViewProps> = ({
  uid,
  isAdmin,
  branding,
  onUpdated,
}) => {
  const [form, setForm] = useState<BrandingConfig>(branding);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');

  if (!isAdmin) {
    return (
      <div className="max-w-lg mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-3">
        <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto" />
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Owner Access Required</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Only authorized owner/admin accounts can modify global branding, colors, logo, and creator attribution.
        </p>
      </div>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatus('');
    try {
      await saveBrandingConfig(uid, form);
      onUpdated(form);
      setStatus('Global branding updated for all users.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Failed to save branding.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="max-w-3xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6"
    >
      <div className="flex items-center gap-2.5 border-b border-slate-100 dark:border-slate-800 pb-4">
        <Palette className="w-5 h-5 text-blue-600 dark:text-sky-400" />
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Owner Branding Studio</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Customize global app identity, colors, favicon, and creator attribution
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Application Name</label>
          <input
            type="text"
            required
            maxLength={60}
            value={form.appName}
            onChange={(e) => setForm({ ...form, appName: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Creator Attribution</label>
          <input
            type="text"
            required
            maxLength={100}
            value={form.creatorAttribution}
            onChange={(e) => setForm({ ...form, creatorAttribution: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Tagline</label>
        <input
          type="text"
          maxLength={140}
          value={form.tagline}
          onChange={(e) => setForm({ ...form, tagline: e.target.value })}
          className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Logo URL (optional)</label>
          <input
            type="url"
            value={form.logoUrl}
            onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
            placeholder="https://..."
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Favicon URL (optional)</label>
          <input
            type="url"
            value={form.faviconUrl}
            onChange={(e) => setForm({ ...form, faviconUrl: e.target.value })}
            placeholder="/icon.svg"
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Primary Color</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={form.primaryColor}
              onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
              className="h-9 w-12 rounded border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={form.primaryColor}
              onChange={(e) => setForm({ ...form, primaryColor: e.target.value })}
              className="flex-1 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Accent Color</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={form.accentColor}
              onChange={(e) => setForm({ ...form, accentColor: e.target.value })}
              className="h-9 w-12 rounded border border-slate-200 dark:border-slate-700"
            />
            <input
              type="text"
              value={form.accentColor}
              onChange={(e) => setForm({ ...form, accentColor: e.target.value })}
              className="flex-1 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Default Theme</label>
          <select
            value={form.defaultTheme}
            onChange={(e) => setForm({ ...form, defaultTheme: e.target.value as 'light' | 'dark' })}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
          >
            <option value="light">Light Mode</option>
            <option value="dark">Dark Mode</option>
          </select>
        </div>
      </div>

      {status && <p className="text-xs text-blue-700 dark:text-sky-400">{status}</p>}

      <button
        type="submit"
        disabled={saving}
        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 disabled:opacity-50"
      >
        <Save className="w-3.5 h-3.5" />
        {saving ? 'Saving...' : 'Save Global Branding'}
      </button>
    </form>
  );
};
