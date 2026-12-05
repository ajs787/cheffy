import AsyncStorage from '@react-native-async-storage/async-storage';

import { unwrap } from '@/lib/errors';
import { supabase } from '@/lib/supabase/client';
import { mapUserListItem, USER_LIST_SELECT, type UserListRow } from '@/features/social/api';
import type { UserListItem } from '@/types/models';

/** The welcome step's light goal: "1 of 3 invites". */
export const INVITE_GOAL = 3;

export type InviteMethod = 'share' | 'sms' | 'contacts';

export type GrowthEvent =
  | 'invite_screen_viewed'
  | 'invite_initiated'
  | 'invite_confirmed'
  | 'referral_link_opened';

export function invitesLabel(sent: number): string {
  return `${Math.min(sent, INVITE_GOAL)} of ${INVITE_GOAL} invites`;
}

/**
 * Share-sheet choices that don't send anything to anyone. iOS reports them
 * as "shared" too, but copying or saving the text isn't an invite.
 */
const NOT_SENT = [
  'CopyToPasteboard',
  'Print',
  'AddToReadingList',
  'SaveToCameraRoll',
  'AssignToContact',
  'MarkupAsPDF',
  'SaveToFiles',
  'OpenInIBooks',
  'mobilenotes',
  'reminders',
];

/**
 * True only when the person finished sending through the share sheet
 * (Messages, WhatsApp, Mail…). Opening the sheet, cancelling or copying
 * doesn't count, so the invite count stays honest.
 */
export function isSentShare(result: { action: string; activityType?: string | null }): boolean {
  if (result.action !== 'sharedAction') return false;
  const type = result.activityType ?? '';
  return !NOT_SENT.some((name) => type.includes(name));
}

/**
 * Records an event only the phone can observe. Fire and forget: tracking
 * never gets in the way of inviting. Until the migration is live the call
 * fails quietly.
 */
export function logGrowthEvent(event: GrowthEvent, method: InviteMethod | null = null): void {
  void Promise.resolve(supabase.rpc('log_growth_event', { p_event: event, p_method: method })).then(
    () => undefined,
    () => undefined,
  );
}

/** The server switch for the welcome invite step. Off on any error (e.g. before the migration is live). */
export async function fetchInviteOnboardingEnabled(): Promise<boolean> {
  const { data, error } = await supabase.rpc('invite_onboarding_enabled');
  return !error && data === true;
}

/** Who invited this person (if they redeemed a code and both can still see each other). */
export async function fetchInviter(): Promise<UserListItem | null> {
  const { data: id, error } = await supabase.rpc('my_inviter');
  if (error || typeof id !== 'string') return null;
  const row = unwrap(
    await supabase.from('profiles').select(USER_LIST_SELECT).eq('id', id).maybeSingle(),
  ) as UserListRow | null;
  return row ? mapUserListItem(row) : null;
}

// Invites this person has sent from this phone (confirmed sends only), per account.
const sentKey = (userId: string) => `cheffy-invites-sent:${userId}`;

export async function readInvitesSent(userId: string): Promise<number> {
  const raw = await AsyncStorage.getItem(sentKey(userId)).catch(() => null);
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export async function recordInviteSent(userId: string): Promise<number> {
  const next = (await readInvitesSent(userId)) + 1;
  await AsyncStorage.setItem(sentKey(userId), String(next)).catch(() => undefined);
  return next;
}

// An invite link opened the app. Logged once the person is signed in.
export const LINK_OPENED_KEY = 'cheffy-invite-link-opened';
