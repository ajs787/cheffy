import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { useUserId } from '@/features/auth/store';
import { queryKeys } from '@/lib/query/keys';

import { deviceTimeZone, fetchMyStreak, type CookingStreak } from './api';
import { streakCelebration } from './format';

const streakKey = (me: string) => [...queryKeys.myStreak(me), deviceTimeZone()] as const;

/** The viewer's own streak. Only fetched where it's used (their own profile, compose). */
export function useMyStreak(enabled = true) {
  const me = useUserId();
  return useQuery({
    queryKey: streakKey(me ?? ''),
    queryFn: () => fetchMyStreak(),
    enabled: enabled && !!me,
    staleTime: 5 * 60_000,
  });
}

/** The longest a save waits for the streak before confirming without it. */
const CELEBRATION_WAIT_MS = 800;

/**
 * For the publish flow: `before()` reads the streak as it was (call it before
 * saving), `lineAfter(before)` returns one short line to add to the save
 * confirmation when this post is what made the current week count, or null.
 * Best effort: offline, slow or failing, it's simply null.
 */
export function useStreakCelebration() {
  const qc = useQueryClient();
  const me = useUserId();
  // Loads the "before" value while the person is writing.
  useMyStreak();

  const before = useCallback(
    (): CookingStreak | null | undefined => (me ? qc.getQueryData(streakKey(me)) : undefined),
    [qc, me],
  );

  const lineAfter = useCallback(
    async (prior: CookingStreak | null | undefined): Promise<string | null> => {
      if (!me || !prior) return null;
      try {
        const after = await Promise.race([
          qc.fetchQuery({ queryKey: streakKey(me), queryFn: () => fetchMyStreak(), staleTime: 0, retry: false }),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), CELEBRATION_WAIT_MS)),
        ]);
        return streakCelebration(prior, after);
      } catch {
        return null;
      }
    },
    [qc, me],
  );

  return { before, lineAfter };
}
