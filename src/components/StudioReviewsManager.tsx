import {useMemo, useState} from 'react';
import {
  CheckCircle2,
  Crown,
  MessageSquare,
  Send,
  Star,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import type {StudioGameRecord} from '../../shared/types.ts';
import {
  computeRatingSummary,
  deleteGameReview,
  setDeveloperReply,
  useReviewsStore,
} from '../lib/reviews.ts';
import {ResilientImage} from './ResilientImage.tsx';

interface StudioReviewsManagerProps {
  games: StudioGameRecord[];
  onStatusMessage: (msg: string) => void;
}

type ReplyFilter = 'all' | 'unreplied' | 'replied';

export function StudioReviewsManager({
  games,
  onStatusMessage,
}: StudioReviewsManagerProps) {
  const {reviews} = useReviewsStore();
  const [gameFilter, setGameFilter] = useState<string>('all');
  const [replyFilter, setReplyFilter] = useState<ReplyFilter>('all');
  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const gamesById = useMemo(
    () => new Map(games.map((g) => [g.id, g])),
    [games],
  );

  const overallSummary = useMemo(() => computeRatingSummary(reviews), [reviews]);
  const unrepliedCount = useMemo(
    () => reviews.filter((r) => !r.developerReply?.body).length,
    [reviews],
  );

  const filteredReviews = useMemo(() => {
    return [...reviews]
      .filter((r) => {
        if (gameFilter !== 'all' && r.gameId !== gameFilter) return false;
        if (replyFilter === 'unreplied' && r.developerReply?.body) return false;
        if (replyFilter === 'replied' && !r.developerReply?.body) return false;
        return true;
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [reviews, gameFilter, replyFilter]);

  const handleSaveReply = (reviewId: string, existingBody?: string) => {
    const body = (draftReplies[reviewId] ?? existingBody ?? '').trim();
    if (!body) {
      onStatusMessage('Enter a developer reply before posting.');
      return;
    }
    setDeveloperReply(reviewId, {
      body,
      authorLabel: 'Adventure Forge Studio',
    });
    setEditingId(null);
    onStatusMessage('Official developer reply published on the game listing page.');
  };

  const handleRemoveReply = (reviewId: string) => {
    setDeveloperReply(reviewId, {body: ''});
    setDraftReplies((prev) => {
      const copy = {...prev};
      delete copy[reviewId];
      return copy;
    });
    setEditingId(null);
    onStatusMessage('Developer reply removed.');
  };

  const handleDeleteReview = (reviewId: string) => {
    deleteGameReview(reviewId);
    setConfirmDeleteId(null);
    onStatusMessage('Removed review from local browser storage.');
  };

  return (
    <div className="space-y-6">
      {/* Header & KPI Row */}
      <section className="obsidian-surface rounded-3xl border border-amber-400/25 p-6 sm:p-7 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Owner Studio · Reviews &amp; Developer Replies</span>
            </p>
            <h2 className="mt-1 font-display text-2xl font-bold text-white">
              Customer Reviews &amp; Official Responses
            </h2>
            <p className="mt-1 text-xs sm:text-sm text-zinc-400 max-w-2xl">
              Respond directly to player reviews. Replies posted here appear publicly beneath the corresponding review on the game&apos;s storefront detail page.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-white/[0.08] bg-[#080A0F] p-4">
            <p className="text-xs text-zinc-400">Total Reviews Received</p>
            <p className="mt-2 font-display text-3xl font-extrabold text-white tabular-nums">
              {overallSummary.count}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#080A0F] p-4">
            <p className="text-xs text-zinc-400">Average Star Rating</p>
            <p className="mt-2 font-display text-3xl font-extrabold text-amber-300 tabular-nums flex items-center gap-2">
              <span>{overallSummary.count > 0 ? overallSummary.average.toFixed(1) : '—'}</span>
              <Star className="w-5 h-5 fill-amber-300 text-amber-300" />
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-[#080A0F] p-4">
            <p className="text-xs text-zinc-400">Awaiting Developer Reply</p>
            <p className="mt-2 font-display text-3xl font-extrabold text-white tabular-nums">
              {unrepliedCount}
            </p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-white/[0.07]">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border border-white/[0.08] bg-[#080A0F] w-fit">
            {(
              [
                {key: 'all', label: `All (${reviews.length})`},
                {key: 'unreplied', label: `Needs Reply (${unrepliedCount})`},
                {key: 'replied', label: `Replied (${reviews.length - unrepliedCount})`},
              ] as Array<{key: ReplyFilter; label: string}>
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setReplyFilter(item.key)}
                className={`min-h-[36px] px-3.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  replyFilter === item.key
                    ? 'gold-pill-button text-[#07080A]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Filter reviews by game"
            value={gameFilter}
            onChange={(e) => setGameFilter(e.target.value)}
            className="min-h-[40px] rounded-xl border border-white/15 bg-[#080A0F] px-3.5 text-xs font-medium text-white focus:outline-none focus:border-amber-400"
          >
            <option value="all">All Games ({games.length})</option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title}
              </option>
            ))}
          </select>
        </div>
      </section>

      {/* Reviews List */}
      {filteredReviews.length === 0 ? (
        <div className="obsidian-surface rounded-3xl border border-white/[0.08] p-10 text-center">
          <p className="font-display text-lg font-semibold text-white">
            {reviews.length === 0
              ? 'No customer reviews received yet'
              : 'No reviews match your current filter'}
          </p>
          <p className="mt-2 text-sm text-zinc-400 max-w-md mx-auto">
            {reviews.length === 0
              ? 'When customers rate and review a game on its storefront page, every review appears here ready for your official studio reply.'
              : 'Select "All" or another game from the filter bar above.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredReviews.map((review) => {
            const game = gamesById.get(review.gameId);
            const hasReply = Boolean(review.developerReply?.body);
            const isReplying = editingId === review.id || !hasReply;
            const draftValue =
              draftReplies[review.id] ?? review.developerReply?.body ?? '';

            return (
              <article
                key={review.id}
                className="obsidian-surface rounded-3xl border border-white/[0.09] p-5 sm:p-6 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-14 h-10 rounded-xl overflow-hidden border border-white/10 bg-[#141822] shrink-0">
                      <ResilientImage
                        src={game?.coverImage || ''}
                        alt={game?.title || review.gameId}
                        fallbackTitle={game?.title || review.gameId}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="font-display text-base font-bold text-white truncate">
                        {game?.title || review.gameId}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                        <span className="flex items-center gap-0.5">
                          {[1, 2, 3, 4, 5].map((star) => (
                            <Star
                              key={star}
                              className={`w-3.5 h-3.5 ${
                                star <= review.rating
                                  ? 'fill-amber-300 text-amber-300'
                                  : 'text-zinc-700'
                              }`}
                            />
                          ))}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-zinc-200 font-medium">{review.authorName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[11px] tabular-nums">
                          {new Date(review.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-flex items-center gap-1 text-xs font-mono text-zinc-400 px-2.5 py-1 rounded-lg border border-white/10 bg-[#080A0F]">
                      <ThumbsUp className="w-3.5 h-3.5 text-amber-300" />
                      <span>{review.helpfulCount}</span>
                    </span>

                    {confirmDeleteId === review.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDeleteReview(review.id)}
                          className="min-h-[36px] px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-bold text-white cursor-pointer"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[36px] px-2.5 rounded-lg border border-white/15 text-xs text-zinc-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(review.id)}
                        aria-label="Delete review"
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-white/10 text-zinc-400 hover:text-rose-300 hover:border-rose-400/40 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Review Content */}
                <div className="space-y-1.5">
                  {review.title && (
                    <h3 className="font-display text-sm sm:text-base font-bold text-white">
                      {review.title}
                    </h3>
                  )}
                  <p className="text-sm text-zinc-300 leading-relaxed whitespace-pre-line">
                    {review.body}
                  </p>
                </div>

                {/* Existing Developer Reply OR Reply Composer */}
                {hasReply && editingId !== review.id && review.developerReply ? (
                  <div className="rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300">
                        <Crown className="w-3.5 h-3.5" />
                        <span>{review.developerReply.authorLabel} · Replied</span>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setDraftReplies((prev) => ({
                              ...prev,
                              [review.id]: review.developerReply?.body || '',
                            }));
                            setEditingId(review.id);
                          }}
                          className="text-xs font-medium text-amber-200 hover:underline cursor-pointer"
                        >
                          Edit Reply
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveReply(review.id)}
                          className="text-xs font-medium text-rose-300 hover:underline cursor-pointer"
                        >
                          Delete Reply
                        </button>
                      </div>
                    </div>
                    <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-line">
                      {review.developerReply.body}
                    </p>
                  </div>
                ) : isReplying ? (
                  <div className="rounded-2xl border border-white/[0.08] bg-[#080A0F] p-4 space-y-3">
                    <label
                      htmlFor={`reply-input-${review.id}`}
                      className="text-xs font-semibold text-amber-300 flex items-center gap-1.5"
                    >
                      <Crown className="w-3.5 h-3.5" />
                      <span>Reply as Adventure Forge Studio</span>
                    </label>
                    <textarea
                      id={`reply-input-${review.id}`}
                      rows={2}
                      value={draftValue}
                      onChange={(e) =>
                        setDraftReplies((prev) => ({
                          ...prev,
                          [review.id]: e.target.value,
                        }))
                      }
                      placeholder="Write an official response to appear beneath this review..."
                      className="w-full rounded-xl border border-white/10 bg-[#050608] p-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                    />
                    <div className="flex flex-wrap justify-end gap-2">
                      {editingId === review.id && (
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="min-h-[38px] px-4 rounded-full border border-white/15 text-xs font-medium text-zinc-300 cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSaveReply(review.id, review.developerReply?.body)}
                        className="gold-pill-button min-h-[38px] px-4 rounded-full text-xs font-extrabold text-[#07080A] inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>{hasReply ? 'Update Reply' : 'Post Developer Reply'}</span>
                      </button>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
