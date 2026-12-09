/**
 * Community ratings ("Rate the look"): how other people score a creation's
 * look, kept apart from the creator's own rating. The server never says who
 * gave which score; only the count, the average (from the server's minimum,
 * currently one rating) and the viewer's own score.
 */
export interface CommunityRatingSummary {
  count: number;
  /**
   * Null when there are no ratings, or fewer than community_rating_min_count()
   * in the database. The server decides; the app shows whatever it sends.
   */
  average: number | null;
  /** The viewer's own look rating, if they gave one. */
  myRating: number | null;
  /** Signed in, not the creator or a co-creator, and allowed to see the post. */
  canRate: boolean;
}

export interface CommunityRatingRow {
  rating_count: number;
  average: number | string | null;
  my_rating: number | string | null;
  can_rate: boolean;
}

const toNumber = (value: number | string | null): number | null => {
  if (value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function mapCommunityRating(row: CommunityRatingRow): CommunityRatingSummary {
  return {
    count: Math.max(0, Number(row.rating_count) || 0),
    average: toNumber(row.average),
    myRating: toNumber(row.my_rating),
    canRate: row.can_rate === true,
  };
}
