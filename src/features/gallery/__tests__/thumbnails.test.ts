import { Platform } from 'react-native';
import RNFS from 'react-native-fs';
import { createThumbnail } from 'react-native-create-thumbnail';
import { clearClipThumbnailCache, getClipThumbnail, thumbnailCacheName } from '../utils/thumbnails';

const mockedCreateThumbnail = createThumbnail as jest.Mock;

describe('getClipThumbnail', () => {
  beforeEach(() => {
    mockedCreateThumbnail.mockReset();
  });

  it('strips a file:// prefix and re-adds it only on Android', async () => {
    Platform.OS = 'android';
    mockedCreateThumbnail.mockResolvedValue({ path: '/thumb.jpg' });

    await getClipThumbnail('file:///clips/android-clip.mp4');

    expect(mockedCreateThumbnail).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'file:///clips/android-clip.mp4', timeStamp: 0 }),
    );
  });

  it('passes a bare path (no file:// prefix) on iOS', async () => {
    Platform.OS = 'ios';
    mockedCreateThumbnail.mockResolvedValue({ path: '/thumb.jpg' });

    await getClipThumbnail('file:///clips/ios-clip.mp4');

    expect(mockedCreateThumbnail).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/clips/ios-clip.mp4', timeStamp: 0 }),
    );
  });

  it('memoizes by path -- a second call for the same clip does not re-invoke the native extractor', async () => {
    Platform.OS = 'ios';
    mockedCreateThumbnail.mockResolvedValue({ path: '/thumb.jpg' });

    await getClipThumbnail('/clips/cached-clip.mp4');
    await getClipThumbnail('/clips/cached-clip.mp4');

    expect(mockedCreateThumbnail).toHaveBeenCalledTimes(1);
  });

  it('returns null and does not cache on failure, so a retry is possible', async () => {
    mockedCreateThumbnail.mockRejectedValueOnce(
      new Error('no permission to view it'),
    );
    mockedCreateThumbnail.mockResolvedValueOnce({ path: '/thumb.jpg' });

    const first = await getClipThumbnail('/clips/retry-clip.mp4');
    expect(first).toBeNull();

    const second = await getClipThumbnail('/clips/retry-clip.mp4');
    expect(second).toBe('file:///thumb.jpg');
    expect(mockedCreateThumbnail).toHaveBeenCalledTimes(2);
  });

  it('clearClipThumbnailCache forces the next lookup to re-invoke the native extractor', async () => {
    mockedCreateThumbnail.mockResolvedValue({ path: '/thumb.jpg' });

    await getClipThumbnail('/clips/evict-clip.mp4');
    clearClipThumbnailCache('/clips/evict-clip.mp4');
    await getClipThumbnail('/clips/evict-clip.mp4');

    expect(mockedCreateThumbnail).toHaveBeenCalledTimes(2);
  });
});

describe('getClipThumbnail result normalisation', () => {
  beforeEach(() => {
    mockedCreateThumbnail.mockReset();
    Platform.OS = 'ios';
  });

  it('does not double-prefix a thumbnail path that already has a file:// scheme', async () => {
    mockedCreateThumbnail.mockResolvedValue({ path: 'file:///already/prefixed.jpg' });

    await expect(getClipThumbnail('/clips/prefixed-thumb.mp4')).resolves.toBe(
      'file:///already/prefixed.jpg',
    );
  });

  it('shares one in-flight native request between concurrent callers for the same clip', async () => {
    mockedCreateThumbnail.mockResolvedValue({ path: '/thumb.jpg' });

    const [a, b] = await Promise.all([
      getClipThumbnail('/clips/concurrent.mp4'),
      getClipThumbnail('/clips/concurrent.mp4'),
    ]);

    expect(a).toBe('file:///thumb.jpg');
    expect(b).toBe('file:///thumb.jpg');
    expect(mockedCreateThumbnail).toHaveBeenCalledTimes(1);
  });

  it('never asks the native extractor for a file that no longer exists (it crashed Android)', async () => {
    (RNFS.exists as jest.Mock).mockResolvedValueOnce(false);

    await expect(getClipThumbnail('/clips/gone.mp4')).resolves.toBeNull();

    expect(mockedCreateThumbnail).not.toHaveBeenCalled();
  });

  it('asks for a small thumbnail kept in the disk cache under the clip name', async () => {
    Platform.OS = 'ios';
    mockedCreateThumbnail.mockResolvedValue({ path: '/thumb.jpg' });

    await getClipThumbnail('/clips/peguei_2026-12-22 10.00.00.mp4');

    expect(mockedCreateThumbnail).toHaveBeenCalledWith(
      expect.objectContaining({ maxWidth: 360, maxHeight: 360, cacheName: 'peguei_2026-12-22_10_00_00' }),
    );
    expect(thumbnailCacheName('/a/b/clip.v2.mp4')).toBe('clip_v2');
  });

  it('decodes at most two frames at a time', async () => {
    Platform.OS = 'ios';
    let inFlight = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    mockedCreateThumbnail.mockImplementation(() => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      return new Promise(resolve =>
        releases.push(() => {
          inFlight -= 1;
          resolve({ path: '/thumb.jpg' });
        }),
      );
    });

    const all = Promise.all([1, 2, 3, 4, 5].map(n => getClipThumbnail(`/clips/queued-${n}.mp4`)));
    for (let i = 0; i < 5; i++) {
      await new Promise(resolve => setImmediate(resolve));
      releases.shift()?.();
    }
    await all;

    expect(mockedCreateThumbnail).toHaveBeenCalledTimes(5);
    expect(peak).toBe(2);
  });
});
