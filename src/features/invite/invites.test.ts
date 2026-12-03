import { INVITE_GOAL, invitesLabel, isSentShare } from './invites';

jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn() }));
jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));

describe('invite progress', () => {
  it('counts up to the goal and stays there', () => {
    expect(INVITE_GOAL).toBe(3);
    expect(invitesLabel(0)).toBe('0 of 3 invites');
    expect(invitesLabel(1)).toBe('1 of 3 invites');
    expect(invitesLabel(3)).toBe('3 of 3 invites');
    expect(invitesLabel(7)).toBe('3 of 3 invites');
  });
});

describe('isSentShare', () => {
  it('counts a finished send through an app', () => {
    expect(isSentShare({ action: 'sharedAction', activityType: 'com.apple.UIKit.activity.Message' })).toBe(true);
    expect(isSentShare({ action: 'sharedAction', activityType: 'net.whatsapp.WhatsApp.ShareExtension' })).toBe(true);
    // Android doesn't say which app; a completed share is the best signal there.
    expect(isSentShare({ action: 'sharedAction' })).toBe(true);
  });

  it('never counts opening and closing the sheet, copying or saving', () => {
    expect(isSentShare({ action: 'dismissedAction' })).toBe(false);
    expect(isSentShare({ action: 'sharedAction', activityType: 'com.apple.UIKit.activity.CopyToPasteboard' })).toBe(
      false,
    );
    expect(isSentShare({ action: 'sharedAction', activityType: 'com.apple.UIKit.activity.Print' })).toBe(false);
    expect(
      isSentShare({ action: 'sharedAction', activityType: 'com.apple.DocumentManagerUICore.SaveToFiles' }),
    ).toBe(false);
  });
});

describe('invites sent on this phone', () => {
  const storage = jest.requireMock<{ getItem: jest.Mock; setItem: jest.Mock }>(
    '@react-native-async-storage/async-storage',
  );
  const { readInvitesSent, recordInviteSent } = jest.requireActual<typeof import('./invites')>('./invites');

  it('reads a clean count per account, and treats junk as zero', async () => {
    storage.getItem.mockResolvedValueOnce('2');
    expect(await readInvitesSent('me')).toBe(2);
    expect(storage.getItem).toHaveBeenLastCalledWith('cheffy-invites-sent:me');
    for (const junk of [null, 'abc', '-4', 'NaN']) {
      storage.getItem.mockResolvedValueOnce(junk);
      expect(await readInvitesSent('me')).toBe(0);
    }
  });

  it('adds one per confirmed invite', async () => {
    storage.getItem.mockResolvedValueOnce('1');
    storage.setItem.mockResolvedValueOnce(undefined);
    expect(await recordInviteSent('me')).toBe(2);
    expect(storage.setItem).toHaveBeenLastCalledWith('cheffy-invites-sent:me', '2');
  });
});
