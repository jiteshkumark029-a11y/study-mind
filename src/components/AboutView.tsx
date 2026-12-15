import React from 'react';
import { ShieldCheck } from 'lucide-react';
import type { BrandingConfig } from '../types/studymind';
import { StudyMindLogo } from './StudyMindLogo';

export const AboutView: React.FC<{ branding: BrandingConfig }> = ({ branding }) => {
  return (
    <div className="max-w-4xl space-y-6">
      <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="h-44 sm:h-56 w-full bg-slate-900 overflow-hidden">
          <img
            src="/src/assets/images/studymind_hero_desk_1797338718872.jpg"
            alt="StudyMind academic workspace"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="p-5 sm:p-8 space-y-4">
          <div className="flex items-center gap-3">
            <StudyMindLogo branding={branding} size="md" />
            <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 dark:text-slate-100">{branding.appName}</h1>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{branding.tagline}</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            StudyMind unifies grounded PDF analysis, Socratic AI tutoring in English and Hindi, auto-saving notes, timed adaptive quizzes, spaced repetition flashcards, exam countdown planning, and A4 PDF exports into a single distraction-free academic workspace.
          </p>
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Private, owner-isolated student workspace
            </span>
            <span>{branding.creatorAttribution}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
