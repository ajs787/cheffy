import { applyMyRating } from './hooks';

jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));

const base = { count: 0, average: null, myRating: null, canRate: true };

describe('applyMyRating (optimistic summary)', () => {
  it('a first rating adds one to the count', () => {
    expect(applyMyRating(base, 8)).toEqual({ ...base, count: 1, myRating: 8 });
  });

  it('changing a rating keeps the count', () => {
    expect(applyMyRating({ ...base, count: 4, average: 7.5, myRating: 6 }, 9)).toEqual({
      ...base,
      count: 4,
      average: 7.5,
      myRating: 9,
    });
  });

  it('removing drops one and hides the average below the minimum', () => {
    expect(applyMyRating({ ...base, count: 3, average: 8, myRating: 6 }, null)).toEqual({
      ...base,
      count: 2,
      average: null,
      myRating: null,
    });
  });

  it('removing nothing changes nothing', () => {
    expect(applyMyRating({ ...base, count: 2 }, null)).toEqual({ ...base, count: 2 });
  });
});
