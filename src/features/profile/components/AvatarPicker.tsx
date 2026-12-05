import * as ImagePicker from 'expo-image-picker';
import { Camera } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText, Avatar, PressableScale } from '@/components/ui';
import { haptics } from '@/lib/haptics';
import { cropAvatarSquare, measureImage, type AvatarDraft, type NormalizedCrop } from '@/lib/images';
import { toast } from '@/stores/toast';
import { colors, spacing, strokes } from '@/theme';

import { AvatarCropper, type CropSource } from './AvatarCropper';

export interface AvatarPickerProps {
  uri: string | null;
  name: string;
  /** The new photo, framed by the person; nothing changes if they cancel. */
  onPick: (draft: AvatarDraft) => void;
  onRemove?: () => void;
}

export function AvatarPicker({ uri, name, onPick, onRemove }: AvatarPickerProps) {
  const [cropping, setCropping] = useState<CropSource | null>(null);
  // The cropper can be dismissed (Android back) while Choose is still working.
  const open = useRef<CropSource | null>(null);
  useEffect(() => {
    open.current = cropping;
  }, [cropping]);

  const pick = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        // No system crop: our own step frames the circle, and the original
        // framing is kept for viewing the photo enlarged.
        quality: 0.9,
      });
      const asset = result.assets?.[0];
      if (result.canceled || !asset) return;
      setCropping({ uri: asset.uri, ...(await measureImage(asset.uri)) });
    } catch {
      toast.error('Couldn’t open that photo. Check Cheffy’s Photos permission in Settings, or pick another one.');
    }
  };

  const confirmCrop = async (crop: NormalizedCrop) => {
    if (!cropping) return;
    const source = cropping;
    const { uri, ...sourceSize } = source;
    // A failure throws to the cropper, which stays open and says so.
    const square = await cropAvatarSquare(uri, crop, sourceSize);
    if (open.current !== source) return;
    haptics.selection();
    onPick({ sourceUri: uri, sourceSize, square });
    setCropping(null);
  };

  return (
    <View style={styles.container}>
      <PressableScale
        onPress={pick}
        accessibilityRole="button"
        accessibilityLabel={uri ? 'Change profile photo' : 'Add profile photo'}
        style={styles.avatarWrap}
      >
        <Avatar uri={uri} name={name || '?'} size="xl" />
        <View style={styles.badge}>
          <Camera size={16} color={colors.textInverse} strokeWidth={strokes.bold} />
        </View>
      </PressableScale>
      {uri && onRemove ? (
        <AppText variant="calloutStrong" color="textSecondary" onPress={onRemove} accessibilityRole="button">
          Remove photo
        </AppText>
      ) : (
        <AppText variant="callout" color="textSecondary">
          {uri ? 'Tap to change' : 'Add a photo'}
        </AppText>
      )}
      <AvatarCropper source={cropping} onCancel={() => setCropping(null)} onConfirm={confirmCrop} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignItems: 'center', gap: spacing.sm },
  avatarWrap: { position: 'relative' },
  badge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.text,
    borderWidth: 2,
    borderColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
