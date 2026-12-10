import { router } from 'expo-router';
import { Send, UserPlus, X } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import { AppButton, AppText, IconButton } from '@/components/ui';
import { colors, iconSizes, radii, SCREEN_GUTTER, spacing, strokes } from '@/theme';

import { useInviteActions } from '../hooks';
import { inviteNudgeCopy } from '../nudge';
import { InviteProgress } from './InviteProgress';

/**
 * Above a thin Following feed: why it's quiet, and the way to fix it.
 * Invite opens the share sheet straight away and counts only real sends.
 */
export function InviteNudgeCard({
  following,
  sent,
  onDismiss,
}: {
  following: number;
  sent: number;
  onDismiss: () => void;
}) {
  const invite = useInviteActions();
  const { title, message } = inviteNudgeCopy(following);
  return (
    <View style={styles.card} testID="invite-nudge">
      <View style={styles.top}>
        <UserPlus size={iconSizes.md} color={colors.accent} strokeWidth={strokes.regular} />
        <View style={styles.text}>
          <AppText variant="bodyStrong" accessibilityRole="header">
            {title}
          </AppText>
          <AppText variant="caption" color="textSecondary">
            {message}
          </AppText>
        </View>
        <IconButton
          icon={X}
          label="Not now"
          size="sm"
          onPress={onDismiss}
          style={styles.dismiss}
          testID="invite-nudge-dismiss"
        />
      </View>
      <InviteProgress sent={sent} />
      <View style={styles.actions}>
        <AppButton
          label="Invite friends"
          icon={Send}
          loading={!invite.ready || invite.busy}
          loadingLabel="Invite friends"
          onPress={() => void invite.share()}
          accessibilityHint="Opens the share sheet: Messages, WhatsApp, Instagram and more"
          testID="invite-nudge-share"
        />
        <AppButton
          label="Find friends"
          variant="secondary"
          onPress={() => router.push('/find-friends')}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: spacing.sm,
    marginHorizontal: SCREEN_GUTTER,
    marginTop: spacing.md,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.tint,
  },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  text: { flex: 1, gap: spacing.xxs },
  // Lines the X up with the card's corner while keeping its 44 pt target.
  dismiss: { marginTop: -spacing.md, marginRight: -spacing.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});
