import type { NormalizedCrop } from '@/lib/images';

/**
 * Geometry for the profile photo cropper. The photo is shown centred on the
 * crop circle, scaled so it just covers it ("cover" at zoom 1), then moved by
 * (x, y) points and zoomed by `scale` around the circle's centre. The circle
 * must always be filled by the photo, so there are never empty corners.
 * Functions used inside gestures are worklets.
 */

/** Zoom stops where the crop would be smaller than this many source pixels. */
export const MIN_CROP_PX = 160;
export const MAX_ZOOM = 5;

export interface Size {
  width: number;
  height: number;
}

export interface CropTransform {
  scale: number;
  x: number;
  y: number;
}

function clamp(value: number, limit: number): number {
  'worklet';
  // "+ 0" turns -0 into 0.
  return Math.min(limit, Math.max(-limit, value)) + 0;
}

/** The photo's on-screen size at zoom 1: its short side matches the circle. */
export function coverSize(image: Size, diameter: number): Size {
  'worklet';
  const ratio = diameter / Math.min(image.width, image.height);
  return { width: image.width * ratio, height: image.height * ratio };
}

/** How far it can zoom: up to 5×, less for small photos (never below 1). */
export function maxZoom(image: Size): number {
  'worklet';
  return Math.max(1, Math.min(MAX_ZOOM, Math.min(image.width, image.height) / MIN_CROP_PX));
}

/** How far the photo can move each way before an edge enters the circle. */
export function maxOffset(image: Size, diameter: number, scale: number): { x: number; y: number } {
  'worklet';
  const base = coverSize(image, diameter);
  return {
    x: Math.max(0, (base.width * scale - diameter) / 2),
    y: Math.max(0, (base.height * scale - diameter) / 2),
  };
}

/** The nearest allowed transform: zoom within limits, circle fully covered. */
export function clampTransform(image: Size, diameter: number, t: CropTransform): CropTransform {
  'worklet';
  const scale = Math.min(maxZoom(image), Math.max(1, t.scale));
  const limit = maxOffset(image, diameter, scale);
  return { scale, x: clamp(t.x, limit.x), y: clamp(t.y, limit.y) };
}

/** What the circle shows, as fractions of the photo (see pixelCrop). */
export function normalizedCrop(image: Size, diameter: number, t: CropTransform): NormalizedCrop {
  const { scale, x, y } = clampTransform(image, diameter, t);
  const base = coverSize(image, diameter);
  const shownW = base.width * scale;
  const shownH = base.height * scale;
  // Moving the photo right by x puts the circle's centre x left of the photo's centre.
  return {
    x: (shownW / 2 - x - diameter / 2) / shownW,
    y: (shownH / 2 - y - diameter / 2) / shownH,
    width: diameter / shownW,
    height: diameter / shownH,
  };
}
