import { inviteNudgeCopy, NUDGE_MAX_FOLLOWING, NUDGE_SNOOZE_MS, shouldShowInviteNudge } from './nudge';

jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn() }));
jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));

const base = { enabled: true, following: 0, sent: 0, snoozedUntil: undefined, now: 1_000_000 };

describe('shouldShowInviteNudge', () => {
  it('shows on a thin feed with invites still to send', () => {
    expect(shouldShowInviteNudge(base)).toBe(true);
    expect(shouldShowInviteNudge({ ...base, following: NUDGE_MAX_FOLLOWING - 1, sent: 2 })).toBe(true);
  });

  it('hides once the feed has enough people', () => {
    expect(shouldShowInviteNudge({ ...base, following: NUDGE_MAX_FOLLOWING })).toBe(false);
  });

  it('hides once three invites were sent', () => {
    expect(shouldShowInviteNudge({ ...base, sent: 3 })).toBe(false);
    expect(shouldShowInviteNudge({ ...base, sent: 7 })).toBe(false);
  });

  it('hides while the switch is off or the follow count is unknown', () => {
    expect(shouldShowInviteNudge({ ...base, enabled: false })).toBe(false);
    expect(shouldShowInviteNudge({ ...base, following: undefined })).toBe(false);
  });

  it('stays away for the snooze, then comes back', () => {
    const snoozedUntil = base.now + NUDGE_SNOOZE_MS;
    expect(shouldShowInviteNudge({ ...base, snoozedUntil })).toBe(false);
    expect(shouldShowInviteNudge({ ...base, snoozedUntil, now: snoozedUntil })).toBe(true);
  });
});

describe('inviteNudgeCopy', () => {
  it('speaks to an empty feed and a quiet one', () => {
    // Not the empty feed's own heading, which shows right below it.
    expect(inviteNudgeCopy(0).title).toBe('Bring your friends to the table');
    expect(inviteNudgeCopy(1).message).toContain('You follow 1 cook.');
    expect(inviteNudgeCopy(3).message).toContain('You follow 3 cooks.');
    expect(inviteNudgeCopy(3).title).toBe('Your feed is quiet');
  });
});
