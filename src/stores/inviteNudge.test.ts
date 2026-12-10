import { NUDGE_SNOOZE_MS } from '@/features/invite/nudge';

import { useInviteNudgeStore } from './inviteNudge';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));

it('snoozes per account', () => {
  useInviteNudgeStore.getState().snooze('a', 100);
  expect(useInviteNudgeStore.getState().snoozedUntil).toEqual({ a: 100 + NUDGE_SNOOZE_MS });
  useInviteNudgeStore.getState().snooze('b', 5);
  expect(useInviteNudgeStore.getState().snoozedUntil.b).toBe(5 + NUDGE_SNOOZE_MS);
  expect(useInviteNudgeStore.getState().snoozedUntil.a).toBe(100 + NUDGE_SNOOZE_MS);
});
