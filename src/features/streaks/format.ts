import type { CookingStreak } from './api';

/** A streak is shown from two weeks; one week isn't a streak yet. */
export const STREAK_MIN_WEEKS = 2;

/** "3-week cooking streak", or null when there's nothing to show. */
export function streakLabel(streak: CookingStreak | null | undefined): string | null {
  if (!streak || streak.weeks < STREAK_MIN_WEEKS) return null;
  return `${streak.weeks}-week cooking streak`;
}

/**
 * One short, warm line added to the save confirmation, only when this post
 * is what made the current week count (none before, some after) and the
 * streak is at least two weeks. Never mentions losing a streak.
 */
export function streakCelebration(
  before: CookingStreak | null | undefined,
  after: CookingStreak | null | undefined,
): string | null {
  if (!before || !after) return null;
  if (before.thisWeekPosts !== 0 || after.thisWeekPosts === 0 || after.weeks < STREAK_MIN_WEEKS) return null;
  if (after.weeks === 2) return 'Two weeks in a row.';
  if (after.weeks === 3) return 'Three weeks of making something.';
  return `${after.weeks} weeks in a row. Your kitchen’s been busy.`;
}
