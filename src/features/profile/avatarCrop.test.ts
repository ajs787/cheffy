import { pixelCrop } from '@/lib/images';

import { clampTransform, coverSize, maxOffset, maxZoom, normalizedCrop } from './avatarCrop';

jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: {} }));

const D = 300;
const crop = (image: { width: number; height: number }, t: { scale: number; x: number; y: number }) =>
  pixelCrop(normalizedCrop(image, D, t), image);

describe('profile photo crop', () => {
  it('starts as the centred square of a tall photo, without stretching', () => {
    const tall = { width: 1000, height: 3000 };
    expect(coverSize(tall, D)).toEqual({ width: 300, height: 900 });
    expect(crop(tall, { scale: 1, x: 0, y: 0 })).toEqual({ originX: 0, originY: 1000, width: 1000, height: 1000 });
  });

  it('starts as the centred square of a wide photo', () => {
    const wide = { width: 4000, height: 1000 };
    expect(crop(wide, { scale: 1, x: 0, y: 0 })).toEqual({ originX: 1500, originY: 0, width: 1000, height: 1000 });
  });

  it('follows a drag: moving the photo up shows more of the bottom', () => {
    const tall = { width: 1000, height: 3000 };
    // At zoom 1 the photo is 900 pt tall in a 300 pt circle: 300 pt of travel each way.
    expect(maxOffset(tall, D, 1)).toEqual({ x: 0, y: 300 });
    expect(crop(tall, { scale: 1, x: 0, y: -300 })).toEqual({ originX: 0, originY: 2000, width: 1000, height: 1000 });
    expect(crop(tall, { scale: 1, x: 0, y: 300 })).toEqual({ originX: 0, originY: 0, width: 1000, height: 1000 });
  });

  it('zooms into a smaller part of the photo', () => {
    const square = { width: 2000, height: 2000 };
    expect(crop(square, { scale: 2, x: 0, y: 0 })).toEqual({ originX: 500, originY: 500, width: 1000, height: 1000 });
    // Zoomed 2× and moved to the top-left corner.
    expect(crop(square, { scale: 2, x: 150, y: 150 })).toEqual({ originX: 0, originY: 0, width: 1000, height: 1000 });
  });

  it('never leaves part of the circle empty', () => {
    const square = { width: 2000, height: 2000 };
    expect(clampTransform(square, D, { scale: 0.5, x: 80, y: -80 })).toEqual({ scale: 1, x: 0, y: 0 });
    expect(clampTransform(square, D, { scale: 2, x: 999, y: -999 })).toEqual({ scale: 2, x: 150, y: -150 });
    expect(crop(square, { scale: 2, x: 999, y: 999 })).toEqual({ originX: 0, originY: 0, width: 1000, height: 1000 });
  });

  it('limits zoom on small photos, and does not zoom tiny ones at all', () => {
    expect(maxZoom({ width: 4000, height: 3000 })).toBe(5);
    expect(maxZoom({ width: 480, height: 640 })).toBe(3);
    expect(maxZoom({ width: 120, height: 90 })).toBe(1);
    const small = { width: 120, height: 90 };
    expect(crop(small, { scale: 4, x: 0, y: 0 })).toEqual({ originX: 15, originY: 0, width: 90, height: 90 });
  });
});
