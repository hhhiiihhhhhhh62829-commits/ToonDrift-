import { useEffect, useState } from 'react';
import { RotateCw } from 'lucide-react';

export function LandscapeGuard() {
  const [isPortraitMobile, setIsPortraitMobile] = useState(false);

  useEffect(() => {
    const checkOrientation = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const isTouch =
        window.matchMedia('(pointer: coarse)').matches ||
        'ontouchstart' in window ||
        navigator.maxTouchPoints > 0;
      const narrowMobile = Math.min(w, h) < 760;
      setIsPortraitMobile(h > w && (isTouch || narrowMobile));
    };

    checkOrientation();
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);
    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
    };
  }, []);

  if (!isPortraitMobile) return null;

  const tryLockLandscape = async () => {
    try {
      const docEl = document.documentElement;
      if (docEl.requestFullscreen) {
        await docEl.requestFullscreen();
      }
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (mode: string) => Promise<void>;
      };
      if (orientation?.lock) {
        await orientation.lock('landscape');
      }
    } catch {
      // Browser may disallow orientation lock outside installed PWA; overlay remains active until rotated.
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#0e1117] px-6 text-center text-white">
      <div className="mb-6 flex h-24 w-24 items-center justify-center rounded-2xl border-2 border-amber-400/70 bg-[#181c24]">
        <svg
          viewBox="0 0 64 64"
          className="h-14 w-14 text-amber-400 animate-phone-rotate"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="20" y="8" width="24" height="48" rx="4" />
          <line x1="29" y1="49" x2="35" y2="49" />
          <line x1="28" y1="14" x2="36" y2="14" />
        </svg>
      </div>

      <h1 className="font-display text-3xl font-extrabold tracking-wide uppercase text-white">
        Rotate Phone to Landscape
      </h1>
      <p className="mt-2 max-w-xs text-sm text-slate-300">
        Touge Legends is built for wide landscape steering and pedal controls. Turn your device sideways to drive.
      </p>

      <button
        type="button"
        onClick={tryLockLandscape}
        className="mt-6 inline-flex items-center gap-2 rounded-lg bg-amber-400 px-5 py-2.5 text-sm font-bold text-slate-950 transition-transform active:scale-95"
      >
        <RotateCw className="h-4 w-4" />
        Lock Landscape View
      </button>
    </div>
  );
}
