import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Modal, StyleSheet, useWindowDimensions, View, type AccessibilityActionEvent } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  useExclusiveGestures,
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AppButton, AppText } from '@/components/ui';
import type { NormalizedCrop } from '@/lib/images';
import { colors, HAIRLINE, spacing } from '@/theme';

import { clampTransform, coverSize, maxOffset, maxZoom, normalizedCrop, type Size } from '../avatarCrop';

export interface CropSource extends Size {
  uri: string;
}

export interface AvatarCropperProps {
  /** The picked photo; null hides the cropper. */
  source: CropSource | null;
  onCancel: () => void;
  /** Resolves when the cropped file is ready. If it throws, the cropper stays open with a message. */
  onConfirm: (crop: NormalizedCrop) => Promise<void>;
}

/** Largest circle, so it stays in proportion on the biggest phones. */
const MAX_DIAMETER = 360;
const snap = { damping: 22, stiffness: 240, mass: 0.7 };

/**
 * Full-screen "Move and Scale" step after picking a profile photo: pinch to
 * zoom, drag to move, double-tap to reset. The circle shows exactly what the
 * profile photo will be.
 */
export function AvatarCropper({ source, onCancel, onConfirm }: AvatarCropperProps) {
  return (
    <Modal
      visible={!!source}
      animationType="slide"
      presentationStyle="fullScreen"
      supportedOrientations={['portrait']}
      onRequestClose={onCancel}
    >
      {/* Gestures inside a Modal need their own root on iOS. */}
      <GestureHandlerRootView style={styles.flex}>
        {source ? <Cropper key={source.uri} source={source} onCancel={onCancel} onConfirm={onConfirm} /> : null}
      </GestureHandlerRootView>
    </Modal>
  );
}

function Cropper({ source, onCancel, onConfirm }: { source: CropSource } & Omit<AvatarCropperProps, 'source'>) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // Mirrors the zoom for VoiceOver (updated when a gesture or action ends).
  const [zoom, setZoom] = useState(1);

  const image = { width: source.width, height: source.height };
  const diameter = Math.min(width - spacing.lg * 2, MAX_DIAMETER);
  const centerX = width / 2;
  const centerY = height / 2;
  const base = coverSize(image, diameter);
  const zoomLimit = maxZoom(image);

  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const savedScale = useSharedValue(1);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);
  const focusX = useSharedValue(0);
  const focusY = useSharedValue(0);
  const startScale = useSharedValue(1);
  // Pan and pinch run together; while pinching, the pinch alone moves the
  // photo (it follows the fingers' midpoint), and the pan re-bases after.
  const pinching = useSharedValue(false);
  const rebasePan = useSharedValue(false);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);

  /** Springs back inside the limits after a gesture ends. */
  const settle = () => {
    'worklet';
    const next = clampTransform(image, diameter, { scale: scale.get(), x: x.get(), y: y.get() });
    scale.set(withSpring(next.scale, snap));
    x.set(withSpring(next.x, snap));
    y.set(withSpring(next.y, snap));
    scheduleOnRN(setZoom, next.scale);
  };

  const pinch = usePinchGesture({
    onActivate: (e) => {
      pinching.set(true);
      savedScale.set(scale.get());
      savedX.set(x.get());
      savedY.set(y.get());
      focusX.set(e.focalX - centerX);
      focusY.set(e.focalY - centerY);
      // e.scale counts from when the fingers landed, not from activation.
      startScale.set(e.scale || 1);
    },
    onUpdate: (e) => {
      // A little give past the limits; settle() springs back.
      const s = Math.min(zoomLimit * 1.2, Math.max(0.8, (savedScale.get() * e.scale) / startScale.get()));
      const k = s / savedScale.get();
      // Keep the point under the fingers fixed, and follow them as they move.
      x.set(focusX.get() * (1 - k) + savedX.get() * k + (e.focalX - centerX - focusX.get()));
      y.set(focusY.get() * (1 - k) + savedY.get() * k + (e.focalY - centerY - focusY.get()));
      scale.set(s);
    },
    onDeactivate: () => {
      pinching.set(false);
      rebasePan.set(true);
      settle();
    },
  });

  const pan = usePanGesture({
    maxPointers: 1,
    onActivate: () => {
      rebasePan.set(false);
      panX.set(x.get());
      panY.set(y.get());
    },
    onUpdate: (e) => {
      if (pinching.get()) return;
      if (rebasePan.get()) {
        // Continue from where the pinch left the photo.
        rebasePan.set(false);
        panX.set(x.get() - e.translationX);
        panY.set(y.get() - e.translationY);
      }
      const limit = maxOffset(image, diameter, Math.max(1, scale.get()));
      // Free inside the limits, resisting beyond them.
      const resist = (value: number, max: number) => {
        const over = Math.abs(value) - max;
        return over > 0 ? Math.sign(value) * (max + over / 3) : value;
      };
      x.set(resist(panX.get() + e.translationX, limit.x));
      y.set(resist(panY.get() + e.translationY, limit.y));
    },
    onDeactivate: () => settle(),
  });

  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    maxDistance: 12,
    onDeactivate: (e) => {
      if (e.canceled) return;
      scale.set(withSpring(1, snap));
      x.set(withSpring(0, snap));
      y.set(withSpring(0, snap));
      scheduleOnRN(setZoom, 1);
    },
  });

  const gesture = useExclusiveGestures(useSimultaneousGestures(pinch, pan), doubleTap);

  const imageStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.get() }, { translateY: y.get() }, { scale: scale.get() }],
  }));

  // VoiceOver: swipe up or down on the photo to zoom.
  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    const step = event.nativeEvent.actionName === 'increment' ? 0.5 : -0.5;
    const next = clampTransform(image, diameter, { scale: scale.get() + step, x: x.get(), y: y.get() });
    scale.set(withSpring(next.scale, snap));
    x.set(withSpring(next.x, snap));
    y.set(withSpring(next.y, snap));
    setZoom(next.scale);
  };

  const confirm = async () => {
    setSaving(true);
    setFailed(false);
    // Stop any spring and show exactly the framing that will be saved.
    cancelAnimation(scale);
    cancelAnimation(x);
    cancelAnimation(y);
    const framing = clampTransform(image, diameter, { scale: scale.get(), x: x.get(), y: y.get() });
    scale.set(framing.scale);
    x.set(framing.x);
    y.set(framing.y);
    try {
      await onConfirm(normalizedCrop(image, diameter, framing));
    } catch {
      // Shown here: a toast would be hidden behind this modal.
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  // A ring with a huge border: everything outside the circle is dimmed.
  const scrim = Math.max(width, height);

  return (
    <View style={styles.stage}>
      <StatusBar style="light" />
      <GestureDetector gesture={gesture}>
        <View
          style={StyleSheet.absoluteFill}
          // The crop is taken when Choose is tapped, so the photo stays put after.
          pointerEvents={saving ? 'none' : 'auto'}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Profile photo framing"
          accessibilityValue={{ text: `Zoom ${Math.round(zoom * 100)} percent` }}
          accessibilityHint="Swipe up or down to zoom."
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={onAccessibilityAction}
        >
          <Animated.View
            style={[
              styles.photo,
              {
                width: base.width,
                height: base.height,
                left: centerX - base.width / 2,
                top: centerY - base.height / 2,
              },
              imageStyle,
            ]}
          >
            <Image source={{ uri: source.uri }} contentFit="fill" style={styles.flex} />
          </Animated.View>
        </View>
      </GestureDetector>

      <View
        pointerEvents="none"
        style={[
          styles.scrim,
          {
            width: diameter + scrim * 2,
            height: diameter + scrim * 2,
            borderRadius: diameter / 2 + scrim,
            borderWidth: scrim,
            left: centerX - diameter / 2 - scrim,
            top: centerY - diameter / 2 - scrim,
          },
        ]}
      />
      <View
        pointerEvents="none"
        style={[
          styles.ring,
          {
            width: diameter,
            height: diameter,
            borderRadius: diameter / 2,
            left: centerX - diameter / 2,
            top: centerY - diameter / 2,
          },
        ]}
      />

      <View style={[styles.header, { top: insets.top + spacing.lg }]} pointerEvents="none">
        <AppText variant="title2" style={styles.inverse} accessibilityRole="header">
          Move and Scale
        </AppText>
      </View>

      <View style={[styles.actions, { paddingBottom: insets.bottom + spacing.lg }]}>
        {failed ? (
          <AppText variant="callout" color="danger" style={styles.error} accessibilityLiveRegion="polite">
            Couldn’t use that photo. Try again, or pick another one.
          </AppText>
        ) : null}
        <View style={styles.action}>
          <AppButton label="Cancel" variant="secondary" fullWidth onPress={onCancel} disabled={saving} />
        </View>
        <View style={styles.action}>
          <AppButton label="Choose" fullWidth loading={saving} loadingLabel="Preparing…" onPress={confirm} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stage: { flex: 1, backgroundColor: colors.cropStage, overflow: 'hidden' },
  photo: { position: 'absolute' },
  scrim: { position: 'absolute', borderColor: colors.cropScrim },
  ring: { position: 'absolute', borderWidth: HAIRLINE, borderColor: colors.ivory },
  header: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  inverse: { color: colors.textInverse },
  actions: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    // Ivory bar, so the standard buttons keep their contrast.
    backgroundColor: colors.background,
  },
  action: { flex: 1 },
  error: { width: '100%', textAlign: 'center' },
});
