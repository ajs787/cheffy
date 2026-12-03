// The comment upload body must be something Expo's fetch (the global fetch
// since SDK 58) can encode. Its encoder is exercised here directly.
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';

import { uploadForm } from './media';

jest.mock('@/lib/supabase/client', () => ({ supabase: {} }));
jest.mock('expo-file-system', () => ({
  // Stands in for expo-file-system's File (which implements Blob): a name
  // and type from the path, and the file's bytes.
  File: jest.fn().mockImplementation((uri: string) => {
    const name = uri.split('/').pop() ?? '';
    return {
      name,
      type: name.endsWith('.png') ? 'image/png' : 'image/jpeg',
      bytes: async () => new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
    };
  }),
  Paths: { cache: {} },
}));

// The app runs React Native's FormData with Expo's patch, whose entries()
// yields each [name, value] exactly as appended. Jest's default is Node's,
// which would turn a { uri } object into "[object Object]", so this stands in.
class AppFormData {
  _parts: [string, unknown][] = [];
  append(name: string, value: unknown) {
    this._parts.push([name, value]);
  }
  entries() {
    return this._parts;
  }
}
const realFormData = global.FormData;
beforeAll(() => {
  global.FormData = AppFormData as unknown as typeof FormData;
});
afterAll(() => {
  global.FormData = realFormData;
});

const text = (body: Uint8Array) => new TextDecoder().decode(body);

describe('uploadForm', () => {
  it('builds a body Expo fetch can send, with both files as named parts', async () => {
    const form = uploadForm('id-1', 'photo', 'file:///c/full.jpg', 'file:///c/thumb.jpg');
    const { body } = await convertFormDataAsync(form, 'b');
    const sent = text(body);
    expect(sent).toContain('name="id"\r\n\r\nid-1');
    expect(sent).toContain('name="kind"\r\n\r\nphoto');
    // A filename makes the server see a File (it requires one for both parts).
    expect(sent).toContain('name="full"; filename="full.jpg"\r\ncontent-type: image/jpeg');
    expect(sent).toContain('name="thumb"; filename="thumb.jpg"\r\ncontent-type: image/jpeg');
  });

  it('keeps PNG stickers as PNG', async () => {
    const form = uploadForm('id-2', 'sticker', 'file:///c/a.png', 'file:///c/b.png');
    const sent = text((await convertFormDataAsync(form, 'b')).body);
    expect(sent).toContain('name="kind"\r\n\r\nsticker');
    expect(sent).toContain('filename="a.png"\r\ncontent-type: image/png');
  });

  it('documents the 1.1.x bug: React Native { uri } parts are refused before sending', async () => {
    const form = new FormData();
    form.append('full', { uri: 'file:///c/full.jpg', name: 'full.jpg', type: 'image/jpeg' } as unknown as Blob);
    await expect(convertFormDataAsync(form, 'b')).rejects.toThrow('Unsupported FormDataPart implementation');
  });
});

describe('uploadMedia without a server response', () => {
  it('rethrows the cause, so a timeout is shown as a timeout', async () => {
    jest.resetModules();
    const { TimeoutError } = jest.requireActual('@/lib/supabase/fetchWithTimeout');
    const cause = new TimeoutError();
    const wrapped = Object.assign(new Error('Failed to send a request to the Edge Function'), {
      name: 'FunctionsFetchError',
      context: cause,
    });
    jest.doMock('@/lib/supabase/client', () => ({
      supabase: { functions: { invoke: jest.fn().mockResolvedValue({ data: null, error: wrapped }) } },
    }));
    jest.doMock('expo-image-manipulator', () => ({
      SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
      ImageManipulator: {
        manipulate: () => ({
          resize: jest.fn(),
          renderAsync: async () => ({
            width: 10,
            height: 10,
            saveAsync: async () => ({ uri: 'file:///c/x.jpg', width: 10, height: 10 }),
          }),
        }),
      },
    }));
    const { uploadMedia } = jest.requireActual('./media');
    const { classifyError } = jest.requireActual('@/lib/errors');
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const failure = await uploadMedia('id-3', { kind: 'photo', uri: 'file:///c/p.jpg', width: 10, height: 10 }).catch(
      (e: unknown) => e,
    );
    expect(failure).toBe(cause);
    expect(classifyError(failure)).toBe('timeout');
  });
});
