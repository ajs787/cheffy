import { INVITE_GOAL } from './invites';

/** The Following feed nudges people who follow fewer than this many cooks. */
export const NUDGE_MAX_FOLLOWING = 5;
/** "Not now" hides the nudge for a week, then it comes back while the feed is still thin. */
export const NUDGE_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Whether the Following feed shows the invite card. Nothing is locked: the
 * card only sits above the feed while it's thin and the invites aren't done.
 */
export function shouldShowInviteNudge(input: {
  enabled: boolean;
  following: number | undefined;
  sent: number;
  snoozedUntil: number | undefined;
  now: number;
}): boolean {
  const { enabled, following, sent, snoozedUntil, now } = input;
  if (!enabled || following === undefined) return false;
  if (following >= NUDGE_MAX_FOLLOWING) return false;
  if (sent >= INVITE_GOAL) return false;
  return snoozedUntil === undefined || now >= snoozedUntil;
}

export function inviteNudgeCopy(following: number): { title: string; message: string } {
  if (following <= 0) {
    return {
      title: 'Bring your friends to the table',
      message: `Cheffy is better with friends. Invite ${INVITE_GOAL} to fill this feed with what they make.`,
    };
  }
  const people = following === 1 ? '1 cook' : `${following} cooks`;
  return {
    title: 'Your feed is quiet',
    message: `You follow ${people}. Invite ${INVITE_GOAL} friends to see more of what they’re cooking.`,
  };
}
