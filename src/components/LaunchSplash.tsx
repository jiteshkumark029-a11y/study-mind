import React, { useEffect, useState } from 'react';
import type { BrandingConfig } from '../types/studymind';
import { StudyMindLogo } from './StudyMindLogo';

interface LaunchSplashProps {
  branding: BrandingConfig;
}

export const LaunchSplash: React.FC<LaunchSplashProps> = ({ branding }) => {
  const [phase, setPhase] = useState<'active' | 'fading' | 'done'>(() => {
    if (typeof window === 'undefined') return 'done';
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    return reduced ? 'done' : 'active';
  });

  useEffect(() => {
    if (phase !== 'active') return;
    const fadeTimer = window.setTimeout(() => setPhase('fading'), 1050);
    const doneTimer = window.setTimeout(() => setPhase('done'), 1420);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [phase]);

  if (phase === 'done') return null;

  return (
    <div
      onClick={() => setPhase('done')}
      role="presentation"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#09132A] text-white select-none cursor-pointer transition-opacity duration-300 ${
        phase === 'fading' ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="relative flex flex-col items-center px-6 text-center">
        {/* Lightweight GPU-only expanding halo */}
        <div
          aria-hidden="true"
          className="absolute -top-4 w-32 h-32 rounded-full border border-sky-400/35 sm-splash-ring"
        />

        {/* Animated pop-up brand mark */}
        <div className="relative p-1.5 rounded-[26px] bg-gradient-to-b from-sky-400/40 to-blue-700/20 shadow-xl sm-splash-pop">
          <StudyMindLogo branding={branding} size="xl" className="ring-1 ring-white/15" />
        </div>

        <h1 className="mt-5 text-2xl sm:text-3xl font-bold tracking-tight text-white sm-splash-rise">
          {branding.appName}
        </h1>
        <p className="mt-1.5 text-xs sm:text-sm text-sky-200/80 max-w-xs sm-splash-rise-delayed">
          {branding.tagline || 'AI-Powered Study Companion'}
        </p>
      </div>

      <p className="absolute bottom-7 text-[11px] tracking-wide text-slate-400 sm-splash-rise-delayed">
        {branding.creatorAttribution || 'Crafted by Jitesh Kumar'}
      </p>
    </div>
  );
};
