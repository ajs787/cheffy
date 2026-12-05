import { create } from 'zustand';

/**
 * Set when someone finishes creating their profile, so the app shows the
 * welcome invite step once, right after. Not persisted: if the app closes
 * first, the step is simply skipped (it's never forced later).
 */
/** The account that just created its profile (null when nothing is pending). */
export const useWelcomeInviteStore = create<{ pendingFor: string | null }>(() => ({ pendingFor: null }));
