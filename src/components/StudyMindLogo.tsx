import React, { useState } from 'react';
import type { BrandingConfig } from '../types/studymind';

interface StudyMindLogoProps {
  branding?: Pick<BrandingConfig, 'appName' | 'logoUrl' | 'primaryColor'>;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-7 h-7 rounded-lg',
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-10 h-10 rounded-xl',
  lg: 'w-14 h-14 rounded-2xl',
  xl: 'w-24 h-24 rounded-3xl',
} as const;

export const StudyMindLogo: React.FC<StudyMindLogoProps> = ({
  branding,
  size = 'sm',
  className = '',
}) => {
  const [imgFailed, setImgFailed] = useState(false);
  const src = branding?.logoUrl || '/pwa-192x192.png';
  const boxClass = SIZE_MAP[size];

  if (!imgFailed) {
    return (
      <img
        src={src}
        alt={branding?.appName || 'StudyMind'}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${boxClass} object-cover shrink-0 select-none ${className}`}
      />
    );
  }

  return (
    <div
      className={`${boxClass} flex items-center justify-center shrink-0 bg-[#0F1F40] border border-sky-400/30 ${className}`}
      aria-label={branding?.appName || 'StudyMind'}
    >
      <svg viewBox="0 0 64 64" className="w-[72%] h-[72%]" fill="none" aria-hidden="true">
        <path d="M32 10L46 24L32 42L18 24L32 10Z" stroke="#E0F2FE" strokeWidth="2.8" strokeLinejoin="round" />
        <path d="M32 14L40 24L32 37L24 24L32 14Z" fill="#38BDF8" />
        <path
          d="M14 28V48H29C30.8 48 32 49.4 32 51C32 49.4 33.2 48 35 48H50V28"
          stroke="#F8FAFC"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
};
