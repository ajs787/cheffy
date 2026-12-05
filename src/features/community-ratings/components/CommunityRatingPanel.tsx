import { useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import {
  AppButton,
  AppText,
  BottomSheet,
  KeyboardDoneBar,
  RatingDisplay,
  RatingInput,
  Skeleton,
} from '@/components/ui';
import { useUserId } from '@/features/auth/store';
import { colors, radii, spacing } from '@/theme';
import type { Post } from '@/types/models';
import { formatRating } from '@/utils/rating';

import { communitySummaryLabel, communitySummaryLine, ratingCountLabel } from '../format';
import { useCommunityRating, useSetLookRating } from '../hooks';
import { COMMUNITY_MIN_COUNT } from '../mappers';

/** Roughly the loaded panel's height, so it doesn't push the comments down when it appears. */
const PANEL_PLACEHOLDER_HEIGHT = 76;

/**
 * "The look · community" on the post screen: other people's 0–10 score for how
 * the creation looks, separate from the creator's rating ring above. Hidden
 * when the feature is off, on drafts, and when there's nothing to show or do.
 */
export function CommunityRatingPanel({ post }: { post: Post }) {
  const me = useUserId();
  const published = post.status === 'published';
  const summary = useCommunityRating(post.id, published);
  const setRating = useSetLookRating(post.id);
  const [open, setOpen] = useState(false);
  const data = summary.data;

  if (!published) return null;
  if (summary.isPending) {
    // Creators and co-creators may see nothing here; everyone else will see the panel.
    const isMaker =
      post.author.id === me ||
      post.coCreators.some((c) => c.profile.id === me) ||
      post.pendingInvitees.some((u) => u.id === me);
    return isMaker ? null : <Skeleton height={PANEL_PLACEHOLDER_HEIGHT} radius={radii.md} />;
  }
  if (!data) return null;
  const hasMine = data.myRating !== null;
  if (!data.canRate && !hasMine && data.count === 0) return null;

  const showAverage = data.average !== null && data.count >= COMMUNITY_MIN_COUNT;

  return (
    <View style={styles.panel}>
      <View style={styles.text} accessible accessibilityLabel={communitySummaryLabel(data)}>
        <AppText variant="overline" color="textSecondary">
          The look · community
        </AppText>
        {showAverage ? (
          <View style={styles.scoreRow}>
            <RatingDisplay value={data.average} variant="inline" size="lg" />
            <AppText variant="callout" color="textSecondary" style={styles.shrink}>
              · {ratingCountLabel(data.count)}
            </AppText>
          </View>
        ) : (
          <AppText variant="callout">{communitySummaryLine(data)}</AppText>
        )}
      </View>
      {data.canRate || hasMine ? (
        <AppButton
          variant="secondary"
          label={hasMine ? `Your rating: ${formatRating(data.myRating)}` : 'Rate the look'}
          accessibilityHint={hasMine ? 'Change or remove your rating' : undefined}
          onPress={() => setOpen(true)}
        />
      ) : null}
      {data.canRate || hasMine ? (
        <RateLookSheet
          visible={open}
          current={data.myRating}
          canRate={data.canRate}
          onClose={() => setOpen(false)}
          onSubmit={(rating) => {
            setOpen(false);
            setRating.mutate(rating);
          }}
        />
      ) : null}
    </View>
  );
}

interface RateLookSheetProps {
  visible: boolean;
  current: number | null;
  /** False when the viewer may only remove an earlier rating (e.g. suspended). */
  canRate: boolean;
  onClose: () => void;
  /** A number to rate, null to remove the rating. */
  onSubmit: (rating: number | null) => void;
}

function RateLookSheet({ visible, current, canRate, onClose, onSubmit }: RateLookSheetProps) {
  const [draft, setDraft] = useState<number | null>(current);
  const [wasVisible, setWasVisible] = useState(visible);
  // Each opening starts from the saved rating, not a half-finished earlier drag.
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) setDraft(current);
  }

  const submit = (rating: number | null) => {
    Keyboard.dismiss();
    onSubmit(rating);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title="Rate the look" dragFromHandleOnly>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        showsVerticalScrollIndicator={false}
        style={styles.scroll}
      >
        <Pressable onPress={Keyboard.dismiss} accessible={false} style={styles.sheetBody}>
          <AppText variant="callout" color="textSecondary">
            {canRate
              ? `Score how it looks, not how it tastes. Ratings are anonymous: the creator sees the number of ratings and, from ${COMMUNITY_MIN_COUNT}, the average — never who rated or what they gave.`
              : 'You can’t rate this post anymore, but you can remove the rating you gave.'}
          </AppText>
          {canRate ? <RatingInput value={draft} onChange={setDraft} /> : null}
        </Pressable>
      </ScrollView>
      <KeyboardDoneBar />
      <View style={styles.footer}>
        {canRate ? (
          <AppButton
            label={current === null ? 'Rate' : 'Update rating'}
            disabled={draft === null}
            onPress={() => {
              if (draft !== null) submit(draft);
            }}
            fullWidth
          />
        ) : null}
        {current !== null ? (
          <AppButton label="Remove my rating" variant="destructive" onPress={() => submit(null)} fullWidth />
        ) : null}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  panel: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
  },
  // Wraps the button under the text when large type leaves no room beside it.
  text: { flexGrow: 1, flexShrink: 1, flexBasis: 160, gap: spacing.xs },
  scoreRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: spacing.xs },
  shrink: { flexShrink: 1 },
  scroll: { flexShrink: 1 },
  sheetBody: { gap: spacing.lg, paddingBottom: spacing.lg },
  footer: { gap: spacing.sm, paddingTop: spacing.xs },
});
