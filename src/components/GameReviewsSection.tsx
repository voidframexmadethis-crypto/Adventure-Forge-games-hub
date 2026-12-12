import {useMemo, useState} from 'react';
import type {FormEvent} from 'react';
import {
  CheckCircle2,
  Crown,
  MessageSquare,
  Send,
  Star,
  ThumbsUp,
} from 'lucide-react';
import {
  addGameReview,
  computeRatingSummary,
  sortGameReviews,
  toggleHelpfulReview,
  useReviewsStore,
} from '../lib/reviews.ts';
import type {ReviewSortOption} from '../lib/reviews.ts';

interface GameReviewsSectionProps {
  gameId: string;
  gameTitle: string;
  customerEmail?: string | null;
  customerDisplayName?: string | null;
}

export function GameReviewsSection({
  gameId,
  gameTitle,
  customerEmail,
  customerDisplayName,
}: GameReviewsSectionProps) {
  const {reviews, helpfulVotes} = useReviewsStore();
  const [sortBy, setSortBy] = useState<ReviewSortOption>('most_helpful');
  const [composerOpen, setComposerOpen] = useState(false);

  const [rating, setRating] = useState<number>(5);
  const [hoverRating, setHoverRating] = useState<number | null>(null);
  const [authorName, setAuthorName] = useState(
    () => customerDisplayName || customerEmail?.split('@')[0] || '',
  );
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewBody, setReviewBody] = useState('');
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);

  const gameReviews = useMemo(
    () => reviews.filter((r) => r.gameId === gameId),
    [reviews, gameId],
  );
  const summary = useMemo(() => computeRatingSummary(gameReviews), [gameReviews]);
  const sortedReviews = useMemo(
    () => sortGameReviews(gameReviews, sortBy),
    [gameReviews, sortBy],
  );

  const activeStarValue = hoverRating ?? rating;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!reviewBody.trim()) return;
    addGameReview({
      gameId,
      authorName: authorName.trim() || customerDisplayName || customerEmail?.split('@')[0] || 'Player',
      authorEmail: customerEmail || undefined,
      rating,
      title: reviewTitle.trim(),
      body: reviewBody.trim(),
    });
    setReviewTitle('');
    setReviewBody('');
    setRating(5);
    setComposerOpen(false);
    setSubmittedNotice(`Your review for "${gameTitle}" has been posted.`);
    window.setTimeout(() => setSubmittedNotice(null), 4000);
  };

  return (
    <section
      aria-labelledby="ratings-reviews-heading"
      className="obsidian-surface rounded-3xl border border-amber-400/20 p-6 sm:p-8 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Ratings &amp; Reviews</span>
          </p>
          <h2
            id="ratings-reviews-heading"
            className="mt-1 font-display text-2xl font-bold text-white"
          >
            Player Ratings &amp; Feedback
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Saved locally on this browser session (backend remains unchanged). Replies from Owner Studio appear directly beneath each review.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setComposerOpen((prev) => !prev)}
          className="gold-pill-button min-h-[42px] px-5 rounded-full text-xs sm:text-sm font-extrabold text-[#07080A] inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Star className="w-4 h-4 fill-[#07080A]" />
          <span>{composerOpen ? 'Close Review Form' : 'Write a Review'}</span>
        </button>
      </div>

      {submittedNotice && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs sm:text-sm text-emerald-200 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{submittedNotice}</span>
        </div>
      )}

      {/* Rating Breakdown Overview */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-6 rounded-2xl border border-white/[0.07] bg-[#080A0F] p-5 sm:p-6">
        <div className="md:col-span-4 flex flex-col justify-center items-start md:items-center md:text-center border-b md:border-b-0 md:border-r border-white/[0.07] pb-4 md:pb-0 md:pr-6">
          <span className="font-display text-4xl sm:text-5xl font-extrabold text-white tabular-nums">
            {summary.count > 0 ? summary.average.toFixed(1) : '—'}
          </span>
          <div className="mt-2 flex items-center gap-1" aria-label={summary.count > 0 ? `${summary.average} out of 5 stars` : 'Not yet rated'}>
            {[1, 2, 3, 4, 5].map((star) => (
              <Star
                key={star}
                className={`w-4 h-4 ${
                  summary.count > 0 && star <= Math.round(summary.average)
                    ? 'fill-amber-300 text-amber-300'
                    : 'text-zinc-700'
                }`}
              />
            ))}
          </div>
          <p className="mt-1.5 text-xs text-zinc-400 tabular-nums">
            {summary.count === 0
              ? 'No customer ratings yet'
              : `${summary.count} ${summary.count === 1 ? 'Review' : 'Reviews'}`}
          </p>
        </div>

        <div className="md:col-span-8 flex flex-col justify-center gap-2">
          {([5, 4, 3, 2, 1] as const).map((star) => {
            const count = summary.distribution[star];
            const pct = summary.count > 0 ? Math.round((count / summary.count) * 100) : 0;
            return (
              <div key={star} className="flex items-center gap-3 text-xs">
                <span className="w-10 text-zinc-400 font-mono tabular-nums flex items-center gap-1 shrink-0">
                  <span>{star}</span>
                  <Star className="w-3 h-3 fill-amber-300 text-amber-300" />
                </span>
                <div className="flex-1 h-2 rounded-full bg-white/[0.06] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-400 to-amber-300 transition-all duration-300"
                    style={{width: `${pct}%`}}
                  />
                </div>
                <span className="w-10 text-right font-mono text-zinc-400 tabular-nums shrink-0">
                  {count}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Interactive Review Composer */}
      {composerOpen && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-amber-400/35 bg-[#0A0D13] p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-lg font-bold text-white">
                Rate &amp; Review {gameTitle}
              </h3>
              <p className="text-xs text-zinc-400">
                Select a star rating and share feedback for players and the Adventure Forge team.
              </p>
            </div>

            {/* Interactive 5-Star Picker */}
            <div
              className="flex items-center gap-1"
              role="radiogroup"
              aria-label="Star rating"
              onMouseLeave={() => setHoverRating(null)}
            >
              {[1, 2, 3, 4, 5].map((star) => {
                const active = star <= activeStarValue;
                return (
                  <button
                    key={star}
                    type="button"
                    role="radio"
                    aria-checked={rating === star}
                    aria-label={`${star} star${star === 1 ? '' : 's'}`}
                    onMouseEnter={() => setHoverRating(star)}
                    onClick={() => setRating(star)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl hover:bg-amber-400/10 transition-colors cursor-pointer"
                  >
                    <Star
                      className={`w-6 h-6 transition-colors ${
                        active ? 'fill-amber-300 text-amber-300' : 'text-zinc-600'
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="review-author-name"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Display Name
              </label>
              <input
                id="review-author-name"
                type="text"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                placeholder={customerDisplayName || customerEmail || 'Your display name'}
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div>
              <label
                htmlFor="review-headline"
                className="block text-xs font-medium text-zinc-300 mb-1.5"
              >
                Headline (optional)
              </label>
              <input
                id="review-headline"
                type="text"
                value={reviewTitle}
                onChange={(e) => setReviewTitle(e.target.value)}
                placeholder="Summarize your experience"
                className="w-full min-h-[44px] rounded-xl border border-white/10 bg-[#07080A] px-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="review-body"
              className="block text-xs font-medium text-zinc-300 mb-1.5"
            >
              Written Review
            </label>
            <textarea
              id="review-body"
              rows={4}
              required
              value={reviewBody}
              onChange={(e) => setReviewBody(e.target.value)}
              placeholder={`What did you enjoy about ${gameTitle}? How does it perform on your device?`}
              className="w-full rounded-xl border border-white/10 bg-[#07080A] p-3.5 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
            />
          </div>

          <div className="flex flex-wrap justify-end gap-3">
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="min-h-[42px] px-4 rounded-full border border-white/15 text-xs font-semibold text-zinc-300 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="gold-pill-button min-h-[42px] px-6 rounded-full text-xs sm:text-sm font-extrabold text-[#07080A] inline-flex items-center gap-2 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Post Review</span>
            </button>
          </div>
        </form>
      )}

      {/* Sort Bar + Reviews Feed */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="font-display text-base font-bold text-white">
            Reviews ({sortedReviews.length})
          </h3>

          <div className="flex items-center gap-2">
            <label htmlFor="review-sort-select" className="text-xs text-zinc-400">
              Sort by
            </label>
            <select
              id="review-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ReviewSortOption)}
              className="min-h-[38px] rounded-xl border border-white/15 bg-[#080A0F] px-3 text-xs font-medium text-white focus:outline-none focus:border-amber-400"
            >
              <option value="most_helpful">Most Helpful</option>
              <option value="highest_rated">Highest Rated</option>
              <option value="newest">Most Recent</option>
              <option value="lowest_rated">Lowest Rated</option>
            </select>
          </div>
        </div>

        {sortedReviews.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.07] bg-[#080A0F] p-8 text-center">
            <p className="text-sm font-semibold text-zinc-200">No written reviews yet</p>
            <p className="mt-1 text-xs text-zinc-400">
              Be the first player to submit a five-star rating and review for {gameTitle}.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {sortedReviews.map((review) => {
              const hasVotedHelpful = helpfulVotes.has(review.id);
              return (
                <article
                  key={review.id}
                  className="rounded-2xl border border-white/[0.08] bg-[#080A0F] p-5 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <div className="flex items-center gap-0.5" aria-label={`${review.rating} out of 5 stars`}>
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
                      </div>
                      {review.title && (
                        <h4 className="font-display text-sm sm:text-base font-bold text-white">
                          {review.title}
                        </h4>
                      )}
                    </div>

                    <span className="text-[11px] font-mono text-zinc-500 tabular-nums">
                      {new Date(review.createdAt).toLocaleDateString()}
                    </span>
                  </div>

                  <p className="text-sm text-zinc-300 leading-relaxed whitespace-pre-line">
                    {review.body}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <span className="text-xs text-zinc-400">
                      By <span className="font-semibold text-zinc-200">{review.authorName}</span>
                    </span>

                    <button
                      type="button"
                      onClick={() => toggleHelpfulReview(review.id)}
                      aria-pressed={hasVotedHelpful}
                      className={`min-h-[36px] px-3 rounded-full border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        hasVotedHelpful
                          ? 'border-amber-400/50 bg-amber-400/15 text-amber-200'
                          : 'border-white/10 bg-white/[0.03] text-zinc-400 hover:text-white hover:border-white/25'
                      }`}
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span>Helpful</span>
                      {review.helpfulCount > 0 && (
                        <span className="font-mono tabular-nums">({review.helpfulCount})</span>
                      )}
                    </button>
                  </div>

                  {/* Official Developer Reply directly beneath review */}
                  {review.developerReply && (
                    <div className="mt-3 ml-2 sm:ml-4 rounded-xl border-l-2 border-amber-400 bg-amber-400/[0.06] p-4 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-bold text-amber-300">
                          <Crown className="w-3.5 h-3.5 shrink-0" />
                          <span>{review.developerReply.authorLabel} · Developer Response</span>
                        </span>
                        <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                          {new Date(review.developerReply.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <p className="text-xs sm:text-sm text-zinc-200 leading-relaxed whitespace-pre-line">
                        {review.developerReply.body}
                      </p>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
