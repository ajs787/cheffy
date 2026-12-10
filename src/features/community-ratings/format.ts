import { formatRating } from '@/utils/rating';

import { type CommunityRatingSummary } from './mappers';

/** "1 rating", "12 ratings". */
export function ratingCountLabel(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'rating' : 'ratings'}`;
}

/**
 * The line under "The look · community": the average whenever the server
 * sends one, always with the count, so one score never reads as consensus.
 */
export function communitySummaryLine(summary: Pick<CommunityRatingSummary, 'count' | 'average' | 'canRate'>): string {
  if (summary.count === 0) return summary.canRate ? 'Be the first to rate the look' : 'No ratings yet';
  if (summary.average === null) return ratingCountLabel(summary.count);
  return `${formatRating(summary.average)} · ${ratingCountLabel(summary.count)}`;
}

/** VoiceOver version of the summary. */
export function communitySummaryLabel(summary: Pick<CommunityRatingSummary, 'count' | 'average' | 'canRate'>): string {
  if (summary.count === 0) return `Community rating of the look. ${communitySummaryLine(summary)}`;
  if (summary.average === null) return `Community rating of the look. ${ratingCountLabel(summary.count)} so far`;
  return `Community rating of the look. ${formatRating(summary.average)} out of 10 from ${ratingCountLabel(summary.count)}`;
}
