import { applyMyRating } from './hooks';

jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));

const base = { count: 0, average: null, myRating: null, canRate: true };

describe('applyMyRating (optimistic summary)', () => {
  it('a first rating adds one to the count and is the average', () => {
    expect(applyMyRating(base, 8)).toEqual({ ...base, count: 1, average: 8, myRating: 8 });
  });

  it('changing the only rating moves the average with it', () => {
    expect(applyMyRating({ ...base, count: 1, average: 8, myRating: 8 }, 5)).toEqual({
      ...base,
      count: 1,
      average: 5,
      myRating: 5,
    });
  });

  it('changing a rating keeps the count', () => {
    expect(applyMyRating({ ...base, count: 4, average: 7.5, myRating: 6 }, 9)).toEqual({
      ...base,
      count: 4,
      average: 8.3,
      myRating: 9,
    });
  });

  it('removing drops one and recomputes the average', () => {
    expect(applyMyRating({ ...base, count: 3, average: 8, myRating: 6 }, null)).toEqual({
      ...base,
      count: 2,
      average: 9,
      myRating: null,
    });
    expect(applyMyRating({ ...base, count: 2, average: 6, myRating: 4 }, null)).toMatchObject({ average: 8 });
  });

  it('a second rating moves the average', () => {
    expect(applyMyRating({ ...base, count: 1, average: 8 }, 4)).toEqual({
      ...base,
      count: 2,
      average: 6,
      myRating: 4,
    });
  });

  it('removing the last rating clears the average', () => {
    expect(applyMyRating({ ...base, count: 1, average: 6, myRating: 6 }, null)).toEqual({
      ...base,
      count: 0,
      average: null,
      myRating: null,
    });
  });

  it('removing nothing changes nothing', () => {
    expect(applyMyRating({ ...base, count: 2 }, null)).toEqual({ ...base, count: 2 });
  });
});
