import {motion} from 'motion/react';
import {Gamepad2, Layers, Monitor, ShieldCheck, Smartphone} from 'lucide-react';
import {useDeviceCompatibility} from '../hooks/useDeviceCompatibility.ts';
import {PWAInstallButton} from '../hooks/usePWAInstall.tsx';

interface AboutPageProps {
  onBrowseCatalog: () => void;
}

export function AboutPage({onBrowseCatalog}: AboutPageProps) {
  const device = useDeviceCompatibility();

  return (
    <motion.div
      initial={{opacity: 0, y: 8}}
      animate={{opacity: 1, y: 0}}
      transition={{duration: 0.3, ease: [0.22, 1, 0.36, 1]}}
      className="space-y-10"
    >
      <section className="obsidian-surface rounded-3xl border border-amber-400/25 p-6 sm:p-10 lg:p-12">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold text-amber-300">Independent Game Craft</p>
          <h1 className="mt-2 font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white [text-wrap:balance]">
            About Adventure Forge
          </h1>
          <p className="mt-4 text-sm sm:text-base text-zinc-300 leading-relaxed">
            Adventure Forge operates as a dedicated download-and-install games marketplace serving iPhone and iPad Safari, Android phones and tablets, Windows, Mac, and Xbox—with custom checkout links backed by Payhip and authorized downloads delivered from owner-managed external storage.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onBrowseCatalog}
              className="gold-pill-button min-h-[44px] px-6 rounded-full text-sm font-bold text-[#07080A] transition-all cursor-pointer"
            >
              Explore Games
            </button>
            <PWAInstallButton />
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="obsidian-surface rounded-2xl border border-white/[0.08] p-6">
          <Smartphone className="w-5 h-5 text-amber-300" />
          <h2 className="mt-4 font-display text-lg font-bold text-white">
            Device-Specific Install Guides
          </h2>
          <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
            Honest per-device installation and Add to Home Screen / PWA guidance across iPhone, iPad, Android, Windows, Mac, and Xbox—claiming support only after testing.
          </p>
        </div>

        <div className="obsidian-surface rounded-2xl border border-white/[0.08] p-6">
          <Gamepad2 className="w-5 h-5 text-emerald-400" />
          <h2 className="mt-4 font-display text-lg font-bold text-white">
            Universal Storefront Navigation
          </h2>
          <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
            Responsive portrait, landscape, keyboard/mouse, and Gamepad API (Xbox controller) navigation for browsing, trailers, and managing downloaded libraries.
          </p>
        </div>

        <div className="obsidian-surface rounded-2xl border border-white/[0.08] p-6">
          <ShieldCheck className="w-5 h-5 text-amber-300" />
          <h2 className="mt-4 font-display text-lg font-bold text-white">
            Owner-Managed Storage &amp; Payhip
          </h2>
          <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
            Payhip handles checkout and webhook verification ONLY; downloadable ZIP/PWA packages live in owner-managed storage and unlock via short-lived authorized URLs.
          </p>
        </div>
      </section>

      {/* Honest Live Browser Feature Detection Summary */}
      <section
        aria-labelledby="device-readiness-heading"
        className="obsidian-surface rounded-2xl border border-white/[0.08] p-6 sm:p-8 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-amber-300">Live Browser Check</p>
            <h2 id="device-readiness-heading" className="mt-1 font-display text-xl font-bold text-white">
              Current Device Capabilities
            </h2>
          </div>
          <span className="font-mono text-xs text-zinc-400 tabular-nums">
            {device.viewportWidth}×{device.viewportHeight} · {device.orientation}
          </span>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 border-t border-white/[0.07] pt-5 text-xs">
          <div className="flex items-center justify-between gap-3 py-1">
            <dt className="text-zinc-400 flex items-center gap-2">
              <Monitor className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>Detected Platform</span>
            </dt>
            <dd className="text-zinc-200 font-medium text-right">{device.platformLabel}</dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-1">
            <dt className="text-zinc-400 flex items-center gap-2">
              <Gamepad2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Gamepad API</span>
            </dt>
            <dd className={device.supportsGamepad ? 'text-emerald-400' : 'text-zinc-400'}>
              {device.supportsGamepad ? 'Supported by Browser' : 'Unavailable'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3 py-1">
            <dt className="text-zinc-400 flex items-center gap-2">
              <Layers className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>Fullscreen Mode</span>
            </dt>
            <dd className="text-zinc-200">
              {device.supportsFullscreen ? 'Native Fullscreen API' : 'Viewport Fill Fallback'}
            </dd>
          </div>
        </dl>

        <p className="text-xs text-zinc-500 leading-relaxed">
          Note: Browser feature detection reflects the current browser only. Final QA should be verified on physical iPhone/iPad Safari, Android, Windows, Mac, and Xbox Edge hardware before release.
        </p>
      </section>
    </motion.div>
  );
}
