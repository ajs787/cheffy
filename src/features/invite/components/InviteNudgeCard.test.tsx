import { fireEvent, render, screen } from '@testing-library/react-native';

import { InviteNudgeCard } from './InviteNudgeCard';

const mockShare = jest.fn();
const mockPush = jest.fn();
jest.mock('../hooks', () => ({
  useInviteActions: () => ({ ready: true, busy: false, message: 'm', share: mockShare, text: jest.fn() }),
}));
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(), setItem: jest.fn() }));
jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));

beforeEach(() => {
  mockShare.mockReset();
  mockPush.mockReset();
});

it('explains the quiet feed, shows progress and opens the share sheet', async () => {
  await render(<InviteNudgeCard following={2} sent={1} onDismiss={jest.fn()} />);
  expect(screen.getByText('Your feed is quiet')).toBeTruthy();
  expect(screen.getByText('1 of 3 invites')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('invite-nudge-share'));
  expect(mockShare).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByText('Find friends'));
  expect(mockPush).toHaveBeenCalledWith('/find-friends');
});

it('can be put off with Not now', async () => {
  const onDismiss = jest.fn();
  await render(<InviteNudgeCard following={0} sent={0} onDismiss={onDismiss} />);
  expect(screen.getByText('Bring your friends to the table')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Not now'));
  expect(onDismiss).toHaveBeenCalledTimes(1);
});
