import { DEFAULT_PREFERENCES, fetchPreferences, savePreferences } from './preferences';

const mockSelect = jest.fn();
const mockUpsert = jest.fn();

jest.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: (columns: string) => ({ maybeSingle: () => mockSelect(columns) }),
      upsert: (row: unknown) => mockUpsert(row),
    }),
  },
}));

beforeEach(() => {
  mockSelect.mockReset();
  mockUpsert.mockReset();
});

describe('push preferences', () => {
  it('default to everything on, the weekly recap included', async () => {
    mockSelect.mockResolvedValue({ data: null, error: null });
    expect(await fetchPreferences()).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES.digest).toBe(true);
  });

  it('read and save the weekly recap switch', async () => {
    const row = { follows: true, likes: true, comments: true, mentions: true, digest: false };
    mockSelect.mockResolvedValue({ data: row, error: null });
    expect(await fetchPreferences()).toEqual(row);
    expect(mockSelect).toHaveBeenCalledWith('follows, likes, comments, mentions, digest');

    mockUpsert.mockResolvedValue({ data: null, error: null });
    await savePreferences('user-1', row);
    expect(mockUpsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'user-1', digest: false }));
  });
});
