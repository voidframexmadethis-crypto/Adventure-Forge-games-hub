import {useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Gamepad2,
  Laptop,
  Monitor,
  Share,
  Smartphone,
  Tablet,
  Terminal,
} from 'lucide-react';
import type {PublicGameListing, TargetPlatformKey} from '../../shared/types.ts';
import {useDeviceCompatibility} from '../hooks/useDeviceCompatibility.ts';

interface DeviceInstallGuideProps {
  game: PublicGameListing;
  compact?: boolean;
}

interface PlatformInstructionSpec {
  key: TargetPlatformKey;
  label: string;
  browserHint: string;
  downloadStep: string;
  installSteps: string[];
  pwaStep?: string;
}

const PLATFORM_SPECS: PlatformInstructionSpec[] = [
  {
    key: 'iPhone',
    label: 'iPhone',
    browserHint: 'iPhone Safari',
    downloadStep:
      'Sign in after verified Payhip checkout, tap Download Game to receive your authorized package URL from owner-managed storage, and save the ZIP to the Files app.',
    installSteps: [
      'Open the Files app on iPhone and locate the downloaded game archive in Downloads.',
      'Tap the .zip archive once to extract its contents into a local folder, or follow the package README for this release.',
    ],
    pwaStep:
      'If this release includes a tested web/PWA bundle hosted at its authorized install URL, open it in iPhone Safari, tap the Share button, and choose Add to Home Screen.',
  },
  {
    key: 'iPad',
    label: 'iPad',
    browserHint: 'iPad Safari',
    downloadStep:
      'Sign in after verified Payhip checkout, tap Download Game to start the authorized download from owner-managed storage, and open Safari Downloads.',
    installSteps: [
      'Open Safari Downloads or the iPadOS Files app and tap the downloaded .zip package to extract it.',
      'Follow the included release notes or local launcher instructions for iPadOS.',
    ],
    pwaStep:
      'When installing a tested PWA release in iPad Safari, tap Share in the toolbar and choose Add to Home Screen.',
  },
  {
    key: 'Android',
    label: 'Android',
    browserHint: 'Android Chrome / Edge',
    downloadStep:
      'Sign in after verified Payhip checkout, tap Download Game to fetch the authorized package from owner-managed storage into your device Downloads folder.',
    installSteps: [
      'Open your Android Files app and extract or run the downloaded game package according to the release format.',
      'Allow any standard file extraction needed for the downloaded archive.',
    ],
    pwaStep:
      'For a tested PWA install on Android Chrome or Edge, open the browser menu (⋮) on the authorized package URL and tap Install App or Add to Home Screen.',
  },
  {
    key: 'Windows',
    label: 'Windows',
    browserHint: 'Windows 10 / 11 Desktop & Edge/Chrome',
    downloadStep:
      'Sign in after verified Payhip checkout and click Download Game to download the authorized archive from owner-managed storage.',
    installSteps: [
      'Open File Explorer → Downloads, right-click the downloaded .zip package, and choose Extract All.',
      'Run the verified desktop installer or launch instructions included inside the extracted package folder.',
    ],
    pwaStep:
      'For tested PWA builds in Microsoft Edge or Chrome on Windows, use the Install App icon in the address bar.',
  },
  {
    key: 'Mac',
    label: 'Mac',
    browserHint: 'macOS Safari / Chrome',
    downloadStep:
      'Sign in after verified Payhip checkout and click Download Game to fetch the authorized archive from owner-managed storage.',
    installSteps: [
      'Open Finder → Downloads and double-click the downloaded .zip archive to unpack it.',
      'Follow the included macOS install instructions or move the extracted app bundle to Applications.',
    ],
    pwaStep:
      'For tested web/PWA builds in macOS Safari, choose File → Add to Dock; in Chrome/Edge, select Install App.',
  },
  {
    key: 'Linux',
    label: 'Linux',
    browserHint: 'Linux Desktop (Chrome, Chromium, Edge, Firefox)',
    downloadStep:
      'Sign in after verified Payhip checkout and click Download Game to fetch the authorized archive from owner-managed storage.',
    installSteps: [
      'Open your file manager Downloads folder and extract the downloaded .zip archive, or run unzip on the file in a terminal.',
      'Follow the included Linux launch instructions (AppImage, .deb, or folder script) for this release.',
    ],
    pwaStep:
      'For tested PWA builds in Chrome, Chromium, or Edge on Linux, use the Install App icon in the address bar.',
  },
  ...(['Xbox One', 'Xbox One S', 'Xbox Series S', 'Xbox Series X', 'Xbox Scorpio'] as const).map(
    (model): PlatformInstructionSpec => ({
      key: model,
      label: model,
      browserHint: `${model} · Microsoft Edge`,
      downloadStep:
        'Open Adventure Forge in Microsoft Edge on your Xbox console, open this game page, and choose the release download link.',
      installSteps: [
        `Confirm this title lists ${model} as a tested platform before you buy.`,
        'Use an Xbox Wireless Controller: D-pad or Left Stick to move, A to select, B to go back, and LB/RB to change section.',
        'Choose Download ZIP from the Releases & downloads section, then open the saved package or follow the release notes.',
      ],
      pwaStep:
        'Xbox Edge keeps the store as a normal Edge page in Console Mode. Add it to your favorites from the Edge menu for fast launch.',
    }),
  ),
  {
    key: 'Wii U',
    label: 'Wii U',
    browserHint: 'Wii U Internet Browser',
    downloadStep:
      'Open Adventure Forge in the Wii U Internet Browser on your Wii U console, open this game page, and select the release ZIP download link.',
    installSteps: [
      'Confirm this title lists Wii U as a tested platform before you buy.',
      'Use the Wii U GamePad or Wii U Pro Controller to browse the storefront and select Download ZIP.',
      'If the legacy Wii U browser cannot show the modern page or finish the download, open Adventure Forge on a phone, tablet, or computer and download the same release ZIP there.',
    ],
    pwaStep:
      'Wii U does not support PWA installation. Download the game ZIP and follow the package install notes.',
  },
];

function isPlatformTested(key: TargetPlatformKey, tested: TargetPlatformKey[]): boolean {
  if (tested.includes(key)) return true;
  // Earlier listings used a generic "Xbox" label for all Xbox consoles.
  return key.startsWith('Xbox') && tested.includes('Xbox');
}

function getPlatformIcon(key: TargetPlatformKey) {
  switch (key) {
    case 'iPhone':
    case 'Android':
      return Smartphone;
    case 'iPad':
      return Tablet;
    case 'Windows':
      return Monitor;
    case 'Mac':
      return Laptop;
    case 'Linux':
      return Terminal;
    case 'Xbox One':
    case 'Xbox One S':
    case 'Xbox Series S':
    case 'Xbox Series X':
    case 'Xbox Scorpio':
    case 'Wii U':
    case 'Xbox':
      return Gamepad2;
  }
}

function detectInitialTab(
  platformLabel: string,
  tested: TargetPlatformKey[],
): TargetPlatformKey {
  const lower = platformLabel.toLowerCase();
  if (lower.includes('wii')) return 'Wii U';
  if (lower.includes('scorpio') || lower.includes('scorpion')) return 'Xbox Scorpio';
  if (lower.includes('series x')) return 'Xbox Series X';
  if (lower.includes('series s')) return 'Xbox Series S';
  if (lower.includes('one s')) return 'Xbox One S';
  if (lower.includes('xbox one') || lower.includes('xbox')) return 'Xbox One';
  if (lower.includes('ipad')) return 'iPad';
  if (lower.includes('iphone')) return 'iPhone';
  if (lower.includes('android')) return 'Android';
  if (lower.includes('mac')) return 'Mac';
  if (lower.includes('windows')) return 'Windows';
  if (lower.includes('linux')) return 'Linux';
  if (tested.length > 0) return tested[0];
  return 'iPhone';
}

export function DeviceInstallGuide({game, compact = false}: DeviceInstallGuideProps) {
  const device = useDeviceCompatibility();
  const testedPlatforms: TargetPlatformKey[] = Array.isArray(game.testedInstallPlatforms)
    ? game.testedInstallPlatforms
    : [];

  const [selectedPlatform, setSelectedPlatform] = useState<TargetPlatformKey>(() =>
    detectInitialTab(device.platformLabel, testedPlatforms),
  );

  const activeSpec =
    PLATFORM_SPECS.find((p) => p.key === selectedPlatform) ?? PLATFORM_SPECS[0];
  const isSelectedPlatformTested = isPlatformTested(activeSpec.key, testedPlatforms);
  const testedPlatformCount = PLATFORM_SPECS.filter((spec) =>
    isPlatformTested(spec.key, testedPlatforms),
  ).length;
  const isPwaPackage =
    Boolean(game.pwaBundle) ||
    (game.downloadFormatLabel || '').toLowerCase().includes('pwa') ||
    (game.downloadPackageName || '').toLowerCase().includes('pwa');

  return (
    <section
      aria-label={`Device download and installation guide for ${game.title}`}
      className={`obsidian-surface rounded-3xl border border-white/[0.09] ${
        compact ? 'p-4 sm:p-5 space-y-4' : 'p-6 sm:p-8 space-y-5'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-amber-300">Device Installation &amp; PWA Guide</p>
          <h3
            className={`mt-1 font-display font-bold text-white ${
              compact ? 'text-base' : 'text-xl'
            }`}
          >
            Platform-Specific Download &amp; Install Instructions
          </h3>
        </div>
        <span className="text-xs font-mono text-zinc-400 tabular-nums">
          Tested on {testedPlatformCount} of {PLATFORM_SPECS.length} platforms
        </span>
      </div>

      {/* Platform Selector Tabs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2" role="tablist" aria-label="Target device platforms">
        {PLATFORM_SPECS.map((spec) => {
          const Icon = getPlatformIcon(spec.key);
          const selected = selectedPlatform === spec.key;
          const tested = isPlatformTested(spec.key, testedPlatforms);
          return (
            <button
              key={spec.key}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setSelectedPlatform(spec.key)}
              className={`min-h-[44px] px-2.5 py-2 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                selected
                  ? 'border-amber-400/70 bg-amber-400/15 text-amber-200 shadow-[0_0_16px_-6px_rgba(245,196,81,0.45)]'
                  : 'border-white/10 bg-[#07080A] text-zinc-400 hover:text-white hover:border-amber-400/35'
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 shrink-0 ${
                  tested ? 'text-emerald-400' : 'text-zinc-500'
                }`}
              />
              <span>{spec.label}</span>
            </button>
          );
        })}
      </div>

      {/* Strict Tested-Platform Gate */}
      {isSelectedPlatformTested ? (
        <div className="rounded-2xl border border-emerald-500/25 bg-[#07080A] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                Installation Tested for {activeSpec.label} ({activeSpec.browserHint})
              </span>
            </p>
            <span className="text-[11px] font-mono text-zinc-400">
              Storage: {game.storageProviderLabel || 'Owner-Managed Storage'}
            </span>
          </div>

          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            {activeSpec.downloadStep}
          </p>

          <ol className="space-y-2 text-xs sm:text-sm text-zinc-300 list-decimal list-inside">
            {activeSpec.installSteps.map((step, i) => (
              <li key={i} className="leading-relaxed">
                {step}
              </li>
            ))}
          </ol>

          {isPwaPackage && activeSpec.pwaStep && (
            <div className="mt-3 pt-3 border-t border-white/[0.07] flex items-start gap-2.5 text-xs text-amber-200">
              <Share className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                <span className="font-semibold text-white">Add to Home Screen / PWA: </span>
                {activeSpec.pwaStep}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl border border-amber-400/25 bg-[#07080A] p-4 sm:p-5 space-y-2">
          <p className="text-sm font-semibold text-amber-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Installation Not Yet Tested on {activeSpec.label}</span>
          </p>
          <p className="text-xs sm:text-sm text-zinc-400 leading-relaxed">
            Adventure Forge does not claim {activeSpec.label} ({activeSpec.browserHint}) installation support for <span className="text-zinc-200">{game.title}</span> until this specific game build has been verified on {activeSpec.label} and marked as tested in Owner Studio.
          </p>
        </div>
      )}
    </section>
  );
}
