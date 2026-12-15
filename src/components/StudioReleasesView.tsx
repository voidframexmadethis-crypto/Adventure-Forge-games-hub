import {useCallback, useEffect, useState} from 'react';
import {Download, ExternalLink, Package, RefreshCw, Tag} from 'lucide-react';

interface ReleaseAsset {
  id: number;
  name: string;
  size: number;
  download_count: number;
  browser_download_url: string;
  content_type: string;
}

interface ReleaseRecord {
  id: number;
  name: string | null;
  tag_name: string;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
  published_at: string | null;
  html_url: string;
  assets: ReleaseAsset[];
}

const RELEASES_URL =
  'https://api.github.com/repos/voidframexmadethis-crypto/Adventure-Forge-games-hub/releases?per_page=50';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function StudioReleasesView() {
  const [releases, setReleases] = useState<ReleaseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastChecked, setLastChecked] = useState<string | null>(null);

  const loadReleases = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(RELEASES_URL, {
        headers: {Accept: 'application/vnd.github+json'},
        cache: 'no-store',
      });
      if (!response.ok) {
        throw new Error(`Release feed returned HTTP ${response.status}.`);
      }
      const data = (await response.json()) as ReleaseRecord[];
      setReleases(Array.isArray(data) ? data.filter((release) => !release.draft) : []);
      setLastChecked(new Date().toLocaleString());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the public release feed.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReleases();
  }, [loadReleases]);

  return (
    <section className="space-y-5">
      <div className="rounded-3xl border border-amber-400/25 bg-[#0E1116] p-5 sm:p-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-amber-400/25 bg-amber-400/10 text-amber-300">
              <Package className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-xl font-bold text-white">Game Releases</h2>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-zinc-400">
                The public release shelf for Adventure Forge. Published releases and their downloadable assets appear here automatically.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadReleases()}
            disabled={loading}
            className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-4 text-sm font-semibold text-zinc-200 hover:bg-white/[0.08] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh releases
          </button>
        </div>
        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
            <p className="text-xs text-zinc-500">Published releases</p>
            <p className="mt-1 text-2xl font-bold text-white">{loading ? '—' : releases.length}</p>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
            <p className="text-xs text-zinc-500">Downloadable assets</p>
            <p className="mt-1 text-2xl font-bold text-white">
              {loading ? '—' : releases.reduce((sum, release) => sum + release.assets.length, 0)}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.07] bg-black/20 p-4">
            <p className="text-xs text-zinc-500">Release source</p>
            <p className="mt-1 text-sm font-semibold text-emerald-300">Public repository feed</p>
          </div>
        </div>
        {lastChecked && <p className="mt-3 text-[11px] text-zinc-500">Last checked {lastChecked}</p>}
      </div>

      {error && (
        <div role="alert" className="rounded-2xl border border-rose-500/25 bg-rose-500/[0.06] p-4 text-sm text-rose-200">
          {error}
        </div>
      )}

      {!loading && !error && releases.length === 0 && (
        <div className="rounded-3xl border border-dashed border-white/15 bg-[#0E1116] px-6 py-12 text-center">
          <Tag className="mx-auto h-8 w-8 text-zinc-500" />
          <h3 className="mt-4 text-lg font-bold text-white">Release shelf is ready</h3>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-zinc-400">
            No published releases are in the repository yet. This screen is already connected to the public release feed; once a release is published, its version and ZIP downloads will show here.
          </p>
          <a
            href="https://github.com/voidframexmadethis-crypto/Adventure-Forge-games-hub/releases"
            target="_blank"
            rel="noreferrer"
            className="mt-5 inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-white/10 px-4 text-sm font-semibold text-zinc-200 hover:bg-white/[0.06]"
          >
            View repository releases <ExternalLink className="h-4 w-4" />
          </a>
        </div>
      )}

      <div className="space-y-3">
        {releases.map((release) => (
          <article key={release.id} className="rounded-2xl border border-white/[0.08] bg-[#0E1116] p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-white">{release.name || release.tag_name}</h3>
                  <span className="rounded-full border border-amber-400/25 bg-amber-400/10 px-2 py-0.5 font-mono text-[11px] text-amber-200">
                    {release.tag_name}
                  </span>
                  {release.prerelease && <span className="text-[11px] text-sky-300">Pre-release</span>}
                </div>
                <p className="mt-1 text-xs text-zinc-500">
                  {release.published_at ? new Date(release.published_at).toLocaleDateString() : 'Publication date unavailable'}
                </p>
              </div>
              <a href={release.html_url} target="_blank" rel="noreferrer" className="inline-flex min-h-[38px] items-center gap-2 text-xs font-semibold text-amber-200 hover:text-amber-100">
                Release details <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
            {release.body && <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-zinc-400">{release.body}</p>}
            <div className="mt-4 space-y-2">
              {release.assets.length === 0 ? (
                <p className="text-xs text-zinc-500">No attached ZIP or other assets. GitHub source archives remain available from the release details page.</p>
              ) : release.assets.map((asset) => (
                <div key={asset.id} className="flex flex-col gap-2 rounded-xl border border-white/[0.07] bg-black/20 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="break-all text-sm font-semibold text-zinc-200">{asset.name}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">{formatBytes(asset.size)} · {asset.download_count.toLocaleString()} downloads</p>
                  </div>
                  <a href={asset.browser_download_url} className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-2 rounded-lg bg-amber-400 px-3 text-xs font-bold text-[#08090c] hover:bg-amber-300">
                    <Download className="h-3.5 w-3.5" /> Download
                  </a>
                </div>
              ))}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
