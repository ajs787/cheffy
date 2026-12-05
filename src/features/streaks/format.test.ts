import { mapStreak } from './api';
import { streakCelebration, streakLabel } from './format';

jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));

const s = (weeks: number, thisWeekPosts: number) => ({ weeks, thisWeekPosts });

describe('streak copy', () => {
  it('shows a label from two weeks', () => {
    expect(streakLabel(null)).toBeNull();
    expect(streakLabel(s(0, 0))).toBeNull();
    expect(streakLabel(s(1, 1))).toBeNull();
    expect(streakLabel(s(2, 0))).toBe('2-week cooking streak');
    expect(streakLabel(s(12, 3))).toBe('12-week cooking streak');
  });

  it('celebrates only the post that made this week count, from two weeks', () => {
    expect(streakCelebration(s(0, 0), s(1, 1))).toBeNull();
    expect(streakCelebration(s(1, 0), s(2, 1))).toBe('Two weeks in a row.');
    expect(streakCelebration(s(2, 0), s(3, 1))).toBe('Three weeks of making something.');
    expect(streakCelebration(s(6, 0), s(7, 1))).toBe('7 weeks in a row. Your kitchen’s been busy.');
  });

  it('stays quiet when this week already counted, or the post counted for last week', () => {
    // A second post this week.
    expect(streakCelebration(s(7, 1), s(7, 2))).toBeNull();
    // A late upload (made Sunday, published Tuesday) after this week already counted.
    expect(streakCelebration(s(3, 1), s(3, 1))).toBeNull();
    // A late upload that counted for last week only.
    expect(streakCelebration(s(3, 0), s(4, 0))).toBeNull();
  });

  it('stays quiet when either value is unknown (offline, slow, switched off)', () => {
    expect(streakCelebration(undefined, s(3, 1))).toBeNull();
    expect(streakCelebration(s(2, 0), null)).toBeNull();
  });

  it('maps rows defensively', () => {
    expect(mapStreak({ weeks: 3, this_week_posts: 1 })).toEqual({ weeks: 3, thisWeekPosts: 1 });
  });
});
