import { unwrap } from '@/lib/errors';
import { supabase } from '@/lib/supabase/client';

import { mapCommunityRating, type CommunityRatingRow, type CommunityRatingSummary } from './mappers';

/** The server doesn't have the feature yet (PostgREST: no such function; Postgres: undefined function). */
export function isMissingFunction(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'PGRST202' || code === '42883';
}

/**
 * The post's community rating, or null when it shouldn't show: the feature is
 * switched off, the viewer can't see the post, or the server doesn't have the
 * feature yet. Other errors throw, so the query retries them as usual.
 */
export async function fetchCommunityRating(postId: string): Promise<CommunityRatingSummary | null> {
  const { data, error } = await supabase.rpc('community_rating_summary', { p_post: postId });
  if (error) {
    if (isMissingFunction(error)) return null;
    throw error;
  }
  const rows = (data ?? []) as CommunityRatingRow[];
  return rows[0] ? mapCommunityRating(rows[0]) : null;
}

/** Rates or re-rates the look (one rating per person; the server rounds to 0.1). */
export async function rateLook(postId: string, rating: number): Promise<void> {
  unwrap(await supabase.rpc('rate_post', { p_post: postId, p_rating: rating }));
}

export async function removeLookRating(postId: string): Promise<void> {
  unwrap(await supabase.rpc('unrate_post', { p_post: postId }));
}
