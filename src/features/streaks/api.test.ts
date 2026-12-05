import { fetchMyStreak } from './api';

const mockRpc = jest.fn();
jest.mock('@/lib/supabase/client', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));

describe('fetchMyStreak', () => {
  beforeEach(() => mockRpc.mockReset());

  it('sends the time zone and maps the row', async () => {
    mockRpc.mockResolvedValue({ data: [{ weeks: 4, this_week_posts: 1 }], error: null });
    await expect(fetchMyStreak('Europe/London')).resolves.toEqual({ weeks: 4, thisWeekPosts: 1 });
    expect(mockRpc).toHaveBeenCalledWith('my_cooking_streak', { p_tz: 'Europe/London' });
  });

  it('is null when switched off or not on the server yet', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null });
    await expect(fetchMyStreak('UTC')).resolves.toBeNull();
    mockRpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    await expect(fetchMyStreak('UTC')).resolves.toBeNull();
  });

  it('throws other errors', async () => {
    const error = { code: '', message: 'Network request failed' };
    mockRpc.mockResolvedValue({ data: null, error });
    await expect(fetchMyStreak('UTC')).rejects.toBe(error);
  });
});
