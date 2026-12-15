import {useEffect, useState} from 'react';
import {Download, Gamepad2, Monitor, Share, Smartphone, WifiOff, X} from 'lucide-react';
import {useDeviceCompatibility} from './useDeviceCompatibility.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'; platform: string}>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const device = useDeviceCompatibility();

  useEffect(() => {
    setIsInstalled(device.isStandalone);
  }, [device.isStandalone]);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const {outcome} = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS: device.isIOS,
    isXbox: device.isXbox,
    isWiiU: device.isWiiU,
    platformLabel: device.platformLabel,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export function PWAInstallButton({compact = false}: {compact?: boolean}) {
  const {isInstallable, isInstalled, isIOS, isXbox, isWiiU, platformLabel, install} =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 rounded-xl border border-sky-400/30 bg-sky-500/10 text-sky-300 hover:bg-sky-500/20 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-2 text-xs font-medium min-h-[44px]' : 'px-4 py-2 text-sm font-medium min-h-[44px]'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Install Hub App</span>
      </button>
    );
  }

  const label = isXbox
    ? 'Console Mode'
    : isWiiU
      ? 'Console Browser'
      : isIOS
        ? 'Add to Home Screen'
        : 'Install App';

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] text-zinc-200 hover:border-sky-400/40 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-2 text-xs font-medium min-h-[44px]' : 'px-4 py-2 text-sm font-medium min-h-[44px]'
        }`}
      >
        {isXbox || isWiiU ? (
          <Gamepad2 className="w-4 h-4 shrink-0 text-emerald-400" />
        ) : (
          <Smartphone className="w-4 h-4 shrink-0 text-sky-400" />
        )}
        <span>{label}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-guide-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0E1116] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-sky-400">Detected: {platformLabel}</p>
                <h3 id="pwa-guide-title" className="mt-1 text-lg font-semibold text-white">
                  Install Adventure Forge Hub
                </h3>
                <p className="mt-1 text-sm text-zinc-400">
                  Add this storefront app to your device home screen or dock where supported by your browser.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-zinc-400 hover:text-white hover:bg-white/5 cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-5 space-y-3 text-sm text-zinc-300">
              <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
                <p className="font-medium text-white flex items-center gap-2">
                  <Share className="w-4 h-4 text-sky-400 shrink-0" />
                  iPhone & iPad Safari
                </p>
                <p className="mt-1.5 text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  Tap <span className="text-zinc-200 font-medium">Share</span> in Safari and select{' '}
                  <span className="text-zinc-200 font-medium">Add to Home Screen</span> for standalone launch.
                </p>
              </div>

              <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
                <p className="font-medium text-white flex items-center gap-2">
                  <Monitor className="w-4 h-4 text-emerald-400 shrink-0" />
                  Android, Windows & Mac Browsers
                </p>
                <p className="mt-1.5 text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  In Edge, Chrome, or Mac Safari, use the browser’s{' '}
                  <span className="text-zinc-200 font-medium">Install App</span> or{' '}
                  <span className="text-zinc-200 font-medium">Add to Dock</span> option when supported.
                </p>
              </div>

              <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
                <p className="font-medium text-white flex items-center gap-2">
                  <Gamepad2 className="w-4 h-4 text-amber-300 shrink-0" />
                  Xbox Consoles
                </p>
                <p className="mt-1.5 text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  Open Adventure Forge in Microsoft Edge on Xbox One, Xbox One S, Xbox Series S, Xbox Series X, or Xbox Scorpio and navigate with D-pad, Left Stick, A/B, and LB/RB bumpers.
                </p>
              </div>

              <div className="rounded-xl border border-white/8 bg-white/[0.03] p-3.5">
                <p className="font-medium text-white flex items-center gap-2">
                  <Gamepad2 className="w-4 h-4 text-emerald-300 shrink-0" />
                  Wii U Browser
                </p>
                <p className="mt-1.5 text-xs sm:text-sm text-zinc-400 leading-relaxed">
                  Open Adventure Forge in the Wii U Internet Browser and download game ZIPs from the game page. If the legacy browser cannot load the page, use a phone, tablet, or computer for the same release.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed bottom-20 lg:bottom-6 left-4 right-4 sm:left-auto sm:right-6 z-50 flex items-center gap-2.5 rounded-xl border border-amber-400/30 bg-[#14171D] px-4 py-2.5 text-xs font-medium text-amber-200 shadow-2xl"
    >
      <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
      <span>Offline connection — viewing cached storefront data.</span>
    </div>
  );
}
