import { communitySummaryLabel, communitySummaryLine, ratingCountLabel } from './format';
import { mapCommunityRating } from './mappers';

describe('mapCommunityRating', () => {
  it('maps numeric strings and nulls', () => {
    expect(mapCommunityRating({ rating_count: 4, average: '8.6', my_rating: '7.0', can_rate: true })).toEqual({
      count: 4,
      average: 8.6,
      myRating: 7,
      canRate: true,
    });
    expect(mapCommunityRating({ rating_count: 0, average: null, my_rating: null, can_rate: false })).toEqual({
      count: 0,
      average: null,
      myRating: null,
      canRate: false,
    });
  });
});

describe('community summary copy', () => {
  it('zero ratings invites a rating, or says none yet for the creator', () => {
    expect(communitySummaryLine({ count: 0, average: null, canRate: true })).toBe('Be the first to rate the look');
    expect(communitySummaryLine({ count: 0, average: null, canRate: false })).toBe('No ratings yet');
  });

  it('a single rating shows its average', () => {
    expect(communitySummaryLine({ count: 1, average: 7.5, canRate: true })).toBe('7.5 · 1 rating');
  });

  it('without an average from the server, only the count', () => {
    expect(communitySummaryLine({ count: 2, average: null, canRate: false })).toBe('2 ratings');
  });

  it('the average with the count', () => {
    expect(communitySummaryLine({ count: 12, average: 8.6, canRate: true })).toBe('8.6 · 12 ratings');
    expect(communitySummaryLine({ count: 1250, average: 10, canRate: true })).toBe('10.0 · 1,250 ratings');
  });

  it('labels for VoiceOver', () => {
    expect(communitySummaryLabel({ count: 12, average: 8.6, canRate: true })).toBe(
      'Community rating of the look. 8.6 out of 10 from 12 ratings',
    );
    expect(communitySummaryLabel({ count: 1, average: null, canRate: true })).toBe(
      'Community rating of the look. 1 rating so far',
    );
    expect(communitySummaryLabel({ count: 1, average: 9, canRate: true })).toBe(
      'Community rating of the look. 9.0 out of 10 from 1 rating',
    );
    expect(ratingCountLabel(1)).toBe('1 rating');
  });
});
