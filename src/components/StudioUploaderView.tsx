import {useMemo, useState} from 'react';
import type {ChangeEvent, DragEvent, FormEvent} from 'react';
import {
  CheckCircle2,
  Crown,
  Eye,
  FileArchive,
  Film,
  Image as ImageIcon,
  Layers,
  Plus,
  Save,
  Sparkles,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {
  APP_CATEGORIES,
  type AppDeliveryType,
  type GameCategory,
  type GameListingStatus,
  type PwaBundleInfo,
  type StudioGameRecord,
  type TargetPlatformKey,
} from '../../shared/types.ts';
import {ResilientImage} from './ResilientImage.tsx';

export interface UploaderFormState {
  id: string;
  title: string;
  tagline: string;
  category: GameCategory;
  status: GameListingStatus;
  featured: boolean;
  vaultExclusive: boolean;
  description: string;
  coverImage: string;
  heroImage: string;
  screenshotsText: string;
  trailerUrl: string;
  trailerPoster: string;
  pricePlaceholder: string;
  availabilityPlaceholder: string;
  versionPlaceholder: string;
  releasePlaceholder: string;
  devicesText: string;
  payhipProductId: string;
  payhipCheckoutUrl: string;
  externalStoragePath: string;
  storageProviderLabel: string;
  downloadPackageUrl: string;
  downloadPackageName: string;
  downloadPlatforms: string[];
  testedInstallPlatforms: TargetPlatformKey[];
  downloadFormatLabel: string;
  deliveryType: AppDeliveryType;
  launchUrl: string;
  installNotes: string;
  editorialBadge: 'none' | 'game_of_the_week' | 'game_of_the_month' | 'game_of_the_year';
}

interface StudioUploaderViewProps {
  studioToken: string;
  games: StudioGameRecord[];
  form: UploaderFormState;
  setForm: React.Dispatch<React.SetStateAction<UploaderFormState>>;
  formPwaBundle: PwaBundleInfo | null;
  setFormPwaBundle: React.Dispatch<React.SetStateAction<PwaBundleInfo | null>>;
  savingGame: boolean;
  onStartNewGame: () => void;
  onSelectExistingGame: (game: StudioGameRecord) => void;
  onSubmitGame: (e: FormEvent, overrideStatus?: GameListingStatus) => Promise<void>;
  onUploadCompleted: (updatedGame?: StudioGameRecord) => Promise<void>;
  onStatusMessage: (msg: string) => void;
  onUnauthorized: () => void;
}

const TESTED_TARGETS: TargetPlatformKey[] = [
  'iPhone',
  'iPad',
  'Android',
  'Windows',
  'Mac',
  'Linux',
  'Xbox',
];

const PACKAGE_PLATFORMS = [
  'iPhone & iPad Safari',
  'Android Browser',
  'Windows',
  'macOS',
  'Linux',
  'Xbox Edge Browser',
];

export function StudioUploaderView({
  studioToken,
  games,
  form,
  setForm,
  formPwaBundle,
  setFormPwaBundle,
  savingGame,
  onStartNewGame,
  onSelectExistingGame,
  onSubmitGame,
  onUploadCompleted,
  onStatusMessage,
  onUnauthorized,
}: StudioUploaderViewProps) {
  const [uploadProgress, setUploadProgress] = useState<{
    label: string;
    percent: number;
  } | null>(null);
  const [dragTarget, setDragTarget] = useState<'zip' | 'cover' | 'hero' | 'trailer' | null>(null);
  const [previewMode, setPreviewMode] = useState<'card' | 'banner'>('card');

  const screenshotsList = useMemo(
    () =>
      form.screenshotsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    [form.screenshotsText],
  );

  const uploadMediaWithProgress = (
    file: File,
    label: string,
    onDone: (url: string, originalName: string) => void,
  ) => {
    const reader = new FileReader();
    setUploadProgress({label: `Preparing ${label}...`, percent: 10});
    reader.onload = () => {
      const base64 = String(reader.result || '');
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/studio/upload');
      xhr.withCredentials = true;
      xhr.setRequestHeader('Content-Type', 'application/json');
      if (studioToken && studioToken !== 'cookie_session') {
        xhr.setRequestHeader('Authorization', `Bearer ${studioToken}`);
      }

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) {
          const pct = Math.min(95, Math.max(15, Math.round((ev.loaded / ev.total) * 90)));
          setUploadProgress({label: `Uploading ${label} (${file.name})...`, percent: pct});
        }
      };

      xhr.onload = () => {
        if (xhr.status === 401) {
          setUploadProgress(null);
          onUnauthorized();
          return;
        }
        try {
          const data = JSON.parse(xhr.responseText || '{}') as {
            url?: string;
            originalName?: string;
            error?: string;
          };
          if (xhr.status >= 200 && xhr.status < 300 && data.url) {
            setUploadProgress({label: `${label} uploaded`, percent: 100});
            onDone(data.url, data.originalName || file.name);
            onStatusMessage(`Uploaded ${data.originalName || file.name} successfully.`);
            window.setTimeout(() => setUploadProgress(null), 1600);
          } else {
            setUploadProgress(null);
            onStatusMessage(data.error || `Failed to upload ${label}.`);
          }
        } catch {
          setUploadProgress(null);
          onStatusMessage(`Upload failed for ${label}. Ensure file is under 10 MB.`);
        }
      };

      xhr.onerror = () => {
        setUploadProgress(null);
        onStatusMessage(`Network error uploading ${label}.`);
      };

      xhr.send(JSON.stringify({filename: file.name, dataBase64: base64}));
    };
    reader.onerror = () => {
      setUploadProgress(null);
      onStatusMessage(`Could not read ${file.name}.`);
    };
    reader.readAsDataURL(file);
  };

  const uploadZipBundleWithProgress = (file: File) => {
    if (!file.name.toLowerCase().endsWith('.zip')) {
      onStatusMessage('Choose a .zip file for the game package.');
      return;
    }
    if (file.size < 22) {
      onStatusMessage('This ZIP file is too small to be a valid archive.');
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      onStatusMessage('Game packages must be 50 MB or smaller.');
      return;
    }
    setUploadProgress({label: `Uploading game package (${file.name})...`, percent: 8});
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/studio/pwa-zip');
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    if (studioToken && studioToken !== 'cookie_session') {
      xhr.setRequestHeader('Authorization', `Bearer ${studioToken}`);
    }
    xhr.setRequestHeader('X-Filename', file.name);
    xhr.setRequestHeader('X-Publish', form.status === 'published' ? 'true' : 'false');
    if (form.id) xhr.setRequestHeader('X-Game-Id', form.id);
    if (form.title.trim()) xhr.setRequestHeader('X-Game-Title', encodeURIComponent(form.title.trim()));

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        const pct = Math.min(92, Math.max(12, Math.round((ev.loaded / ev.total) * 90)));
        setUploadProgress({label: `Uploading ${file.name}...`, percent: pct});
      }
    };

    xhr.onload = async () => {
      if (xhr.status === 401) {
        setUploadProgress(null);
        onUnauthorized();
        return;
      }
      try {
        const data = JSON.parse(xhr.responseText || '{}') as {
          game?: StudioGameRecord;
          pwaBundle?: PwaBundleInfo;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && data.game && data.pwaBundle) {
          setUploadProgress({label: 'Package inspected & indexed', percent: 100});
          setForm((prev) => ({
            ...prev,
            id: data.game!.id,
            title: prev.title || data.game!.title,
            status: data.game!.status,
            externalStoragePath: data.game!.externalStoragePath || prev.externalStoragePath,
            downloadPackageUrl: data.game!.downloadPackageUrl,
            downloadPackageName: data.game!.downloadPackageName,
            downloadPlatforms: data.game!.downloadPlatforms || prev.downloadPlatforms,
            testedInstallPlatforms: data.game!.testedInstallPlatforms || prev.testedInstallPlatforms,
            downloadFormatLabel: data.game!.downloadFormatLabel || prev.downloadFormatLabel,
          }));
          setFormPwaBundle(data.pwaBundle);
          await onUploadCompleted(data.game);
          onStatusMessage(
            `Package ready for "${data.game.title}" (${data.pwaBundle.fileCount} files extracted).`,
          );
          window.setTimeout(() => setUploadProgress(null), 1800);
        } else {
          setUploadProgress(null);
          onStatusMessage(data.error || 'Game ZIP inspection failed.');
        }
      } catch {
        setUploadProgress(null);
        onStatusMessage('ZIP upload failed. Ensure the .zip is valid and under 50 MB.');
      }
    };

    xhr.onerror = () => {
      setUploadProgress(null);
      onStatusMessage('Network error while uploading ZIP bundle.');
    };

    xhr.send(file);
  };

  const handleDrop = (
    e: DragEvent<HTMLElement>,
    target: 'zip' | 'cover' | 'hero' | 'trailer',
  ) => {
    e.preventDefault();
    setDragTarget(null);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;

    if (target === 'zip') {
      uploadZipBundleWithProgress(file);
    } else if (target === 'cover') {
      uploadMediaWithProgress(file, 'Cover Artwork', (url) =>
        setForm((prev) => ({...prev, coverImage: url, heroImage: prev.heroImage || url})),
      );
    } else if (target === 'hero') {
      uploadMediaWithProgress(file, 'Banner Artwork', (url) =>
        setForm((prev) => ({...prev, heroImage: url})),
      );
    } else if (target === 'trailer') {
      uploadMediaWithProgress(file, 'Trailer Video', (url) =>
        setForm((prev) => ({...prev, trailerUrl: url})),
      );
    }
  };

  const handleScreenshotUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadMediaWithProgress(file, 'Screenshot', (url) =>
      setForm((prev) => ({
        ...prev,
        screenshotsText: prev.screenshotsText.trim()
          ? `${prev.screenshotsText.trim()}\n${url}`
          : url,
      })),
    );
    e.target.value = '';
  };

  const removeScreenshot = (idx: number) => {
    const next = screenshotsList.filter((_, i) => i !== idx);
    setForm((prev) => ({...prev, screenshotsText: next.join('\n')}));
  };

  const checklist = [
    {label: 'Title & Tagline', done: Boolean(form.title.trim() && form.tagline.trim())},
    {label: 'Cover / Hero Artwork', done: Boolean(form.coverImage.trim() || form.heroImage.trim())},
    {
      label: 'Download Package / External URL',
      done: Boolean(form.externalStoragePath.trim() || form.downloadPackageUrl.trim()),
    },
    {label: 'Payhip Checkout Link', done: Boolean(form.payhipCheckoutUrl.trim())},
  ];

  return (
    <div className="space-y-6">
      {/* Top Uploader Bar: Target Existing Game or Start Fresh */}
      <section className="obsidian-surface rounded-3xl border border-amber-400/25 p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5">
            <UploadCloud className="w-3.5 h-3.5" />
            <span>Adventure Forge Studio · Game Uploader &amp; Publisher</span>
          </p>
          <h2 className="mt-1 font-display text-2xl font-bold text-white">
            {form.id ? `Updating Release: ${form.title || form.id}` : 'Upload & Publish a New Game'}
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-zinc-400">
            Upload your game package, attach artwork, screenshots, and trailers, preview the live marketplace listing, and publish in one step.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {games.length > 0 && (
            <select
              aria-label="Load existing game into uploader"
              value={form.id}
              onChange={(e) => {
                const chosen = games.find((g) => g.id === e.target.value);
                if (chosen) {
                  onSelectExistingGame(chosen);
                } else {
                  onStartNewGame();
                }
              }}
              className="min-h-[42px] rounded-xl border border-white/15 bg-[#080A0F] px-3.5 text-xs font-medium text-white focus:outline-none focus:border-amber-400"
            >
              <option value="">+ Create Brand New Game</option>
              {games.map((g) => (
                <option key={g.id} value={g.id}>
                  Edit: {g.title} ({g.status})
                </option>
              ))}
            </select>
          )}

          {form.id && (
            <button
              type="button"
              onClick={onStartNewGame}
              className="min-h-[42px] px-4 rounded-xl border border-amber-400/35 bg-amber-400/10 hover:bg-amber-400/20 text-xs font-semibold text-amber-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Release</span>
            </button>
          )}
        </div>
      </section>

      {/* Plain-language guide: three steps only */}
      <section className="rounded-3xl border border-amber-400/25 bg-[#0D1017] p-5 sm:p-6">
        <h3 className="font-display text-xl font-bold text-white">Three steps to publish</h3>
        <ol className="mt-3 space-y-3 text-base text-zinc-200 leading-relaxed list-decimal list-inside">
          <li>
            <span className="font-semibold text-white">Add your game file.</span> Press the
            big button in Step 1.
          </li>
          <li>
            <span className="font-semibold text-white">Add one cover picture.</span> That is
            enough to start.
          </li>
          <li>
            <span className="font-semibold text-white">Add a name, then press Publish.</span>{' '}
            Every other box is optional.
          </li>
        </ol>
      </section>

      {/* Active Upload Progress Bar */}
      {uploadProgress && (
        <div
          role="status"
          className="rounded-2xl border border-amber-400/40 bg-[#0D1017] p-4 space-y-2 shadow-lg"
        >
          <div className="flex items-center justify-between text-xs font-semibold">
            <span className="text-amber-200 flex items-center gap-2">
              <UploadCloud className="w-4 h-4 text-amber-300 animate-pulse" />
              <span>{uploadProgress.label}</span>
            </span>
            <span className="font-mono text-amber-300 tabular-nums">{uploadProgress.percent}%</span>
          </div>
          <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-300 to-emerald-400 transition-all duration-200"
              style={{width: `${uploadProgress.percent}%`}}
            />
          </div>
        </div>
      )}

      {/* Main Split: Left Form Workflow (7 cols) + Right Live Preview & Publish Column (5 cols) */}
      <form
        onSubmit={(e) => void onSubmitGame(e)}
        className="af-simple-form grid grid-cols-1 xl:grid-cols-12 gap-6 items-start"
      >
        {/* Left Workflow */}
        <div className="xl:col-span-7 space-y-6">
          {/* Step 1: Game File Upload */}
          <section className="obsidian-surface rounded-3xl border border-white/[0.09] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-11 h-11 rounded-xl border border-amber-400/35 bg-amber-400/10 flex items-center justify-center text-amber-300 font-bold text-base">
                  1
                </div>
                <div>
                  <h3 className="font-display text-xl font-bold text-white">Game File Upload</h3>
                  <p className="text-sm text-zinc-400">
                    Upload a game ZIP / PWA package (.zip up to 50 MB) or link your external storage file.
                  </p>
                </div>
              </div>
            </div>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragTarget('zip');
              }}
              onDragLeave={() => setDragTarget(null)}
              onDrop={(e) => handleDrop(e, 'zip')}
              className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${
                dragTarget === 'zip'
                  ? 'border-amber-300 bg-amber-400/10'
                  : 'border-white/15 bg-[#080A0F] hover:border-amber-400/45'
              }`}
            >
              <FileArchive className="w-8 h-8 text-amber-300 mx-auto" />
              <p className="mt-2.5 text-base font-semibold text-white">
                Drag &amp; drop your game <span className="font-mono text-amber-300">.zip</span> archive here
              </p>
              <p className="mt-1 text-sm text-zinc-400">
                Inspects manifest.json &amp; archive entries for authorized download delivery.
              </p>
              <label className="mt-4 gold-pill-button min-h-[56px] px-6 rounded-full text-base font-extrabold text-[#07080A] inline-flex items-center gap-2 cursor-pointer">
                <UploadCloud className="w-4 h-4" />
                <span>Choose Game Package (.zip)</span>
                <input
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) uploadZipBundleWithProgress(f);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {formPwaBundle && (
              <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/[0.06] p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-zinc-400 block">Entry Path</span>
                  <span className="font-mono text-white truncate block">
                    {formPwaBundle.entryFile || 'Archive'}
                  </span>
                </div>
                <div>
                  <span className="text-zinc-400 block">Files</span>
                  <span className="font-mono text-white tabular-nums">{formPwaBundle.fileCount}</span>
                </div>
                <div>
                  <span className="text-zinc-400 block">Manifest</span>
                  <span className={formPwaBundle.manifestFound ? 'text-emerald-300' : 'text-zinc-400'}>
                    {formPwaBundle.manifestFound ? formPwaBundle.manifestName || 'Detected' : 'None'}
                  </span>
                </div>
                <div>
                  <span className="text-zinc-400 block">Archive Size</span>
                  <span className="font-mono text-white tabular-nums">
                    {(formPwaBundle.totalSizeBytes / 1024 / 1024).toFixed(2)} MB
                  </span>
                </div>
              </div>
            )}

            <details className="af-more">
              <summary>Use a storage link instead of a file</summary>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  External Storage URL / Key
                </label>
                <input
                  type="text"
                  value={form.externalStoragePath}
                  onChange={(e) => setForm({...form, externalStoragePath: e.target.value})}
                  placeholder="https://storage.yourdomain.com/game-v1.zip"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Storage Provider Label
                </label>
                <input
                  type="text"
                  value={form.storageProviderLabel}
                  onChange={(e) => setForm({...form, storageProviderLabel: e.target.value})}
                  placeholder="e.g. Cloudflare R2, Owner Storage"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>
            </details>
          </section>

          {/* Step 2: Artwork, Screenshots & Trailer */}
          <section className="obsidian-surface rounded-3xl border border-white/[0.09] p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5">
                              <div className="w-11 h-11 rounded-xl border border-amber-400/35 bg-amber-400/10 flex items-center justify-center text-amber-300 font-bold text-base">
                  2
                </div>
                <div>
                  <h3 className="font-display text-xl font-bold text-white">
                  Artwork, Screenshots &amp; Trailer
                </h3>
                <p className="text-sm text-zinc-400">
                  Upload store cover art, widescreen featured banner art, gallery screenshots, and MP4/WebM gameplay trailers.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Cover Artwork */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragTarget('cover');
                }}
                onDragLeave={() => setDragTarget(null)}
                onDrop={(e) => handleDrop(e, 'cover')}
                className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                  dragTarget === 'cover'
                    ? 'border-amber-300 bg-amber-400/10'
                    : 'border-white/[0.08] bg-[#080A0F]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-amber-300" />
                    Cover Card Artwork
                  </span>
                  <label className="px-3 py-1 rounded-full border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 text-[11px] font-semibold text-amber-200 cursor-pointer">
                    Upload
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          uploadMediaWithProgress(f, 'Cover Artwork', (url) =>
                            setForm((prev) => ({
                              ...prev,
                              coverImage: url,
                              heroImage: prev.heroImage || url,
                            })),
                          );
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                <input
                  type="text"
                  value={form.coverImage}
                  onChange={(e) => setForm({...form, coverImage: e.target.value})}
                  placeholder="Image URL or upload JPG/PNG/WEBP"
                  className="w-full min-h-[40px] rounded-xl border border-white/10 bg-[#050608] px-3 text-xs text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              {/* Featured Hero Artwork */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragTarget('hero');
                }}
                onDragLeave={() => setDragTarget(null)}
                onDrop={(e) => handleDrop(e, 'hero')}
                className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                  dragTarget === 'hero'
                    ? 'border-amber-300 bg-amber-400/10'
                    : 'border-white/[0.08] bg-[#080A0F]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    Wide Hero Banner
                  </span>
                  <label className="px-3 py-1 rounded-full border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 text-[11px] font-semibold text-amber-200 cursor-pointer">
                    Upload
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          uploadMediaWithProgress(f, 'Hero Banner', (url) =>
                            setForm((prev) => ({...prev, heroImage: url})),
                          );
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                <input
                  type="text"
                  value={form.heroImage}
                  onChange={(e) => setForm({...form, heroImage: e.target.value})}
                  placeholder="Widescreen hero URL"
                  className="w-full min-h-[40px] rounded-xl border border-white/10 bg-[#050608] px-3 text-xs text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            {/* Trailer Video Upload */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragTarget('trailer');
              }}
              onDragLeave={() => setDragTarget(null)}
              onDrop={(e) => handleDrop(e, 'trailer')}
              className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                dragTarget === 'trailer'
                  ? 'border-amber-300 bg-amber-400/10'
                  : 'border-white/[0.08] bg-[#080A0F]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Film className="w-3.5 h-3.5 text-amber-300" />
                  Official Trailer Video (MP4 / WEBM)
                </span>
                <label className="px-3 py-1 rounded-full border border-amber-400/40 bg-amber-400/10 hover:bg-amber-400/20 text-[11px] font-semibold text-amber-200 cursor-pointer">
                  Upload Trailer
                  <input
                    type="file"
                    accept=".mp4,.webm"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) {
                        uploadMediaWithProgress(f, 'Trailer Video', (url) =>
                          setForm((prev) => ({...prev, trailerUrl: url})),
                        );
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              <input
                type="text"
                value={form.trailerUrl}
                onChange={(e) => setForm({...form, trailerUrl: e.target.value})}
                placeholder="https://... or upload MP4/WEBM gameplay trailer"
                className="w-full min-h-[40px] rounded-xl border border-white/10 bg-[#050608] px-3 text-xs text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            {/* Screenshots Gallery Manager */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-amber-300" />
                  Screenshots ({screenshotsList.length})
                </span>
                <label className="px-3 py-1.5 rounded-full border border-white/15 bg-white/[0.04] hover:border-amber-400/40 text-[11px] font-semibold text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer">
                  <Plus className="w-3.5 h-3.5 text-amber-300" />
                  <span>Add Screenshot</span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,.webp"
                    className="hidden"
                    onChange={handleScreenshotUpload}
                  />
                </label>
              </div>

              {screenshotsList.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {screenshotsList.map((src, idx) => (
                    <div
                      key={`${src}-${idx}`}
                      className="group relative aspect-video rounded-xl overflow-hidden border border-white/10 bg-[#080A0F]"
                    >
                      <ResilientImage
                        src={src}
                        alt={`Screenshot ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => removeScreenshot(idx)}
                        aria-label={`Remove screenshot ${idx + 1}`}
                        className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-black/75 border border-white/20 text-zinc-300 hover:text-rose-300 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <details className="af-more">
                <summary>Paste picture links instead</summary>
                <div>
              <textarea
                rows={2}
                value={form.screenshotsText}
                onChange={(e) => setForm({...form, screenshotsText: e.target.value})}
                placeholder="Paste screenshot URLs (one per line) or upload above"
                className="w-full rounded-xl border border-white/10 bg-[#07080A] p-3 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
              />
                </div>
              </details>
            </div>
          </section>

          {/* Step 3: Description & Product Info */}
          <section className="obsidian-surface rounded-3xl border border-white/[0.09] p-5 sm:p-6 space-y-5">
            <div className="flex items-center gap-2.5">
                              <div className="w-11 h-11 rounded-xl border border-amber-400/35 bg-amber-400/10 flex items-center justify-center text-amber-300 font-bold text-base">
                  3
                </div>
                <div>
                  <h3 className="font-display text-xl font-bold text-white">
                  Description &amp; Store Listing Info
                </h3>
                <p className="text-sm text-zinc-400">
                  Configure title, genre, pricing, Payhip checkout link, and verified device targets.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Game Title *</label>
                <input
                  type="text"
                  required
                  value={form.title}
                  onChange={(e) => setForm({...form, title: e.target.value})}
                  placeholder="Enter your game title"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Tagline</label>
                <input
                  type="text"
                  value={form.tagline}
                  onChange={(e) => setForm({...form, tagline: e.target.value})}
                  placeholder="Enter a short tagline for your game"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Category</label>
                <select
                  value={form.category}
                  onChange={(e) => setForm({...form, category: e.target.value as GameCategory})}
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
                >
                  {!APP_CATEGORIES.includes(form.category) && (
                    <option value={form.category}>{form.category} (legacy)</option>
                  )}
                  {APP_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Price Display</label>
                <input
                  type="text"
                  value={form.pricePlaceholder}
                  onChange={(e) => setForm({...form, pricePlaceholder: e.target.value})}
                  placeholder="$9.99"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Version</label>
                <input
                  type="text"
                  value={form.versionPlaceholder}
                  onChange={(e) => setForm({...form, versionPlaceholder: e.target.value})}
                  placeholder="v1.0.0"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">Release Window</label>
                <input
                  type="text"
                  value={form.releasePlaceholder}
                  onChange={(e) => setForm({...form, releasePlaceholder: e.target.value})}
                  placeholder="Available Now"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Full Description</label>
              <textarea
                rows={4}
                value={form.description}
                onChange={(e) => setForm({...form, description: e.target.value})}
                placeholder="Describe gameplay, story, features, and supported controllers..."
                className="w-full rounded-xl border border-white/10 bg-[#07080A] p-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <details className="af-more">
              <summary>More options: payment, delivery, placement, and devices</summary>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Payhip Product ID
                </label>
                <input
                  type="text"
                  value={form.payhipProductId}
                  onChange={(e) => setForm({...form, payhipProductId: e.target.value})}
                  placeholder="e.g. aBcDe"
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Payhip Checkout URL
                </label>
                <input
                  type="url"
                  value={form.payhipCheckoutUrl}
                  onChange={(e) => setForm({...form, payhipCheckoutUrl: e.target.value})}
                  placeholder="https://payhip.com/b/..."
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            {/* App delivery */}
            <div className="rounded-xl border border-amber-400/20 bg-amber-400/[0.04] p-4 space-y-4">
              <div>
                <p className="text-xs font-bold text-amber-200">Delivery type</p>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  Customers see this on the product page and in their delivery result.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    How the app is delivered
                  </label>
                  <select
                    value={form.deliveryType}
                    onChange={(e) =>
                      setForm({...form, deliveryType: e.target.value as AppDeliveryType})
                    }
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
                  >
                    <option value="pwa">Installable PWA</option>
                    <option value="browser">Browser app</option>
                    <option value="download">Downloadable package</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                    App launch URL
                  </label>
                  <input
                    type="url"
                    value={form.launchUrl}
                    onChange={(e) => setForm({...form, launchUrl: e.target.value})}
                    placeholder="https://yourapp.example.com"
                    className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white focus:outline-none focus:border-amber-400"
                  />
                  <p className="mt-1 text-[11px] text-zinc-500">
                    Shown only after a verified purchase.
                  </p>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Install or delivery notes (optional)
                </label>
                <textarea
                  rows={2}
                  value={form.installNotes}
                  onChange={(e) => setForm({...form, installNotes: e.target.value})}
                  placeholder="Example: Open the link in Safari, then Add to Home Screen."
                  className="w-full rounded-xl border border-white/10 bg-[#07080A] p-3 text-xs text-white focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            {/* Placement & Award Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  Editorial Spotlight
                </label>
                <select
                  value={form.editorialBadge}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      editorialBadge: e.target.value as UploaderFormState['editorialBadge'],
                    })
                  }
                  className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-xs text-white focus:outline-none focus:border-amber-400"
                >
                  <option value="none">Standard Release</option>
                  <option value="game_of_the_week">★ Game of the Week</option>
                  <option value="game_of_the_month">◆ Game of the Month</option>
                  <option value="game_of_the_year">👑 Game of the Year</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-4 sm:pt-5">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.featured}
                    onChange={(e) => setForm({...form, featured: e.target.checked})}
                    className="w-4 h-4 accent-amber-400"
                  />
                  <span>Featured Banner</span>
                </label>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.vaultExclusive}
                    onChange={(e) => setForm({...form, vaultExclusive: e.target.checked})}
                    className="w-4 h-4 accent-amber-400"
                  />
                  <span>Exclusive Vault</span>
                </label>
              </div>
            </div>

            {/* Tested Platforms */}
            <div className="space-y-2 pt-2">
              <span className="block text-xs font-medium text-zinc-300">
                Tested Hardware Platforms (Strict Install Verification)
              </span>
              <div className="flex flex-wrap gap-2">
                {TESTED_TARGETS.map((target) => {
                  const checked = form.testedInstallPlatforms.includes(target);
                  return (
                    <button
                      key={target}
                      type="button"
                      onClick={() => {
                        const next = checked
                          ? form.testedInstallPlatforms.filter((k) => k !== target)
                          : [...form.testedInstallPlatforms, target];
                        setForm({...form, testedInstallPlatforms: next});
                      }}
                      className={`min-h-[36px] px-3 rounded-full border text-xs font-semibold cursor-pointer transition-colors ${
                        checked
                          ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-white/10 bg-[#080A0F] text-zinc-400 hover:text-white'
                      }`}
                    >
                      {target}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <span className="block text-xs font-medium text-zinc-300">
                Target Package Labels
              </span>
              <div className="flex flex-wrap gap-2">
                {PACKAGE_PLATFORMS.map((plat) => {
                  const checked = form.downloadPlatforms.includes(plat);
                  return (
                    <button
                      key={plat}
                      type="button"
                      onClick={() => {
                        const next = checked
                          ? form.downloadPlatforms.filter((p) => p !== plat)
                          : [...form.downloadPlatforms, plat];
                        setForm({...form, downloadPlatforms: next});
                      }}
                      className={`min-h-[34px] px-3 rounded-full border text-[11px] font-medium cursor-pointer transition-colors ${
                        checked
                          ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                          : 'border-white/10 bg-[#080A0F] text-zinc-400 hover:text-white'
                      }`}
                    >
                      {plat}
                    </button>
                  );
                })}
              </div>
            </div>
            </details>
          </section>
        </div>

        {/* Right Sticky Column: Live Storefront Preview & Simple Publishing Workflow */}
        <aside className="xl:col-span-5 xl:sticky xl:top-[84px] space-y-5">
          <div className="obsidian-surface rounded-3xl border border-amber-400/30 p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5" />
                <span>Live Listing Preview</span>
              </span>

              <div className="inline-flex items-center gap-1 p-0.5 rounded-full border border-white/10 bg-[#07080A]">
                <button
                  type="button"
                  onClick={() => setPreviewMode('card')}
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
                    previewMode === 'card' ? 'bg-amber-400 text-[#07080A]' : 'text-zinc-400'
                  }`}
                >
                  Store Card
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('banner')}
                  className={`px-3 py-1 rounded-full text-[11px] font-semibold cursor-pointer ${
                    previewMode === 'banner' ? 'bg-amber-400 text-[#07080A]' : 'text-zinc-400'
                  }`}
                >
                  Hero Banner
                </button>
              </div>
            </div>

            {previewMode === 'card' ? (
              <div className="rounded-2xl border border-white/[0.1] bg-[#080A0F] overflow-hidden shadow-xl">
                <div className="relative aspect-[16/10] bg-[#141822]">
                  <ResilientImage
                    src={form.coverImage || form.heroImage}
                    alt={form.title || 'Game cover preview'}
                    fallbackTitle={form.title || 'New Adventure Forge Release'}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#080A0F] via-transparent to-transparent" />
                </div>
                <div className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-amber-300 font-medium">{form.category}</span>
                    <span className="font-mono font-bold text-white tabular-nums">
                      {form.pricePlaceholder || 'Price TBD'}
                    </span>
                  </div>
                  <h4 className="font-display text-lg font-bold text-white truncate">
                    {form.title.trim() || 'Untitled Game Release'}
                  </h4>
                  <p className="text-xs text-zinc-400 line-clamp-2">
                    {form.tagline.trim() || 'Add a short tagline to describe your release.'}
                  </p>
                </div>
              </div>
            ) : (
              <div className="relative aspect-[16/9] rounded-2xl border border-amber-400/35 bg-[#080A0F] overflow-hidden shadow-xl">
                <ResilientImage
                  src={form.heroImage || form.coverImage}
                  alt={form.title || 'Hero banner preview'}
                  fallbackTitle={form.title || 'Hero Banner'}
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#06070A] via-[#06070A]/45 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 p-4 space-y-1.5">
                  <p className="text-[11px] font-semibold text-amber-300 flex items-center gap-1">
                    <Crown className="w-3 h-3" />
                    <span>{form.category}</span>
                  </p>
                  <h4 className="font-display text-xl font-extrabold text-white truncate">
                    {form.title.trim() || 'Untitled Featured Game'}
                  </h4>
                  <p className="text-xs text-zinc-300 truncate">
                    {form.tagline.trim() || 'Restore · Customize · Dominate'}
                  </p>
                </div>
              </div>
            )}

            {/* Publishing Readiness Checklist */}
            <div className="space-y-2 pt-2 border-t border-white/[0.08]">
              <p className="text-xs font-semibold text-zinc-300">Release Checklist</p>
              <div className="space-y-1.5">
                {checklist.map((item) => (
                  <div key={item.label} className="flex items-center gap-2 text-xs">
                    <CheckCircle2
                      className={`w-4 h-4 shrink-0 ${
                        item.done ? 'text-emerald-400' : 'text-zinc-600'
                      }`}
                    />
                    <span className={item.done ? 'text-zinc-200' : 'text-zinc-500'}>
                      {item.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Publishing Actions */}
            <div className="pt-2 space-y-2.5">
              <button
                type="button"
                disabled={savingGame}
                onClick={(e) => void onSubmitGame(e, 'published')}
                className="gold-pill-button w-full min-h-[56px] rounded-full text-base font-extrabold text-[#07080A] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <UploadCloud className="w-4 h-4" />
                <span>
                  {savingGame ? 'Publishing...' : form.id ? 'Update & Publish Live' : 'Publish to Storefront'}
                </span>
              </button>

              <button
                type="submit"
                disabled={savingGame}
                onClick={() => {
                  if (form.status === 'published') {
                    setForm((prev) => ({...prev, status: 'draft'}));
                  }
                }}
                className="w-full min-h-[52px] rounded-full border border-white/15 bg-white/[0.04] hover:border-amber-400/45 text-base font-semibold text-zinc-200 inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <Save className="w-4 h-4 text-amber-300" />
                <span>{savingGame ? 'Saving...' : 'Save as Draft'}</span>
              </button>
            </div>
          </div>
        </aside>
      </form>
    </div>
  );
}
