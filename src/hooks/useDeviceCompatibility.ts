import {useEffect, useState} from 'react';

export interface DeviceCompatibilityProfile {
  platformLabel: string;
  browserFamily: string;
  orientation: 'portrait' | 'landscape';
  viewportWidth: number;
  viewportHeight: number;
  hasTouch: boolean;
  hasFinePointer: boolean;
  isXbox: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  supportsGamepad: boolean;
  supportsFullscreen: boolean;
  supportsServiceWorker: boolean;
  isStandalone: boolean;
}

function readProfile(): DeviceCompatibilityProfile {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return {
      platformLabel: 'Web Browser',
      browserFamily: 'Standard Web',
      orientation: 'landscape',
      viewportWidth: 1280,
      viewportHeight: 800,
      hasTouch: false,
      hasFinePointer: true,
      isXbox: false,
      isIOS: false,
      isAndroid: false,
      supportsGamepad: false,
      supportsFullscreen: false,
      supportsServiceWorker: false,
      isStandalone: false,
    };
  }

  const ua = navigator.userAgent || '';
  const lowerUa = ua.toLowerCase();
  const isXbox = /\bxbox\b/i.test(ua);
  const isIPadOS =
    navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
  const isIOS = /iphone|ipad|ipod/i.test(ua) || isIPadOS;
  const isAndroid = /android/i.test(ua);
  const isWindows = /windows/i.test(ua) && !isXbox;
  const isMac = /macintosh|mac os x/i.test(ua) && !isIOS;
  const isLinux = /linux|x11|cros/i.test(ua) && !isAndroid && !isXbox && !isMac;

  let platformLabel = 'Web Browser';
  if (isXbox) platformLabel = 'Xbox Console Browser';
  else if (isIOS) platformLabel = /iphone|ipod/i.test(ua) ? 'iPhone Safari' : 'iPad Safari';
  else if (isAndroid) platformLabel = 'Android Mobile / Tablet';
  else if (isMac) platformLabel = 'Mac Desktop';
  else if (isWindows) platformLabel = 'Windows PC';
  else if (isLinux) platformLabel = 'Linux PC';

  let browserFamily = 'Standard Browser';
  if (lowerUa.includes('edg')) browserFamily = 'Microsoft Edge';
  else if (lowerUa.includes('chrome') || lowerUa.includes('crios')) browserFamily = 'Chrome / Chromium';
  else if (lowerUa.includes('firefox') || lowerUa.includes('fxios')) browserFamily = 'Firefox';
  else if (lowerUa.includes('safari')) browserFamily = 'Safari / WebKit';

  const hasTouch = 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0;
  const hasFinePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: fine)').matches
      : !hasTouch;

  const isStandalone =
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches) ||
    (navigator as unknown as {standalone?: boolean}).standalone === true;

  const docAny = document as unknown as {
    fullscreenEnabled?: boolean;
    webkitFullscreenEnabled?: boolean;
  };

  return {
    platformLabel,
    browserFamily,
    orientation: window.innerWidth >= window.innerHeight ? 'landscape' : 'portrait',
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
    hasTouch,
    hasFinePointer,
    isXbox,
    isIOS,
    isAndroid,
    supportsGamepad: typeof navigator.getGamepads === 'function',
    supportsFullscreen: Boolean(docAny.fullscreenEnabled || docAny.webkitFullscreenEnabled),
    supportsServiceWorker: 'serviceWorker' in navigator,
    isStandalone,
  };
}

export function useDeviceCompatibility(): DeviceCompatibilityProfile {
  const [profile, setProfile] = useState<DeviceCompatibilityProfile>(() => readProfile());

  useEffect(() => {
    const refresh = () => setProfile(readProfile());
    window.addEventListener('resize', refresh);
    window.addEventListener('orientationchange', refresh);
    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    mq?.addEventListener?.('change', refresh);
    return () => {
      window.removeEventListener('resize', refresh);
      window.removeEventListener('orientationchange', refresh);
      mq?.removeEventListener?.('change', refresh);
    };
  }, []);

  return profile;
}
