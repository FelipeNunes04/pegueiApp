import RNFS from 'react-native-fs';
import { act, renderHook } from '@testing-library/react-native';
import { useCircularBuffer } from '../hooks/useCircularBuffer';
import { useRecordingStore } from '../../../shared/store/recordingStore';
import { circularBufferEvents } from '../native/CircularBufferModule';
import { track } from '../../../analytics';

jest.mock('../native/CircularBufferModule', () => {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  return {
    CircularBufferModule: { playRecordingStopSound: jest.fn(), setBeepVolume: jest.fn() },
    circularBufferEvents: {
      addListener: (name: string, handler: (event: unknown) => void) => {
        listeners[name] = [...(listeners[name] ?? []), handler];
        return { remove: () => { listeners[name] = listeners[name].filter(h => h !== handler); } };
      },
      __emit: (name: string, payload: unknown) => (listeners[name] ?? []).forEach(h => h(payload)),
    },
  };
});

const emit = (payload: unknown) =>
  (circularBufferEvents as unknown as { __emit: (name: string, payload: unknown) => void }).__emit(
    'CircularBufferRecordingFinalized',
    payload,
  );

const savedEvents = () => (track as jest.Mock).mock.calls.filter(([name]) => name === 'video_saved');

// Crashlytics 1.4.0/1.4.1 (Android): with two camera screens mounted, each one
// handled the same finalized recording. The second found no file to rename and
// added a clip that did not exist.
describe('two mounted cameras and one finalized recording', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useRecordingStore.setState({ phase: 'recording', errorMessage: null, noticeMessage: null, clips: [], savedCount: 0 });
  });

  it('saves the clip once, under the path that exists', async () => {
    const moveFile = RNFS.moveFile as jest.Mock;
    moveFile.mockResolvedValueOnce(undefined).mockRejectedValue(new Error('source does not exist'));
    await renderHook(() => useCircularBuffer());
    await renderHook(() => useCircularBuffer());

    await act(async () => {
      emit({ reason: 'stopped', path: '/clips/clip_1.mp4', durationSeconds: 12 });
    });

    const { clips, savedCount } = useRecordingStore.getState();
    expect(moveFile).toHaveBeenCalledTimes(1);
    expect(clips).toHaveLength(1);
    expect(clips[0].path).toMatch(/_d12000\.mp4$/);
    expect(savedCount).toBe(1);
    expect(savedEvents()).toHaveLength(1);
  });

  it('still handles the next recording', async () => {
    (RNFS.moveFile as jest.Mock).mockResolvedValue(undefined);
    await renderHook(() => useCircularBuffer());
    await renderHook(() => useCircularBuffer());

    for (const path of ['/clips/clip_1.mp4', '/clips/clip_2.mp4']) {
      useRecordingStore.setState({ phase: 'recording' });
      await act(async () => {
        emit({ reason: 'stopped', path, durationSeconds: 12 });
      });
    }

    expect(useRecordingStore.getState().clips).toHaveLength(2);
  });
});
