import { fetchCommunityRating } from './api';

const mockRpc = jest.fn();
jest.mock('@/lib/supabase/client', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
const rpc = mockRpc;

describe('fetchCommunityRating', () => {
  beforeEach(() => rpc.mockReset());

  it('maps the summary row', async () => {
    rpc.mockResolvedValue({
      data: [{ rating_count: 3, average: 8.1, my_rating: null, can_rate: true }],
      error: null,
    });
    await expect(fetchCommunityRating('p')).resolves.toEqual({
      count: 3,
      average: 8.1,
      myRating: null,
      canRate: true,
    });
    expect(rpc).toHaveBeenCalledWith('community_rating_summary', { p_post: 'p' });
  });

  it('hides the panel (null) when switched off, not visible, or not on the server yet', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    await expect(fetchCommunityRating('p')).resolves.toBeNull();
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function' } });
    await expect(fetchCommunityRating('p')).resolves.toBeNull();
  });

  it('throws other errors so the query retries them', async () => {
    const error = { code: '', message: 'Network request failed' };
    rpc.mockResolvedValue({ data: null, error });
    await expect(fetchCommunityRating('p')).rejects.toBe(error);
  });
});
