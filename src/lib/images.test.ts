import { ImageManipulator } from 'expo-image-manipulator';

import { pixelCrop, prepareAvatar } from './images';

const resize = jest.fn();
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: jest.fn() },
  SaveFormat: { JPEG: 'jpeg' },
}));

describe('pixelCrop', () => {
  it('turns a centred crop into the largest centred square', () => {
    // The cropper's starting framing: the circle covers the short side.
    expect(pixelCrop({ x: 0, y: 0.125, width: 1, height: 0.75 }, { width: 1200, height: 1600 })).toEqual({
      originX: 0,
      originY: 200,
      width: 1200,
      height: 1200,
    });
    expect(pixelCrop({ x: 0.21875, y: 0, width: 0.5625, height: 1 }, { width: 1600, height: 900 })).toEqual({
      originX: 350,
      originY: 0,
      width: 900,
      height: 900,
    });
    expect(pixelCrop({ x: 0, y: 0, width: 1, height: 1 }, { width: 500, height: 500 })).toEqual({
      originX: 0,
      originY: 0,
      width: 500,
      height: 500,
    });
  });

  it('applies the same fractions at a different resolution', () => {
    const crop = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
    expect(pixelCrop(crop, { width: 400, height: 400 })).toEqual({ originX: 100, originY: 100, width: 200, height: 200 });
    expect(pixelCrop(crop, { width: 4000, height: 4000 })).toEqual({
      originX: 1000,
      originY: 1000,
      width: 2000,
      height: 2000,
    });
  });

  it('never leaves the image or loses the square', () => {
    // Rounding or a slightly different decoded size must not push it outside.
    const rect = pixelCrop({ x: 0.9, y: -0.1, width: 0.4, height: 0.4 }, { width: 1000, height: 1000 });
    expect(rect).toEqual({ originX: 600, originY: 0, width: 400, height: 400 });
    const tooBig = pixelCrop({ x: 0, y: 0, width: 1.2, height: 1.5 }, { width: 300, height: 200 });
    expect(tooBig.width).toBe(tooBig.height);
    expect(tooBig.width).toBeLessThanOrEqual(200);
  });
});

describe('prepareAvatar', () => {
  beforeEach(() => {
    resize.mockReset();
    jest.mocked(ImageManipulator.manipulate).mockImplementation(
      () =>
        ({
          resize,
          renderAsync: async () => ({
            saveAsync: async () => ({ uri: 'file:///original.jpg', width: 1, height: 1 }),
          }),
        }) as unknown as ReturnType<typeof ImageManipulator.manipulate>,
    );
  });

  const draft = (width: number, height: number) => ({
    sourceUri: 'file:///picked.jpg',
    sourceSize: { width, height },
    square: { uri: 'file:///square.jpg', width: 512, height: 512 },
  });

  it('caps the original by its long side', async () => {
    await prepareAvatar(draft(3024, 4032));
    expect(resize).toHaveBeenCalledWith({ height: 1440 });
    await prepareAvatar(draft(4032, 3024));
    expect(resize).toHaveBeenLastCalledWith({ width: 1440 });
  });

  it('never upscales a photo that is already small enough', async () => {
    const prepared = await prepareAvatar(draft(1080, 1440));
    expect(resize).not.toHaveBeenCalled();
    expect(prepared.square.uri).toBe('file:///square.jpg');
  });
});
