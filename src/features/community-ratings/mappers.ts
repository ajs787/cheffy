/**
 * Community ratings ("Rate the look"): how other people score a creation's
 * look, kept apart from the creator's own rating. The server never says who
 * gave which score; only the count, an average once there are enough ratings,
 * and the viewer's own score.
 */
export interface CommunityRatingSummary {
  count: number;
  /** Null below COMMUNITY_MIN_COUNT ratings (the server doesn't send it). */
  average: number | null;
  /** The viewer's own look rating, if they gave one. */
  myRating: number | null;
  /** Signed in, not the creator or a co-creator, and allowed to see the post. */
  canRate: boolean;
}

/** Matches community_rating_min_count() in the database. */
export const COMMUNITY_MIN_COUNT = 3;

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
