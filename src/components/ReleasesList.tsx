import {CalendarDays, Download, FileArchive, Package, Trash2} from 'lucide-react';
import type {GameRelease} from '../../shared/types.ts';
import {
  formatReleaseBytes,
  releaseDownloadHref,
} from '../lib/releasesStore.ts';

interface ReleasesListProps {
  releases: GameRelease[];
  showGameTitle?: boolean;
  onSelectGame?: (gameId: string) => void;
  emptyMessage?: string;
  onDeleteRelease?: (release: GameRelease) => void;
  deletingReleaseId?: string | null;
  publicationStatus?: (release: GameRelease) => {
    label: string;
    tone: 'live' | 'local' | 'draft';
  } | null;
}

function formatDate(value: string): string {
  if (!value) return '';
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return new Date(parsed).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function ReleasesList({
  releases,
  showGameTitle = true,
  onSelectGame,
  emptyMessage,
  onDeleteRelease,
  deletingReleaseId,
  publicationStatus,
}: ReleasesListProps) {
  if (releases.length === 0) {
    return emptyMessage ? (
      <p className="rounded-2xl border border-white/[0.08] bg-[#0c0d11] px-4 py-5 text-sm text-zinc-500">
        {emptyMessage}
      </p>
    ) : null;
  }

  return (
    <ul className="space-y-3">
      {releases.map((release) => {
        const size = formatReleaseBytes(release.sizeBytes);
        const publication = publicationStatus?.(release) || null;
        return (
          <li
            key={release.id}
            className="rounded-2xl border border-white/[0.08] bg-[#0c0d11] p-4 sm:p-5"
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  {showGameTitle && (
                    <h3 className="font-display text-base font-bold text-white sm:text-lg">
                      {release.gameId && onSelectGame ? (
                        <button
                          type="button"
                          onClick={() => onSelectGame(release.gameId as string)}
                          className="cursor-pointer text-left transition-colors hover:text-[#ffa47c]"
                        >
                          {release.title}
                        </button>
                      ) : (
                        release.title
                      )}
                    </h3>
                  )}
                  <span className="rounded-full border border-[#ff5f28]/35 bg-[#ff5f28]/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-[#ffa47c]">
                    v{release.version.replace(/^v/i, '')}
                  </span>
                  {publication && (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        publication.tone === 'live'
                          ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
                          : publication.tone === 'draft'
                            ? 'border-white/15 bg-white/[0.04] text-zinc-400'
                            : 'border-amber-400/40 bg-amber-400/10 text-amber-200'
                      }`}
                    >
                      {publication.label}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                  {release.releaseDate && (
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="h-3 w-3" />
                      {formatDate(release.releaseDate)}
                    </span>
                  )}
                  {release.fileName && (
                    <span className="inline-flex items-center gap-1">
                      <FileArchive className="h-3 w-3" />
                      {release.fileName}
                    </span>
                  )}
                  {size && (
                    <span className="inline-flex items-center gap-1">
                      <Package className="h-3 w-3" />
                      {size}
                    </span>
                  )}
                </div>
                {release.description && (
                  <p className="max-w-2xl whitespace-pre-line text-xs leading-relaxed text-zinc-400 sm:text-sm">
                    {release.description}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <a
                  href={releaseDownloadHref(release)}
                  download={release.fileName || 'release.zip'}
                  className="af-primary inline-flex min-h-[42px] items-center justify-center gap-2 rounded-full px-4 text-xs font-bold sm:text-sm"
                >
                  <Download className="h-4 w-4" />
                  <span>Download ZIP</span>
                </a>
                {onDeleteRelease && (
                  <button
                    type="button"
                    disabled={deletingReleaseId === release.id}
                    onClick={() => onDeleteRelease(release)}
                    aria-label={`Delete release ${release.title} v${release.version}`}
                    className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/10 px-4 text-xs font-bold text-rose-200 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>{deletingReleaseId === release.id ? 'Deleting...' : 'Delete'}</span>
                  </button>
                )}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
