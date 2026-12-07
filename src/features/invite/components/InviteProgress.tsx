import { useEffect, useRef } from 'react';
import { AccessibilityInfo, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppText } from '@/components/ui';
import { colors, radii, spacing, strokes } from '@/theme';

import { INVITE_GOAL, invitesLabel } from '../invites';

/** "● ● ○ 2 of 3 invites": confirmed invites toward the light goal. */
export function InviteProgress({ sent, style }: { sent: number; style?: StyleProp<ViewStyle> }) {
  // iOS ignores live regions: announce the new count when an invite is sent.
  const lastSent = useRef<number | null>(null);
  useEffect(() => {
    if (lastSent.current !== null && sent > lastSent.current) {
      AccessibilityInfo.announceForAccessibility(`${invitesLabel(sent)} sent`);
    }
    lastSent.current = sent;
  }, [sent]);
  return (
    <View
      style={[styles.progress, style]}
      accessible
      accessibilityLabel={`${invitesLabel(sent)} sent`}
      accessibilityLiveRegion="polite"
    >
      <View style={styles.dots}>
        {Array.from({ length: INVITE_GOAL }, (_, i) => (
          <View key={i} style={[styles.dot, i < sent && styles.dotOn]} />
        ))}
      </View>
      <AppText variant="calloutStrong" color="textSecondary">
        {invitesLabel(sent)}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  progress: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dots: { flexDirection: 'row', gap: spacing.xs },
  dot: {
    width: spacing.sm + spacing.xxs,
    height: spacing.sm + spacing.xxs,
    borderRadius: radii.pill,
    borderWidth: strokes.regular,
    borderColor: colors.accent,
  },
  dotOn: { backgroundColor: colors.accent },
});
