import { AuthScaffold } from '@/components/shared/AuthScaffold';
import { AppText } from '@/components/ui';
import { signOut } from '@/features/auth/api';
import { useSession } from '@/features/auth/store';
import { ProfileForm } from '@/features/profile/components/ProfileForm';
import { useCreateProfile } from '@/features/profile/hooks';
import { suggestUsername } from '@/features/profile/schemas';
import { haptics } from '@/lib/haptics';
import { useWelcomeInviteStore } from '@/stores/welcomeInvite';

export default function OnboardingScreen() {
  const session = useSession();
  const createProfile = useCreateProfile();
  const email = session?.user.email ?? '';

  return (
    <AuthScaffold
      title="Set up your profile"
      subtitle="This is how friends will find you."
      showBack={false}
      footer={
        <AppText
          variant="calloutStrong"
          color="textSecondary"
          onPress={() => void signOut()}
          accessibilityRole="button"
        >
          Sign out
        </AppText>
      }
    >
      <ProfileForm
        initial={{ username: suggestUsername(email), displayName: '', bio: '', instagram: '' }}
        initialAvatarUrl={null}
        submitLabel="Start cooking"
        onSubmit={async (input) => {
          // Set first: creating the profile switches straight to the app.
          useWelcomeInviteStore.setState({ pendingFor: session?.user.id ?? null });
          try {
            await createProfile.mutateAsync(input);
          } catch (error) {
            useWelcomeInviteStore.setState({ pendingFor: null });
            throw error;
          }
          haptics.success();
        }}
      />
    </AuthScaffold>
  );
}
