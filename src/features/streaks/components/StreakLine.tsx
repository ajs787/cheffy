import { Flame } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { colors, iconSizes, spacing, strokes } from '@/theme';

import { streakLabel } from '../format';
import { useMyStreak } from '../hooks';

/**
 * "· 3-week cooking streak" with a small flame, placed at the end of the
 * "Member since" line on your own profile (so it never adds a row or moves
 * the layout when it loads). Nothing below two weeks or when streaks are off.
 */
export function StreakLine() {
  const streak = useMyStreak();
  const label = streakLabel(streak.data);
  if (!label) return null;
  return (
    <View style={styles.row} accessible accessibilityLabel={label}>
      <AppText variant="caption" color="textTertiary">
        ·
      </AppText>
      <Flame size={iconSizes.sm} color={colors.accent} strokeWidth={strokes.regular} />
      <AppText variant="caption" color="textTertiary">
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
});
