import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { NUDGE_SNOOZE_MS } from '@/features/invite/nudge';

interface InviteNudgeState {
  /** Per account: when "Not now" on the Following feed's invite card runs out (ms). */
  snoozedUntil: Record<string, number>;
  snooze: (userId: string, now?: number) => void;
}

export const useInviteNudgeStore = create<InviteNudgeState>()(
  persist(
    (set) => ({
      snoozedUntil: {},
      snooze: (userId, now = Date.now()) =>
        set((state) => ({ snoozedUntil: { ...state.snoozedUntil, [userId]: now + NUDGE_SNOOZE_MS } })),
    }),
    {
      name: 'cheffy-invite-nudge',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({ snoozedUntil: state.snoozedUntil }),
    },
  ),
);
