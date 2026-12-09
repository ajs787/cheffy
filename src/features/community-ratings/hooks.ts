import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useUserId } from '@/features/auth/store';
import { toUserMessage } from '@/lib/errors';
import { queryKeys } from '@/lib/query/keys';
import { toast } from '@/stores/toast';

import { fetchCommunityRating, rateLook, removeLookRating } from './api';
import { type CommunityRatingSummary } from './mappers';

/** One request per post screen; never fetched for feed cards. */
export function useCommunityRating(postId: string, enabled = true) {
  const me = useUserId();
  return useQuery({
    queryKey: queryKeys.communityRating(postId),
    queryFn: () => fetchCommunityRating(postId),
    enabled: enabled && !!me,
    staleTime: 30_000,
  });
}

/** For pull-to-refresh on the post screen. */
export function useRefreshCommunityRating(postId: string) {
  const qc = useQueryClient();
  return useCallback(() => qc.invalidateQueries({ queryKey: queryKeys.communityRating(postId) }), [qc, postId]);
}

/** What the summary looks like right after the viewer's change (until the server answers). */
export function applyMyRating(
  summary: CommunityRatingSummary,
  rating: number | null,
): CommunityRatingSummary {
  const had = summary.myRating !== null;
  const count = summary.count + (rating !== null && !had ? 1 : 0) - (rating === null && had ? 1 : 0);
  return {
    ...summary,
    count,
    myRating: rating,
    average: optimisticAverage(summary, rating, count),
  };
}

/**
 * The average after the viewer's change, worked back from the server's
 * (rounded) average, until the refetch brings the exact one.
 */
function optimisticAverage(
  summary: CommunityRatingSummary,
  rating: number | null,
  count: number,
): number | null {
  if (count === 0) return null;
  if (summary.average === null || summary.count === 0) return rating !== null && count === 1 ? rating : null;
  const sum = summary.average * summary.count - (summary.myRating ?? 0) + (rating ?? 0);
  return Math.min(10, Math.max(0, Math.round((sum / count) * 10) / 10));
}

/** Rate (a number) or remove (null) the viewer's look rating. */
export function useSetLookRating(postId: string) {
  const qc = useQueryClient();
  const key = queryKeys.communityRating(postId);
  const mutationKey = ['set-look-rating', postId];
  return useMutation({
    mutationKey,
    mutationFn: (rating: number | null) => (rating === null ? removeLookRating(postId) : rateLook(postId, rating)),
    onMutate: async (rating) => {
      await qc.cancelQueries({ queryKey: key });
      const previous = qc.getQueryData<CommunityRatingSummary | null>(key);
      if (previous) qc.setQueryData(key, applyMyRating(previous, rating));
      return { previous };
    },
    onError: (error, _rating, context) => {
      if (context?.previous !== undefined) qc.setQueryData(key, context.previous);
      toast.error(toUserMessage(error, 'Couldn’t save your rating. Please try again.'));
    },
    // Only the last of overlapping saves refetches, so an older answer can't
    // briefly replace the newer rating.
    onSettled: () =>
      qc.isMutating({ mutationKey }) === 1 ? qc.invalidateQueries({ queryKey: key }) : undefined,
  });
}
