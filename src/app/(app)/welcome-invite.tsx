import { router } from 'expo-router';
import { BookUser, MessageCircle, Send } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { UserRow } from '@/components/shared/UserRow';
import { AppButton, AppText, Monogram } from '@/components/ui';
import { contactsSupported } from '@/features/invite/deviceContacts';
import {
  useCanText,
  useInviteActions,
  useInviter,
  useInvitesSent,
  useInviteScreenViewed,
} from '@/features/invite/hooks';
import { INVITE_GOAL, invitesLabel } from '@/features/invite/invites';
import { RedeemInviteCode } from '@/features/unlocks/components/RedeemInviteCode';
import { colors, radii, SCREEN_GUTTER, spacing, strokes } from '@/theme';

/**
 * Shown once, right after someone creates their profile: a friendly nudge to
 * invite three people, never required. "Maybe Later" goes straight to the app.
 * Invites count only when iOS reports them sent.
 */
export default function WelcomeInviteScreen() {
  const insets = useSafeAreaInsets();
  useInviteScreenViewed();
  const invite = useInviteActions();
  const sent = useInvitesSent().data ?? 0;
  const inviterQuery = useInviter();
  const inviter = inviterQuery.data ?? null;
  const textable = useCanText().data ?? false;
  const [askCode, setAskCode] = useState(false);

  // iOS ignores live regions: announce the new count when an invite is sent.
  const lastSent = useRef<number | null>(null);
  useEffect(() => {
    if (lastSent.current !== null && sent > lastSent.current) {
      AccessibilityInfo.announceForAccessibility(`${invitesLabel(sent)} sent`);
    }
    lastSent.current = sent;
  }, [sent]);

  const leave = () => (router.canGoBack() ? router.back() : router.replace('/home'));

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.content}
      >
        <View style={[styles.gutter, styles.hero]}>
          <Monogram size={48} />
          <AppText variant="title1" align="center" accessibilityRole="header">
            Good food is better with friends.
          </AppText>
          <AppText variant="body" color="textSecondary" align="center">
            Invite your people to see what everyone’s cooking.
          </AppText>
          <View
            style={styles.progress}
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
        </View>

        <View style={[styles.gutter, styles.actions]}>
          <AppButton
            label="Invite Friends"
            icon={Send}
            size="lg"
            fullWidth
            loading={!invite.ready || invite.busy}
            onPress={() => void invite.share()}
            accessibilityHint="Opens the share sheet: Messages, WhatsApp, Instagram and more"
          />
          {textable ? (
            <AppButton
              label="Text a friend"
              icon={MessageCircle}
              variant="secondary"
              fullWidth
              disabled={!invite.ready || invite.busy}
              onPress={() => void invite.text()}
              accessibilityHint="Opens a message with your invite. You choose who to send it to."
            />
          ) : null}
          {contactsSupported() ? (
            <AppButton
              label="Invite from contacts"
              icon={BookUser}
              variant="secondary"
              fullWidth
              onPress={() => router.push('/invite-contacts')}
              accessibilityHint="Pick people from your contacts to text. Contacts stay on your phone."
            />
          ) : null}
          <AppText variant="caption" color="textSecondary" align="center">
            Cheffy never messages anyone for you. An invite counts once you send it.
          </AppText>
        </View>

        {inviterQuery.isPending ? null : inviter ? (
          <View style={styles.section}>
            <AppText variant="overline" color="textSecondary" style={styles.gutter}>
              Invited you
            </AppText>
            <UserRow user={inviter} detail="Invited you to Cheffy" />
          </View>
        ) : (
          <View style={styles.gutter}>
            {askCode ? (
              <RedeemInviteCode autoFocus showLabel={false} />
            ) : (
              <AppText
                variant="calloutStrong"
                color="accent"
                align="center"
                onPress={() => setAskCode(true)}
                accessibilityRole="button"
                accessibilityHint="Shows a field for their code"
                suppressHighlighting
                style={styles.link}
              >
                Got an invite code from a friend?
              </AppText>
            )}
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.md }]}>
        <AppButton
          label="Find friends on Cheffy"
          variant="secondary"
          fullWidth
          onPress={() => router.replace('/find-friends')}
        />
        <AppButton label={sent > 0 ? 'Continue' : 'Maybe Later'} variant="ghost" fullWidth onPress={leave} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingTop: spacing.xxl, paddingBottom: spacing.xl, gap: spacing.xxl },
  gutter: { paddingHorizontal: SCREEN_GUTTER },
  hero: { alignItems: 'center', gap: spacing.md },
  progress: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  dots: { flexDirection: 'row', gap: spacing.xs },
  dot: {
    width: spacing.sm + spacing.xxs,
    height: spacing.sm + spacing.xxs,
    borderRadius: radii.pill,
    borderWidth: strokes.regular,
    borderColor: colors.accent,
  },
  dotOn: { backgroundColor: colors.accent },
  actions: { gap: spacing.md },
  section: { gap: spacing.sm },
  // A text link with a full-height touch target.
  link: { paddingVertical: spacing.md },
  footer: { paddingHorizontal: SCREEN_GUTTER, paddingTop: spacing.sm, gap: spacing.sm },
});
