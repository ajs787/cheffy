import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

export interface PreparedImage {
  uri: string;
  width: number;
  height: number;
}

export const FULL_IMAGE_WIDTH = 1440;
export const THUMB_IMAGE_WIDTH = 480;
const AVATAR_WIDTH = 512;

/**
 * Resizes (never upscales) and re-encodes as JPEG. Re-encoding also strips
 * EXIF metadata such as GPS location from what we upload.
 */
async function resizeJpeg(uri: string, sourceWidth: number, targetWidth: number, compress: number) {
  const context = ImageManipulator.manipulate(uri);
  if (sourceWidth > targetWidth) {
    context.resize({ width: targetWidth });
  }
  const rendered = await context.renderAsync();
  const result = await rendered.saveAsync({ compress, format: SaveFormat.JPEG });
  return { uri: result.uri, width: result.width, height: result.height };
}

export async function preparePostImage(
  uri: string,
  width: number,
): Promise<{ full: PreparedImage; thumb: PreparedImage }> {
  const full = await resizeJpeg(uri, width, FULL_IMAGE_WIDTH, 0.8);
  const thumb = await resizeJpeg(full.uri, full.width, THUMB_IMAGE_WIDTH, 0.7);
  return { full, thumb };
}

/** A square crop as fractions of the image (0–1), so it holds at any resolution. */
export interface NormalizedCrop {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The crop in pixels of a width × height image: whole pixels, square, and
 * always inside the image (pure).
 */
export function pixelCrop(crop: NormalizedCrop, size: { width: number; height: number }) {
  const side = Math.max(
    1,
    Math.min(Math.round(crop.width * size.width), Math.round(crop.height * size.height), size.width, size.height),
  );
  const within = (value: number, max: number) => Math.min(Math.max(0, value), max);
  return {
    originX: within(Math.round(crop.x * size.width), size.width - side),
    originY: within(Math.round(crop.y * size.height), size.height - side),
    width: side,
    height: side,
  };
}

/**
 * The circle part of a profile photo, as the person framed it: a square JPEG,
 * at most 512 px (never upscaled). Re-encoding strips EXIF such as location.
 */
export async function cropAvatarSquare(
  uri: string,
  crop: NormalizedCrop,
  size: { width: number; height: number },
): Promise<PreparedImage> {
  const rect = pixelCrop(crop, size);
  const context = ImageManipulator.manipulate(uri).crop(rect);
  if (rect.width > AVATAR_WIDTH) context.resize({ width: AVATAR_WIDTH });
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  return { uri: saved.uri, width: saved.width, height: saved.height };
}

/**
 * A photo's size as it decodes (upright, as cropping and resizing see it).
 * The picker's own width/height can be before rotation on some devices, so
 * the cropper uses this. The decoded bitmap is released straight away.
 */
export async function measureImage(uri: string): Promise<{ width: number; height: number }> {
  const image = await ImageManipulator.manipulate(uri).renderAsync();
  const size = { width: image.width, height: image.height };
  image.release();
  return size;
}

/** A new profile photo: the original file (and its size) and the framed circle made from it. */
export interface AvatarDraft {
  sourceUri: string;
  sourceSize: { width: number; height: number };
  square: PreparedImage;
}

/**
 * A profile photo as two files: the framed square for the circle (already
 * made by cropAvatarSquare), and the original framing (long side ≤ 1440) for
 * viewing it enlarged.
 */
export async function prepareAvatar(
  draft: AvatarDraft,
): Promise<{ square: PreparedImage; original: PreparedImage }> {
  const { width, height } = draft.sourceSize;
  const context = ImageManipulator.manipulate(draft.sourceUri);
  // By the long side, never upscaled.
  if (Math.max(width, height) > FULL_IMAGE_WIDTH) {
    context.resize(width >= height ? { width: FULL_IMAGE_WIDTH } : { height: FULL_IMAGE_WIDTH });
  }
  const rendered = await context.renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.82, format: SaveFormat.JPEG });
  return { square: draft.square, original: { uri: saved.uri, width: saved.width, height: saved.height } };
}
