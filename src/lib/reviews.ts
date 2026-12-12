import {useEffect, useState} from 'react';

export type ReviewSortOption =
  | 'most_helpful'
  | 'highest_rated'
  | 'lowest_rated'
  | 'newest';

export interface DeveloperReplyRecord {
  body: string;
  authorLabel: string;
  updatedAt: string;
}

export interface GameReviewRecord {
  id: string;
  gameId: string;
  authorName: string;
  authorEmail?: string;
  rating: number; // 1..5
  title: string;
  body: string;
  helpfulCount: number;
  createdAt: string;
  developerReply?: DeveloperReplyRecord | null;
}

export interface GameRatingSummary {
  average: number;
  count: number;
  distribution: Record<1 | 2 | 3 | 4 | 5, number>;
}

const REVIEWS_STORAGE_KEY = 'af_game_reviews_v1';
const HELPFUL_VOTES_STORAGE_KEY = 'af_helpful_review_votes_v1';
const REVIEWS_UPDATED_EVENT = 'af-reviews-updated';

function emitReviewsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(REVIEWS_UPDATED_EVENT));
  }
}

export function loadAllReviews(): GameReviewRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(REVIEWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is GameReviewRecord =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.gameId === 'string' &&
          typeof item.rating === 'number' &&
          typeof item.body === 'string',
      )
      .map((item) => ({
        ...item,
        rating: Math.min(5, Math.max(1, Math.round(item.rating))),
        helpfulCount:
          typeof item.helpfulCount === 'number' && Number.isFinite(item.helpfulCount)
            ? Math.max(0, item.helpfulCount)
            : 0,
        title: typeof item.title === 'string' ? item.title : '',
        authorName: typeof item.authorName === 'string' && item.authorName.trim()
          ? item.authorName.trim()
          : 'Player',
        createdAt:
          typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
        developerReply:
          item.developerReply &&
          typeof item.developerReply === 'object' &&
          typeof item.developerReply.body === 'string'
            ? item.developerReply
            : null,
      }));
  } catch {
    return [];
  }
}

function saveAllReviews(reviews: GameReviewRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REVIEWS_STORAGE_KEY, JSON.stringify(reviews));
  } catch {
    // Ignore quota errors cleanly
  }
  emitReviewsUpdated();
}

export function loadHelpfulVotes(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(HELPFUL_VOTES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map(String));
  } catch {
    return new Set();
  }
}

function saveHelpfulVotes(votes: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HELPFUL_VOTES_STORAGE_KEY, JSON.stringify(Array.from(votes)));
  } catch {
    // Ignore storage quota errors
  }
  emitReviewsUpdated();
}

export function sortGameReviews(
  reviews: GameReviewRecord[],
  sortBy: ReviewSortOption = 'most_helpful',
): GameReviewRecord[] {
  const copy = [...reviews];
  switch (sortBy) {
    case 'most_helpful':
      return copy.sort((a, b) => {
        if (b.helpfulCount !== a.helpfulCount) return b.helpfulCount - a.helpfulCount;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
    case 'highest_rated':
      return copy.sort((a, b) => {
        if (b.rating !== a.rating) return b.rating - a.rating;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
    case 'lowest_rated':
      return copy.sort((a, b) => {
        if (a.rating !== b.rating) return a.rating - b.rating;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });
    case 'newest':
    default:
      return copy.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }
}

export function computeRatingSummary(reviews: GameReviewRecord[]): GameRatingSummary {
  const distribution: Record<1 | 2 | 3 | 4 | 5, number> = {
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };
  if (reviews.length === 0) {
    return {average: 0, count: 0, distribution};
  }
  let sum = 0;
  for (const rev of reviews) {
    const clamped = Math.min(5, Math.max(1, Math.round(rev.rating))) as 1 | 2 | 3 | 4 | 5;
    distribution[clamped] += 1;
    sum += clamped;
  }
  return {
    average: Number((sum / reviews.length).toFixed(1)),
    count: reviews.length,
    distribution,
  };
}

export function addGameReview(input: {
  gameId: string;
  authorName: string;
  authorEmail?: string;
  rating: number;
  title: string;
  body: string;
}): GameReviewRecord {
  const all = loadAllReviews();
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `rev_${crypto.randomUUID()}`
      : `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const record: GameReviewRecord = {
    id,
    gameId: input.gameId,
    authorName: input.authorName.trim() || 'Adventure Forge Player',
    ...(input.authorEmail?.trim() ? {authorEmail: input.authorEmail.trim()} : {}),
    rating: Math.min(5, Math.max(1, Math.round(input.rating))),
    title: input.title.trim(),
    body: input.body.trim(),
    helpfulCount: 0,
    createdAt: new Date().toISOString(),
    developerReply: null,
  };

  saveAllReviews([record, ...all]);
  return record;
}

export function toggleHelpfulReview(reviewId: string): boolean {
  const all = loadAllReviews();
  const votes = loadHelpfulVotes();
  const alreadyVoted = votes.has(reviewId);
  const nextReviews = all.map((r) => {
    if (r.id !== reviewId) return r;
    const nextCount = alreadyVoted ? Math.max(0, r.helpfulCount - 1) : r.helpfulCount + 1;
    return {...r, helpfulCount: nextCount};
  });

  if (alreadyVoted) {
    votes.delete(reviewId);
  } else {
    votes.add(reviewId);
  }

  saveAllReviews(nextReviews);
  saveHelpfulVotes(votes);
  return !alreadyVoted;
}

export function setDeveloperReply(
  reviewId: string,
  reply: {body: string; authorLabel?: string},
): void {
  const trimmed = reply.body.trim();
  const all = loadAllReviews();
  const next = all.map((r) => {
    if (r.id !== reviewId) return r;
    if (!trimmed) {
      return {...r, developerReply: null};
    }
    return {
      ...r,
      developerReply: {
        body: trimmed,
        authorLabel: reply.authorLabel?.trim() || 'Adventure Forge Studio',
        updatedAt: new Date().toISOString(),
      },
    };
  });
  saveAllReviews(next);
}

export function deleteGameReview(reviewId: string): void {
  const all = loadAllReviews();
  const next = all.filter((r) => r.id !== reviewId);
  saveAllReviews(next);
}

export function useReviewsStore() {
  const [reviews, setReviews] = useState<GameReviewRecord[]>(() => loadAllReviews());
  const [helpfulVotes, setHelpfulVotes] = useState<Set<string>>(() => loadHelpfulVotes());

  useEffect(() => {
    const sync = () => {
      setReviews(loadAllReviews());
      setHelpfulVotes(loadHelpfulVotes());
    };
    window.addEventListener(REVIEWS_UPDATED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(REVIEWS_UPDATED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const getSummaryForGame = (gameId: string): GameRatingSummary => {
    return computeRatingSummary(reviews.filter((r) => r.gameId === gameId));
  };

  return {
    reviews,
    helpfulVotes,
    getSummaryForGame,
  };
}
