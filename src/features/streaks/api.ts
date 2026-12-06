import { supabase } from '@/lib/supabase/client';

/** The signed-in person's weekly cooking streak (only ever their own). */
export interface CookingStreak {
  /** Consecutive weeks with at least one shared creation, ending this week or last. */
  weeks: number;
  /** Creations counted for the current week so far. */
  thisWeekPosts: number;
}

interface StreakRow {
  weeks: number;
  this_week_posts: number;
}

/** The phone's IANA time zone ("America/New_York"); the server falls back to UTC. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

const isMissingFunction = (error: unknown): boolean => {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'PGRST202' || code === '42883';
};

export function mapStreak(row: StreakRow): CookingStreak {
  return {
    weeks: Math.max(0, Number(row.weeks) || 0),
    thisWeekPosts: Math.max(0, Number(row.this_week_posts) || 0),
  };
}

/**
 * Null when streaks are switched off or the server doesn't have them yet.
 * Other errors throw, so the query retries them.
 */
export async function fetchMyStreak(timeZone = deviceTimeZone()): Promise<CookingStreak | null> {
  const { data, error } = await supabase.rpc('my_cooking_streak', { p_tz: timeZone });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  const rows = (data ?? []) as StreakRow[];
  return rows[0] ? mapStreak(rows[0]) : null;
}
