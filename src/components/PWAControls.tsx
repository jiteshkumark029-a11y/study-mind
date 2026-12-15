import React, { useState } from 'react';
import { Download, Smartphone, WifiOff } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';
import { t } from '../i18n/translations';
import type { LanguageCode } from '../types/studymind';

export const PWAInstallButton: React.FC<{
  language?: LanguageCode;
  showFallbackGuide?: boolean;
  fullWidth?: boolean;
}> = ({ language = 'en', showFallbackGuide = false, fullWidth = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const btnBase = fullWidth
    ? 'w-full flex items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-medium min-h-[44px] transition-colors'
    : 'flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 min-h-[40px]';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={
          fullWidth
            ? `${btnBase} bg-[#0F1F40] text-white hover:bg-blue-950`
            : btnBase
        }
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>{language === 'hi' ? 'ऐप इंस्टॉल करें' : 'Install App'}</span>
      </button>
    );
  }

  if (isIOS || showFallbackGuide) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={
            fullWidth
              ? `${btnBase} border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800`
              : btnBase
          }
        >
          <Smartphone className="w-3.5 h-3.5 shrink-0" />
          <span>{language === 'hi' ? 'होम स्क्रीन पर जोड़ें' : 'Add to Home'}</span>
        </button>
        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
              <div className="flex items-center gap-3">
                <img src="/pwa-192x192.png" alt="StudyMind" className="w-11 h-11 rounded-xl shrink-0" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {isIOS
                      ? 'Install StudyMind on iOS'
                      : language === 'hi'
                        ? 'फ़ोन की होम स्क्रीन पर इंस्टॉल करें'
                        : 'Install on Android Home Screen'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">StudyMind PWA</p>
                </div>
              </div>
              {isIOS ? (
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  1. Tap the <strong>Share</strong> icon in Safari.<br />
                  2. Scroll down and select <strong>Add to Home Screen</strong>.
                </p>
              ) : (
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {language === 'hi' ? (
                    <>
                      1. Chrome या ब्राउज़र में ऊपर दाईं ओर <strong>⋮ (Menu)</strong> दबाएं।<br />
                      2. <strong>Add to Home screen</strong> या <strong>Install app</strong> चुनें — StudyMind लोगो के साथ आपकी होम स्क्रीन पर जुड़ जाएगा।
                    </>
                  ) : (
                    <>
                      1. Tap the <strong>⋮ (Menu)</strong> button in Chrome or Android Browser.<br />
                      2. Select <strong>Add to Home screen</strong> or <strong>Install app</strong> to place the StudyMind icon on your phone home screen.
                    </>
                  )}
                </p>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium min-h-[44px]"
              >
                {language === 'hi' ? 'बंद करें' : 'Close'}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC<{ language: LanguageCode }> = ({ language }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;
  return (
    <div className="fixed bottom-16 md:bottom-4 right-3 sm:right-4 z-50 flex items-center gap-2 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-100">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>{t(language, 'offlineBanner')}</span>
    </div>
  );
};
