import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** The reaction ask never follows the first offer within this long. */
export const REACTION_ASK_GAP_MS = 24 * 60 * 60 * 1000;

interface PushPromptState {
  /** True once the explanation has been shown; it's offered automatically only once. */
  offered: boolean;
  /** When it was first offered (null for offers recorded before this was kept). */
  offeredAt: number | null;
  /** True once the second, reaction-time ask has been used. */
  reactionOffered: boolean;
  /** Showing the explanation sheet right now. */
  visible: boolean;
  /** What just happened, shown above the reasons ("maya liked your Iced Matcha."). */
  context: string | null;
  /** Offer push after a meaningful moment (first post, first follow). No-op after the first time. */
  offerOnce: (now?: number) => void;
  /**
   * The second chance, when someone first reacts to your creation: once ever,
   * and not within REACTION_ASK_GAP_MS of the first offer (it waits, unused).
   */
  offerOnReaction: (context: string, now?: number) => void;
  /** Open from Settings, regardless of `offered`. */
  open: () => void;
  close: () => void;
}

export const usePushPromptStore = create<PushPromptState>()(
  persist(
    (set, get) => ({
      offered: false,
      offeredAt: null,
      reactionOffered: false,
      visible: false,
      context: null,
      offerOnce: (now = Date.now()) => {
        if (!get().offered) set({ offered: true, offeredAt: now, visible: true, context: null });
      },
      offerOnReaction: (context, now = Date.now()) => {
        // Before saved state loads, the defaults would wrongly allow it.
        if (!usePushPromptStore.persist.hasHydrated()) return;
        const { reactionOffered, offeredAt, visible } = get();
        if (reactionOffered || visible) return;
        if (offeredAt !== null && now - offeredAt < REACTION_ASK_GAP_MS) return;
        set({ reactionOffered: true, offered: true, offeredAt: offeredAt ?? now, visible: true, context });
      },
      open: () => set({ offered: true, visible: true, context: null }),
      close: () => set({ visible: false }),
    }),
    {
      name: 'cheffy-push-prompt',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        offered: state.offered,
        offeredAt: state.offeredAt,
        reactionOffered: state.reactionOffered,
      }),
    },
  ),
);
