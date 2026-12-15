import {useCallback, useEffect, useState} from 'react';
import type {FormEvent} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileArchive,
  RefreshCw,
  Rocket,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import type {GameRelease, StudioGameRecord} from '../../shared/types.ts';
import {
  isPersistentStorageConnected,
  type UploadProgress,
} from '../lib/persistentStore.ts';
import {
  fetchGitHubReleaseStatus,
  GITHUB_MAX_ASSET_BYTES,
  uploadZipToGitHubRelease,
  type GitHubReleaseStatus,
  type GitHubUploadedRelease,
} from '../lib/githubReleases.ts';
import {
  deleteStudioRelease,
  fetchStudioReleases,
  formatReleaseBytes,
  makeReleaseId,
  normalizeReleaseDate,
  publishStudioRelease,
  releaseDownloadHref,
  releaseHasStoredFile,
  saveStudioRelease,
  todayIsoDate,
} from '../lib/releasesStore.ts';
import {ReleasesList} from './ReleasesList.tsx';

interface StudioReleasesManagerProps {
  games: StudioGameRecord[];
  onStatusMessage: (message: string) => void;
  onRefreshCatalog: () => Promise<void>;
}

interface SelectedZip {
  file: File;
  fileName: string;
  sizeBytes: number;
}

export function StudioReleasesManager({
  games,
  onStatusMessage,
  onRefreshCatalog,
}: StudioReleasesManagerProps) {
  const [releases, setReleases] = useState<GameRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [version, setVersion] = useState('');
  const [description, setDescription] = useState('');
  const [releaseDate, setReleaseDate] = useState(todayIsoDate());
  const [gameId, setGameId] = useState('');
  const [selectedZip, setSelectedZip] = useState<SelectedZip | null>(null);
  const [githubStatus, setGithubStatus] = useState<GitHubReleaseStatus | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [formMessage, setFormMessage] = useState<string | null>(null);
  const [busyReleaseId, setBusyReleaseId] = useState<string | null>(null);
  const [deletingReleaseId, setDeletingReleaseId] = useState<string | null>(null);
  const [listMessage, setListMessage] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [lastPublished, setLastPublished] = useState<GameRelease | null>(null);

  const loadReleases = useCallback(async () => {
    void fetchGitHubReleaseStatus()
      .then((status) => {
        if (status) setGithubStatus(status);
      })
      .catch(() => undefined);
    if (!isPersistentStorageConnected()) {
      setReleases([]);
      setLoading(false);
      setLoadError(
        'Connect to persistent storage in the panel above to load and publish releases.',
      );
      return;
    }
    setLoading(true);
    setLoadError(null);
    const result = await fetchStudioReleases();
    if (result.ok) {
      setReleases(result.releases);
    } else {
      setLoadError(result.error || 'Could not load releases.');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadReleases();
  }, [loadReleases]);

  const chooseReleaseZip = (file: File) => {
    setUploadError(null);
    setFormMessage(null);
    setLastPublished(null);
    setUploadProgress(null);
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setUploadError('Choose a game ZIP file (.zip).');
      return;
    }
    if (file.size === 0) {
      setUploadError('The selected ZIP is empty (0 bytes).');
      return;
    }
    if (file.size >= GITHUB_MAX_ASSET_BYTES) {
      setUploadError('GitHub Releases requires each file to be under 2 GiB. Choose a smaller ZIP.');
      return;
    }
    if (!isPersistentStorageConnected()) {
      setUploadError(
        'Connect to persistent storage in the panel above to upload the ZIP to GitHub Releases.',
      );
      return;
    }
    setSelectedZip({file, fileName: file.name, sizeBytes: file.size});
  };

  const handlePublish = async (e: FormEvent) => {
    e.preventDefault();
    setFormMessage(null);
    setUploadError(null);
    if (!title.trim()) {
      setFormMessage('Enter the release title.');
      return;
    }
    if (!version.trim()) {
      setFormMessage('Enter the version (for example 1.0.0).');
      return;
    }
    if (!releaseDate) {
      setFormMessage('Choose the release date.');
      return;
    }
    if (!selectedZip) {
      setFormMessage('Choose a game ZIP first.');
      return;
    }
    if (!isPersistentStorageConnected()) {
      setFormMessage('Connect to persistent storage to publish releases for all visitors.');
      return;
    }
    const releaseTitle = title.trim();
    const releaseVersion = version.trim().replace(/^v/i, '');
    const releaseDescription = description.trim();
    const normalizedDate = normalizeReleaseDate(releaseDate) || releaseDate;
    setPublishing(true);
    setUploadProgress({percent: 2, label: `Preparing ${selectedZip.fileName}...`});
    try {
      const upload = await uploadZipToGitHubRelease({
        file: selectedZip.file,
        title: releaseTitle,
        version: releaseVersion,
        description: releaseDescription,
        gameId: gameId || undefined,
        onProgress: (progress) => setUploadProgress(progress),
      });
      if (!upload.ok) {
        setUploadProgress(null);
        setUploadError(upload.error || 'Could not upload the ZIP to GitHub Releases.');
        return;
      }
      const uploaded: GitHubUploadedRelease = upload.release;
      const release: GameRelease = {
        id: makeReleaseId(),
        ...(gameId ? {gameId} : {}),
        title: releaseTitle,
        version: releaseVersion,
        description: releaseDescription,
        releaseDate: normalizedDate,
        fileName: uploaded.fileName,
        sizeBytes: uploaded.sizeBytes,
        downloadUrl: uploaded.downloadUrl,
        storageKey: uploaded.storageKey,
        storageProvider: 'github',
        githubReleaseId: uploaded.githubReleaseId,
        githubAssetId: uploaded.githubAssetId,
        githubTag: uploaded.githubTag,
        githubHtmlUrl: uploaded.htmlUrl,
        contentType: 'application/zip',
        status: 'published',
        createdAt: new Date().toISOString(),
        publishedAt: new Date().toISOString(),
      };
      const saved = await saveStudioRelease(release);
      if (!saved.ok) {
        setUploadProgress(null);
        setUploadError(
          `The ZIP reached GitHub Releases, but the release record could not be saved: ${
            saved.error || 'unknown error'
          }`,
        );
        return;
      }
      setReleases(saved.releases || [release, ...releases]);
      setLastPublished(release);
      setUploadProgress(null);
      setFormMessage(`Published ${release.title} v${release.version}. Its download is now live on GitHub Releases.`);
      onStatusMessage(`Published release ${release.title} v${release.version} on GitHub Releases.`);
      setTitle('');
      setVersion('');
      setDescription('');
      setReleaseDate(todayIsoDate());
      setGameId('');
      setSelectedZip(null);
      await onRefreshCatalog();
    } catch (err) {
      setUploadProgress(null);
      setUploadError(
        err instanceof Error ? err.message : 'Could not publish the release.',
      );
    } finally {
      setPublishing(false);
    }
  };

  const handlePublishExisting = async (release: GameRelease) => {
    if (!isPersistentStorageConnected()) {
      setLoadError('Connect to persistent storage to publish releases.');
      return;
    }
    setBusyReleaseId(release.id);
    setLoadError(null);
    try {
      const result = await publishStudioRelease(release);
      if (!result.ok || !result.release) {
        setLoadError(result.error || 'Could not publish the release.');
        return;
      }
      setReleases((prev) => {
        const next = prev.map((item) => (item.id === release.id ? result.release as GameRelease : item));
        return next.sort((a, b) =>
          (b.releaseDate || '').localeCompare(a.releaseDate || '') ||
          (b.publishedAt || b.createdAt).localeCompare(a.publishedAt || a.createdAt),
        );
      });
      setLastPublished(result.release);
      onStatusMessage(`Published release ${result.release.title} v${result.release.version}.`);
      await onRefreshCatalog();
    } finally {
      setBusyReleaseId(null);
    }
  };

  const handleDeleteRelease = async (release: GameRelease) => {
    const hasFile = releaseHasStoredFile(release);
    const confirmed = window.confirm(
      `Delete release "${release.title}" v${release.version}${
        hasFile ? ' and its ZIP file' : ''
      }? This cannot be undone.`,
    );
    if (!confirmed) return;
    if (!isPersistentStorageConnected()) {
      setListError('Connect to persistent storage in the panel above to delete releases.');
      return;
    }
    setDeletingReleaseId(release.id);
    setListError(null);
    setListMessage(null);
    try {
      const result = await deleteStudioRelease(release.id);
      if (!result.ok) {
        setListError(result.error || 'Could not delete the release.');
        return;
      }
      setReleases(
        result.releases || releases.filter((item) => item.id !== release.id),
      );
      setLastPublished((prev) => (prev?.id === release.id ? null : prev));
      if (result.fileDeleteError) {
        const warning = `Deleted ${release.title} v${release.version} from the storefront, but its GitHub Release file could not be removed: ${result.fileDeleteError}`;
        setListError(warning);
        onStatusMessage(warning);
      } else {
        const message = result.fileKeptByReference
          ? `Deleted ${release.title} v${release.version}. The ZIP file was kept because another release or game still uses it.`
          : hasFile && result.fileDeleted === false
            ? `Deleted ${release.title} v${release.version}. Its ZIP file could not be removed.`
            : `Deleted ${release.title} v${release.version}${
                hasFile ? ' and its ZIP file' : ''
              }.`;
        setListMessage(message);
        onStatusMessage(message);
      }
      await onRefreshCatalog();
    } catch (err) {
      setListError(
        err instanceof Error ? err.message : 'Could not delete the release.',
      );
    } finally {
      setDeletingReleaseId(null);
    }
  };

  const applyGame = (id: string) => {
    setGameId(id);
    const game = games.find((item) => item.id === id);
    if (!game) return;
    setTitle(game.title);
    if (!version.trim()) setVersion(game.versionPlaceholder || '1.0.0');
    if (!description.trim()) setDescription(game.description || '');
    const gameDate = normalizeReleaseDate(game.releasePlaceholder);
    if (gameDate) setReleaseDate(gameDate);
  };

  const publishedReleases = releases.filter((item) => item.status === 'published');
  const draftReleases = releases.filter((item) => item.status === 'draft');

  return (
    <div className="space-y-6">
      <section className="obsidian-surface rounded-3xl border border-amber-400/25 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5">
              <Rocket className="w-3.5 h-3.5" />
              <span>Release Publisher</span>
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold text-white">
              Publish a Game Release
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-zinc-400">
              Upload a game ZIP with its title, version, description, and release date. On publish,
              the ZIP uploads to GitHub Releases. Each published release gets its own public
              download link, and older releases stay online.
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReleases()}
            className="min-h-[40px] px-3.5 rounded-full border border-white/15 bg-white/[0.04] hover:bg-white/[0.08] text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {!isPersistentStorageConnected() && (
          <p
            role="alert"
            className="rounded-2xl border border-amber-400/35 bg-amber-400/[0.07] p-4 text-sm text-amber-100 leading-relaxed"
          >
            Persistent storage is not connected. Connect it in the Persistent storage panel
            above. Then come back here to upload and publish releases.
          </p>
        )}

        {githubStatus && !githubStatus.configured && (
          <p
            role="alert"
            className="rounded-2xl border border-amber-400/35 bg-amber-400/[0.07] p-4 text-sm text-amber-100 leading-relaxed"
          >
            GitHub Releases uploads are not ready.{' '}
            {githubStatus.error ||
              `Add a server secret named GITHUB_TOKEN with Contents: Read and write access to ${githubStatus.repo || 'the repository'}.`}
          </p>
        )}

        <form onSubmit={handlePublish} className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="release-game" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Game listing (optional)
              </label>
              <select
                id="release-game"
                value={gameId}
                onChange={(e) => applyGame(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
              >
                <option value="">No linked listing</option>
                {games.map((game) => (
                  <option key={game.id} value={game.id}>
                    {game.title} ({game.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="release-title" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Release title *
              </label>
              <input
                id="release-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Game title"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label htmlFor="release-version" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Version *
              </label>
              <input
                id="release-version"
                type="text"
                required
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="1.0.0"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm font-mono text-white focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label htmlFor="release-date" className="block text-xs font-medium text-zinc-300 mb-1.5">
                Release date *
              </label>
              <input
                id="release-date"
                type="date"
                required
                value={releaseDate}
                onChange={(e) => setReleaseDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <div>
            <label htmlFor="release-description" className="block text-xs font-medium text-zinc-300 mb-1.5">
              Release description
            </label>
            <textarea
              id="release-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is new or included in this release?"
              className="w-full rounded-xl border border-white/10 bg-[#07080A] p-3.5 text-sm text-white focus:outline-none focus:border-amber-400"
            />
          </div>

          <div className="rounded-2xl border border-white/[0.09] bg-[#080A0F] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <FileArchive className="w-5 h-5 text-amber-300" />
                <div>
                  <p className="text-sm font-semibold text-white">Game ZIP file *</p>
                  <p className="text-xs text-zinc-400">
                    Pick the .zip from this device. On Publish, it uploads to GitHub Releases.
                  </p>
                </div>
              </div>
              <label
                className={`gold-pill-button min-h-[46px] px-5 rounded-full text-sm font-extrabold text-[#07080A] inline-flex items-center gap-2 cursor-pointer ${
                  publishing ? 'opacity-60 pointer-events-none' : ''
                }`}
              >
                <UploadCloud className="w-4 h-4" />
                <span>{publishing ? 'Uploading...' : selectedZip ? 'Choose Another ZIP' : 'Choose Game ZIP'}</span>
                <input
                  type="file"
                  accept=".zip,application/zip,application/x-zip-compressed"
                  className="hidden"
                  disabled={publishing}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) chooseReleaseZip(file);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {uploadProgress && (
              <div role="status" className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-amber-200">{uploadProgress.label}</span>
                  <span className="font-mono text-amber-300 tabular-nums">
                    {uploadProgress.percent}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-500 via-amber-300 to-emerald-400 transition-all duration-200"
                    style={{width: `${uploadProgress.percent}%`}}
                  />
                </div>
              </div>
            )}

            {selectedZip && (
              <p className="flex items-center gap-2 text-xs text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  Selected {selectedZip.fileName} ({formatReleaseBytes(selectedZip.sizeBytes) || 'ready'}).
                  Press Publish to upload it to GitHub Releases.
                </span>
              </p>
            )}

            {uploadError && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{uploadError}</span>
              </p>
            )}
          </div>

          {formMessage && (
            <p
              role="status"
              className="flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-400/[0.07] p-3 text-xs text-amber-100"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{formMessage}</span>
            </p>
          )}

          {lastPublished && (
            <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.07] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-emerald-200">
                Published: {lastPublished.title} v{lastPublished.version}. Public GitHub Releases download link is live.
              </p>
              <a
                href={releaseDownloadHref(lastPublished)}
                download={lastPublished.fileName || 'release.zip'}
                className="inline-flex min-h-[38px] items-center justify-center rounded-full border border-emerald-400/40 bg-emerald-500/15 px-4 text-xs font-semibold text-emerald-100"
              >
                Open public download
              </a>
            </div>
          )}

          <button
            type="submit"
            disabled={publishing || !selectedZip}
            className="gold-pill-button w-full sm:w-auto min-h-[52px] px-7 rounded-full text-base font-extrabold text-[#07080A] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Rocket className="w-4 h-4" />
            <span>{publishing ? 'Uploading & Publishing...' : 'Upload ZIP & Publish Release'}</span>
          </button>
        </form>
      </section>

      <section className="obsidian-surface rounded-3xl border border-white/[0.09] p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="font-display text-xl font-bold text-white">Published Releases</h2>
          <p className="mt-1 text-xs sm:text-sm text-zinc-400">
            These releases are visible on the public storefront with download links. Game ZIPs
            are hosted on GitHub Releases. Use Delete to remove a release and its ZIP file. Other
            releases stay online.
          </p>
        </div>

        {listError && (
          <p
            role="alert"
            className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-xs text-rose-200"
          >
            {listError}
          </p>
        )}

        {listMessage && (
          <p
            role="status"
            className="rounded-xl border border-emerald-500/35 bg-emerald-500/[0.07] p-3 text-xs text-emerald-200"
          >
            {listMessage}
          </p>
        )}

        {loading ? (
          <p className="text-xs text-zinc-400">Loading releases...</p>
        ) : loadError ? (
          <p
            role="alert"
            className="rounded-xl border border-amber-400/35 bg-amber-400/[0.07] p-3 text-xs text-amber-100"
          >
            {loadError}
          </p>
        ) : (
          <>
            <ReleasesList
              releases={publishedReleases}
              emptyMessage="No published releases yet."
              onDeleteRelease={(release) => void handleDeleteRelease(release)}
              deletingReleaseId={deletingReleaseId}
            />
            {draftReleases.length > 0 && (
              <div className="space-y-3 pt-3 border-t border-white/[0.07]">
                <h3 className="text-sm font-semibold text-white">Draft releases</h3>
                {draftReleases.map((release) => (
                  <div
                    key={release.id}
                    className="rounded-2xl border border-amber-400/25 bg-[#0c0d11] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-white">
                        {release.title}{' '}
                        <span className="font-mono text-xs text-amber-300">v{release.version}</span>
                      </p>
                      <p className="text-xs text-zinc-400">
                        {release.fileName} · {release.releaseDate || 'No date'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          busyReleaseId === release.id || deletingReleaseId === release.id
                        }
                        onClick={() => void handlePublishExisting(release)}
                        className="gold-pill-button min-h-[40px] px-4 rounded-full text-xs font-extrabold text-[#07080A] cursor-pointer disabled:opacity-60"
                      >
                        {busyReleaseId === release.id ? 'Publishing...' : 'Publish Release'}
                      </button>
                      <button
                        type="button"
                        disabled={
                          busyReleaseId === release.id || deletingReleaseId === release.id
                        }
                        onClick={() => void handleDeleteRelease(release)}
                        aria-label={`Delete release ${release.title} v${release.version}`}
                        className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-4 text-xs font-bold text-rose-200 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>
                          {deletingReleaseId === release.id ? 'Deleting...' : 'Delete'}
                        </span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
