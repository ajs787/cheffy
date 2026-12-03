import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Share } from 'react-native';

import { useUserId } from '@/features/auth/store';
import { useMyProfile } from '@/features/profile/hooks';
import { useInviteCode } from '@/features/unlocks/hooks';
import { toUserMessage } from '@/lib/errors';
import { inviteMessage } from '@/lib/share';
import { toast } from '@/stores/toast';
import { useWelcomeInviteStore } from '@/stores/welcomeInvite';

import { canText, textInvite } from './deviceContacts';
import {
  fetchInviteOnboardingEnabled,
  fetchInviter,
  isSentShare,
  logGrowthEvent,
  readInvitesSent,
  recordInviteSent,
  type InviteMethod,
} from './invites';

export const invitesKey = ['invites'] as const;

export function useInviteOnboardingEnabled(enabled = true) {
  return useQuery({
    queryKey: [...invitesKey, 'enabled'],
    queryFn: fetchInviteOnboardingEnabled,
    enabled,
    staleTime: 10 * 60_000,
  });
}

/**
 * The friend whose code this person redeemed, if any. Cached as a 0–1 item
 * list under ['users', …], so following them from the row updates it like
 * any other user list.
 */
export const inviterKey = (me: string | null) => ['users', 'inviter', me] as const;

export function useInviter() {
  const me = useUserId();
  const query = useQuery({
    queryKey: inviterKey(me),
    queryFn: async () => {
      const inviter = await fetchInviter();
      return inviter ? [inviter] : [];
    },
    enabled: !!me,
    staleTime: 5 * 60_000,
  });
  return { ...query, data: query.data ? (query.data[0] ?? null) : undefined };
}

/** Confirmed invites sent from this phone, for "1 of 3 invites". */
export function useInvitesSent() {
  const me = useUserId();
  return useQuery({
    queryKey: [...invitesKey, 'sent', me],
    queryFn: () => (me ? readInvitesSent(me) : 0),
    enabled: !!me,
    staleTime: Infinity,
  });
}

/** Counts one confirmed invite and logs it. Call only when iOS reported it sent. */
export function useConfirmInvite() {
  const me = useUserId();
  const qc = useQueryClient();
  return async (method: InviteMethod) => {
    logGrowthEvent('invite_confirmed', method);
    if (!me) return;
    qc.setQueryData([...invitesKey, 'sent', me], await recordInviteSent(me));
  };
}

/** Whether this phone can open a prefilled text. */
export function useCanText() {
  return useQuery({ queryKey: [...invitesKey, 'can-text'], queryFn: canText, staleTime: Infinity });
}

/**
 * Share-sheet and text invites with honest counting: logged when started,
 * counted only when iOS says they were sent. Nobody is messaged automatically.
 */
export function useInviteActions() {
  const { data: profile } = useMyProfile();
  const code = useInviteCode();
  const confirm = useConfirmInvite();
  // Wait for the code so early invites can be credited; send without it only if it failed to load.
  const message = profile && !code.isPending ? inviteMessage(profile, { code: code.data }) : null;
  // iOS can't present two share sheets or composers at once.
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const once = async (run: () => Promise<boolean>): Promise<boolean> => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    try {
      return await run();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };

  const share = (): Promise<boolean> => once(async () => {
    if (!message) return false;
    logGrowthEvent('invite_initiated', 'share');
    try {
      const result = await Share.share({ message });
      if (!isSentShare(result)) return false;
      await confirm('share');
      return true;
    } catch (error) {
      toast.error(toUserMessage(error, 'Couldn’t open sharing.'));
      return false;
    }
  });

  const text = (): Promise<boolean> => once(async () => {
    if (!message) return false;
    logGrowthEvent('invite_initiated', 'sms');
    try {
      if ((await textInvite(message)) !== 'sent') return false;
      await confirm('sms');
      return true;
    } catch (error) {
      toast.error(toUserMessage(error, 'Couldn’t open Messages.'));
      return false;
    }
  });

  return { ready: !!message, busy, message, share, text };
}

/** Logs that an invite screen was shown (once per mount). */
export function useInviteScreenViewed() {
  useEffect(() => {
    logGrowthEvent('invite_screen_viewed');
  }, []);
}

/**
 * Right after the profile is created, opens the welcome invite step once,
 * if the server switch is on. Mounted in the signed-in layout.
 */
export function useWelcomeInvite() {
  const me = useUserId();
  const pendingFor = useWelcomeInviteStore((s) => s.pendingFor);
  // Only for the account that just created its profile (not after a sign-out and back in).
  const pending = !!me && pendingFor === me;
  const enabled = useInviteOnboardingEnabled(pending);
  useEffect(() => {
    if (!pending || enabled.isPending) return;
    useWelcomeInviteStore.setState({ pendingFor: null });
    if (enabled.data) router.push('/welcome-invite');
  }, [pending, enabled.isPending, enabled.data]);
}
