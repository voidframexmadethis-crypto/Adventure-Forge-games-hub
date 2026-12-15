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
  xboxModel: string;
  isWiiU: boolean;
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
      xboxModel: '',
      isWiiU: false,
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
  const isWiiU = /nintendo\s*wiiu|nintendo\s*wii\s*u|\bwiiu\b|\bwii\s*u\b/i.test(ua);
  const xboxMatch = /\bxbox\b/i.test(ua);
  const xboxModel = !xboxMatch
    ? ''
    : /series\s*x|scarlett/i.test(ua)
      ? 'Xbox Series X'
      : /series\s*s/i.test(ua)
        ? 'Xbox Series S'
        : /one\s*s\b/i.test(ua)
          ? 'Xbox One S'
          : /one\s*x|scorpio|scorpion/i.test(ua)
            ? 'Xbox Scorpio'
            : /one\b/i.test(ua)
              ? 'Xbox One'
              : 'Xbox';
  const isXbox = Boolean(xboxModel);
  const isIPadOS =
    navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
  const isIOS = /iphone|ipad|ipod/i.test(ua) || isIPadOS;
  const isAndroid = /android/i.test(ua);
  const isWindows = /windows/i.test(ua) && !isXbox;
  const isMac = /macintosh|mac os x/i.test(ua) && !isIOS && !isWiiU;
  const isLinux =
    /linux|x11|cros/i.test(ua) && !isAndroid && !isXbox && !isMac && !isWiiU;

  let platformLabel = 'Web Browser';
  if (isXbox) {
    platformLabel =
      xboxModel === 'Xbox' ? 'Xbox Console Browser' : `${xboxModel} Console Browser`;
  } else if (isWiiU) platformLabel = 'Wii U Browser';
  else if (isIOS) platformLabel = /iphone|ipod/i.test(ua) ? 'iPhone Safari' : 'iPad Safari';
  else if (isAndroid) platformLabel = 'Android Mobile / Tablet';
  else if (isMac) platformLabel = 'Mac Desktop';
  else if (isWindows) platformLabel = 'Windows PC';
  else if (isLinux) platformLabel = 'Linux PC';

  let browserFamily = 'Standard Browser';
  if (isWiiU) browserFamily = 'Wii U Internet Browser';
  else if (lowerUa.includes('edg')) browserFamily = 'Microsoft Edge';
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
    xboxModel,
    isWiiU,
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
