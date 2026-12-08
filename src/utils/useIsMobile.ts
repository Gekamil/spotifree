import { useState, useEffect } from 'react';

const TV_UA_RE =
  /Android\s*TV|GoogleTV|SMART-TV|SmartTV|Web0S|WebOS|Tizen|BRAVIA|AFT[A-Z0-9]|MiBox|Shield|CrKey|Roku|FireTV|AppleTV|NetCast/i;

export function isTvViewport(
  width: number,
  height: number,
  ua: string = '',
  coarsePointer?: boolean
): boolean {
  if (TV_UA_RE.test(ua)) return true;
  if (coarsePointer === false && width >= 640 && width / Math.max(1, height) >= 1.35) {
    // Non-touch landscape screens (e.g. 960x540 TV WebView at 2x DPI or 720p/1080p/4K TVs)
    // should always render Desktop rather than Mobile, unless already caught below.
    return width >= 1700 && height >= 900;
  }
  return false;
}

export function shouldUseMobileLayout(
  width: number,
  height: number,
  ua: string = '',
  coarsePointer?: boolean,
  breakpoint = 768
): boolean {
  if (TV_UA_RE.test(ua)) return false;
  if (coarsePointer === false && width >= 640 && width / Math.max(1, height) >= 1.45) {
    return false;
  }
  return width < breakpoint;
}

function readViewportSignals() {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800, ua: '', coarse: false };
  }
  const width = window.innerWidth || 1280;
  const height = window.innerHeight || 800;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const coarse = typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)').matches : undefined;
  return { width, height, ua, coarse };
}

export function useIsMobile(breakpoint = 768): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    const { width, height, ua, coarse } = readViewportSignals();
    return shouldUseMobileLayout(width, height, ua, coarse, breakpoint);
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const checkMobile = () => {
      const { width, height, ua, coarse } = readViewportSignals();
      setIsMobile(shouldUseMobileLayout(width, height, ua, coarse, breakpoint));
    };

    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, [breakpoint]);

  return isMobile;
}

export function useIsTv(): boolean {
  const [isTv, setIsTv] = useState<boolean>(() => {
    const { width, height, ua, coarse } = readViewportSignals();
    return isTvViewport(width, height, ua, coarse);
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const checkTv = () => {
      const { width, height, ua, coarse } = readViewportSignals();
      setIsTv(isTvViewport(width, height, ua, coarse));
    };

    checkTv();
    window.addEventListener('resize', checkTv);
    return () => window.removeEventListener('resize', checkTv);
  }, []);

  return isTv;
}
