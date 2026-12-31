import { useEffect } from 'react';
import { Platform } from 'react-native';
import RNFS from 'react-native-fs';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { resetNotificationPermissionRequestForTests, useCircularBuffer } from '../hooks/useCircularBuffer';
import { useCameraStore } from '../store/cameraStore';
import { useRecordingStore } from '../../../shared/store/recordingStore';
import { useSettingsStore, DEFAULT_SETTINGS } from '../../settings/store/settingsStore';
import { CircularBufferModule, circularBufferEvents } from '../native/CircularBufferModule';
import { track } from '../../../analytics';

const mockedTrack = track as jest.Mock;

jest.mock('../native/CircularBufferModule', () => {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  return {
    CircularBufferModule: {
      startBuffering: jest.fn().mockResolvedValue(undefined),
      stopBuffering: jest.fn().mockResolvedValue(undefined),
      startManualRecording: jest.fn().mockResolvedValue(undefined),
      stopManualRecording: jest.fn().mockResolvedValue({ path: '/clips/clip_1.mp4', durationSeconds: 12 }),
      setBeepVolume: jest.fn(),
      playRecordingStartSound: jest.fn(),
      playRecordingStopSound: jest.fn(),
      isBuffering: jest.fn().mockResolvedValue(true),
      // Empty/unknown by default -- resolveSupportedQuality/Fps treat this as
      // "couldn't determine, don't restrict anything", so existing tests
      // that don't care about device capabilities see unchanged behavior.
      getCaptureCapabilities: jest.fn().mockResolvedValue({ supportedQualities: [], fpsByQuality: {} }),
    },
    circularBufferEvents: {
      addListener: jest.fn((eventName: string, handler: (event: unknown) => void) => {
        listeners[eventName] = listeners[eventName] ?? [];
        listeners[eventName].push(handler);
        return {
          remove: jest.fn(() => {
            listeners[eventName] = listeners[eventName].filter(h => h !== handler);
          }),
        };
      }),
      __emit: (eventName: string, payload: unknown) => {
        (listeners[eventName] ?? []).forEach(handler => handler(payload));
      },
    },
  };
});

const mockedModule = CircularBufferModule as jest.Mocked<typeof CircularBufferModule>;

const emit = (eventName: string, payload: unknown) =>
  (circularBufferEvents as unknown as { __emit: (name: string, payload: unknown) => void }).__emit(eventName, payload);

const nextMacrotask = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

// CameraScreen's effect, verbatim: this is the pairing that overlaps stop() and start().
function useBufferLifecycle() {
  const buffer = useCircularBuffer();
  const { start, stop } = buffer;
  useEffect(() => {
    start();
    return () => {
      stop();
    };
  }, [start, stop]);
  return buffer;
}

describe('useCircularBuffer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useRecordingStore.setState({ phase: 'idle', errorMessage: null, noticeMessage: null, clips: [], bufferHealth: 'healthy' });
    resetNotificationPermissionRequestForTests();
    useSettingsStore.setState(DEFAULT_SETTINGS);
    useCameraStore.getState().reset();
    mockedModule.getCaptureCapabilities.mockResolvedValue({ supportedQualities: [], fpsByQuality: {} });
    Platform.OS = 'ios';
  });

  it('start() makes the zoom be applied again, since native reopens at 1x', async () => {
    useCameraStore.setState({ minZoom: 0.5, maxZoom: 4, zoomFactor: 0.5 });
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });

    expect(useCameraStore.getState()).toMatchObject({ minZoom: null, maxZoom: null, zoomFactor: 0.5 });
  });

  it('start() moves phase to "buffering" on success', async () => {
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });

    expect(mockedModule.startBuffering).toHaveBeenCalled();
    expect(useRecordingStore.getState().phase).toBe('buffering');
  });

  it('start() sends the current bufferSeconds/quality/fps settings to the native module', async () => {
    useSettingsStore.setState({ bufferSeconds: 45, videoQuality: '4k', fps: 60 });
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });

    expect(mockedModule.startBuffering).toHaveBeenCalledWith({
      bufferSeconds: 45,
      width: 3840,
      height: 2160,
      fps: 60,
      ultraWide: true,
    });
  });

  // Covers the "verify the device actually records 4K/60fps before
  // offering it" request: a persisted setting the current device can't
  // deliver (e.g. restored from a more capable phone's backup) must not
  // reach the native buffer as-is -- start() falls back to the nearest
  // supported option instead, and corrects settingsStore to match.
  it('falls back to the nearest supported quality when the device does not support the requested one', async () => {
    useSettingsStore.setState({ videoQuality: '4k', fps: 30 });
    mockedModule.getCaptureCapabilities.mockResolvedValue({
      supportedQualities: ['720p', '1080p'],
      fpsByQuality: { '720p': [24, 30], '1080p': [24, 30] },
    });
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });

    expect(mockedModule.startBuffering).toHaveBeenCalledWith(
      expect.objectContaining({ width: 1920, height: 1080, fps: 30 }),
    );
    expect(useSettingsStore.getState().videoQuality).toBe('1080p');
  });

  it('falls back to the nearest supported fps when the device does not support the requested one at this quality', async () => {
    useSettingsStore.setState({ videoQuality: '4k', fps: 60 });
    mockedModule.getCaptureCapabilities.mockResolvedValue({
      supportedQualities: ['4k'],
      fpsByQuality: { '4k': [24, 30] },
    });
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });

    expect(mockedModule.startBuffering).toHaveBeenCalledWith(
      expect.objectContaining({ width: 3840, height: 2160, fps: 30 }),
    );
    expect(useSettingsStore.getState().fps).toBe(30);
  });

  // Regression test for the bug where changing a setting (buffer/quality/
  // fps) on SettingsScreen while CameraScreen stayed mounted underneath had
  // no effect on the running native buffer: CameraScreen's effect depends on
  // [start, stop], so it only re-runs (and reconfigures the buffer) if this
  // hook hands back new start/stop function identities whenever the
  // underlying settings change -- if start/stop were memoized without these
  // dependencies (e.g. reverted to []), this test would fail even though
  // useCircularBuffer's own start() call still reads current settings.
  it('hands back a new start/stop identity whenever bufferSeconds, videoQuality or fps changes', async () => {
    const { result } = await renderHook(() => useCircularBuffer());
    const initialStart = result.current.start;
    const initialStop = result.current.stop;

    await act(async () => {
      useSettingsStore.getState().setBufferSeconds(45);
    });
    expect(result.current.start).not.toBe(initialStart);
    const afterBufferChange = result.current.start;

    await act(async () => {
      useSettingsStore.getState().setVideoQuality('4k');
    });
    expect(result.current.start).not.toBe(afterBufferChange);
    const afterQualityChange = result.current.start;

    await act(async () => {
      useSettingsStore.getState().setFps(60);
    });
    expect(result.current.start).not.toBe(afterQualityChange);

    // stop() has no settings in its own deps, so its identity is expected to
    // stay stable across all of the above -- only start() needs to change.
    expect(result.current.stop).toBe(initialStop);
  });

  it('start() surfaces a native rejection as an error instead of throwing', async () => {
    mockedModule.startBuffering.mockRejectedValueOnce(new Error('Câmera indisponível'));
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });

    expect(useRecordingStore.getState().errorMessage).toBe('Não foi possível ligar a câmera. Feche e abra o Peguei de novo.');
  });

  it('startRecording() moves phase to "recording" on success', async () => {
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.startRecording();
    });

    expect(mockedModule.startManualRecording).toHaveBeenCalled();
    expect(useRecordingStore.getState().phase).toBe('recording');
  });

  it('startRecording() plays the start sound on both Android and iOS', async () => {
    Platform.OS = 'android';
    const { result: androidResult } = await renderHook(() => useCircularBuffer());
    await act(async () => {
      await androidResult.current.startRecording();
    });
    expect(mockedModule.playRecordingStartSound).toHaveBeenCalled();

    jest.clearAllMocks();
    Platform.OS = 'ios';
    const { result: iosResult } = await renderHook(() => useCircularBuffer());
    await act(async () => {
      await iosResult.current.startRecording();
    });
    expect(mockedModule.playRecordingStartSound).toHaveBeenCalled();
  });

  it('startRecording() surfaces a native rejection as an error instead of throwing', async () => {
    mockedModule.startManualRecording.mockRejectedValueOnce(new Error('O buffer não está ativo.'));
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.startRecording();
    });

    expect(useRecordingStore.getState().errorMessage).toBe('Não foi possível começar a gravar. Tente de novo.');
  });

  it('stopRecording() adds the saved clip to the store, renamed to embed its real duration', async () => {
    const { result } = await renderHook(() => useCircularBuffer());

    let clip;
    await act(async () => {
      clip = await result.current.stopRecording();
    });

    expect(mockedModule.stopManualRecording).toHaveBeenCalled();
    expect(clip).toMatchObject({ path: expect.stringMatching(/^\/clips\/clip_\d+_d12000\.mp4$/), durationSeconds: 12, triggeredBy: 'manual' });
    expect(useRecordingStore.getState().clips[0]).toMatchObject({ durationSeconds: 12, triggeredBy: 'manual' });
    expect(useRecordingStore.getState().phase).toBe('buffering');
  });

  it('stopRecording() plays the stop sound on both Android and iOS', async () => {
    Platform.OS = 'android';
    const { result: androidResult } = await renderHook(() => useCircularBuffer());
    await act(async () => {
      await androidResult.current.stopRecording();
    });
    expect(mockedModule.playRecordingStopSound).toHaveBeenCalled();

    jest.clearAllMocks();
    Platform.OS = 'ios';
    const { result: iosResult } = await renderHook(() => useCircularBuffer());
    await act(async () => {
      await iosResult.current.stopRecording();
    });
    expect(mockedModule.playRecordingStopSound).toHaveBeenCalled();
  });

  it('stopRecording() surfaces a rejection as an error and returns null', async () => {
    mockedModule.stopManualRecording.mockRejectedValueOnce(new Error('Armazenamento insuficiente'));
    const { result } = await renderHook(() => useCircularBuffer());

    let clip;
    await act(async () => {
      clip = await result.current.stopRecording();
    });

    expect(clip).toBeNull();
    expect(useRecordingStore.getState().errorMessage).toBe('Não foi possível salvar o vídeo. Tente de novo.');
  });

  it('routes an async CircularBufferError device event (e.g. camera busy) into the error banner', async () => {
    await renderHook(() => useCircularBuffer());

    await act(async () => {
      (circularBufferEvents as unknown as { __emit: Function }).__emit('CircularBufferError', {
        code: 'CAMERA_BUSY',
        message: 'Câmera ocupada por outro app.',
      });
    });

    await waitFor(() => expect(useRecordingStore.getState().errorMessage).toBe('Não foi possível ligar a câmera. Feche e abra o Peguei de novo.'));
  });

  it('keeps the "error" phase when the setup-failure event beats startBuffering()\'s resolution', async () => {
    // Native arms the session and resolves right away; a setup failure (no
    // back camera, camera busy) is emitted separately and can reach JS first.
    mockedModule.startBuffering.mockImplementationOnce(async () => {
      (circularBufferEvents as unknown as { __emit: Function }).__emit('CircularBufferError', {
        code: 'ENCODER_INIT_FAILED',
        message: 'Nenhuma câmera traseira disponível.',
      });
    });
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });

    expect(useRecordingStore.getState().phase).toBe('error');
    expect(useRecordingStore.getState().errorMessage).toBe('Não foi possível ligar a câmera. Feche e abra o Peguei de novo.');
  });

  it('stop() resets phase to "idle"', async () => {
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });
    await act(async () => {
      await result.current.stop();
    });

    expect(useRecordingStore.getState().phase).toBe('idle');
  });

  it('routes CircularBufferHealth transitions into recordingStore.bufferHealth', async () => {
    await renderHook(() => useCircularBuffer());

    await act(async () => {
      (circularBufferEvents as unknown as { __emit: Function }).__emit('CircularBufferHealth', {
        state: 'throttled',
        reason: 'thermal-serious',
      });
    });
    expect(useRecordingStore.getState().bufferHealth).toBe('throttled');

    await act(async () => {
      (circularBufferEvents as unknown as { __emit: Function }).__emit('CircularBufferHealth', { state: 'healthy' });
    });
    expect(useRecordingStore.getState().bufferHealth).toBe('healthy');
  });

  // A fresh (or stopped) pipeline must not keep showing a stale warning
  // from the previous run -- health events only arrive on transitions.
  it('start() and stop() reset bufferHealth to "healthy"', async () => {
    const { result } = await renderHook(() => useCircularBuffer());

    useRecordingStore.setState({ bufferHealth: 'interrupted' });
    await act(async () => {
      await result.current.start();
    });
    expect(useRecordingStore.getState().bufferHealth).toBe('healthy');

    useRecordingStore.setState({ bufferHealth: 'recovering' });
    await act(async () => {
      await result.current.stop();
    });
    expect(useRecordingStore.getState().bufferHealth).toBe('healthy');
  });

  it('Android: CircularBufferStoppedExternally (notification "Parar") resets phase to idle', async () => {
    Platform.OS = 'android';
    const { result } = await renderHook(() => useCircularBuffer());
    await act(async () => {
      await result.current.start();
    });

    await act(async () => {
      (circularBufferEvents as unknown as { __emit: Function }).__emit('CircularBufferStoppedExternally', {});
    });

    expect(useRecordingStore.getState().phase).toBe('idle');
    expect(useRecordingStore.getState().noticeMessage).toBeNull();
  });

  it('Android: says why when the background guard stopped an idle buffer', async () => {
    Platform.OS = 'android';
    const { result } = await renderHook(() => useCircularBuffer());
    await act(async () => {
      await result.current.start();
    });

    await act(async () => {
      (circularBufferEvents as unknown as { __emit: Function }).__emit('CircularBufferStoppedExternally', {
        reason: 'bateria_baixa',
      });
    });

    expect(useRecordingStore.getState().phase).toBe('idle');
    expect(useRecordingStore.getState().noticeMessage).toMatch(/Bateria baixa/);
  });

  describe('restart on return to foreground', () => {
    const { AppState } = require('react-native');
    let handler: ((state: string) => void) | undefined;

    beforeEach(() => {
      handler = undefined;
      Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
      jest.spyOn(AppState, 'addEventListener').mockImplementation((...args: unknown[]) => {
        handler = args[1] as (state: string) => void;
        return { remove: jest.fn() };
      });
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('restarts the buffer when it died while backgrounded', async () => {
      await renderHook(() => useCircularBuffer());
      mockedModule.isBuffering.mockResolvedValueOnce(false);

      await act(async () => {
        handler?.('background');
      });
      expect(mockedModule.isBuffering).not.toHaveBeenCalled();
      await act(async () => {
        handler?.('active');
      });

      await waitFor(() => expect(mockedModule.startBuffering).toHaveBeenCalledTimes(1));
    });

    it('waits for the camera to be in front again when the return lands on Gallery', async () => {
      const { rerender } = await renderHook(({ focused }: { focused: boolean }) => useCircularBuffer(focused), {
        initialProps: { focused: false },
      });
      await act(async () => {
        handler?.('background');
      });
      await act(async () => {
        handler?.('active');
      });
      expect(mockedModule.startBuffering).not.toHaveBeenCalled();

      mockedModule.isBuffering.mockResolvedValueOnce(false);
      jest.useFakeTimers();
      try {
        await rerender({ focused: true });
        // The preview is reopening the camera on its own: give it time first.
        expect(mockedModule.startBuffering).not.toHaveBeenCalled();
        await act(async () => {
          await jest.advanceTimersByTimeAsync(2000);
        });
        expect(mockedModule.startBuffering).toHaveBeenCalledTimes(1);
      } finally {
        jest.useRealTimers();
      }
    });

    // iOS Control Center / call alert: active -> inactive -> active with the
    // app never leaving the screen. Must not undo the idle auto-stop.
    it('does not restart a stopped buffer on inactive -> active', async () => {
      await renderHook(() => useCircularBuffer());
      mockedModule.isBuffering.mockResolvedValue(false);

      try {
        await act(async () => {
          handler?.('inactive');
        });
        await act(async () => {
          handler?.('active');
        });

        expect(mockedModule.isBuffering).not.toHaveBeenCalled();
        expect(mockedModule.startBuffering).not.toHaveBeenCalled();
      } finally {
        mockedModule.isBuffering.mockResolvedValue(true);
      }
    });

    it('still restarts when the return from background passes through inactive', async () => {
      await renderHook(() => useCircularBuffer());
      mockedModule.isBuffering.mockResolvedValueOnce(false);

      for (const state of ['inactive', 'background', 'inactive', 'active']) {
        await act(async () => {
          handler?.(state);
        });
      }

      await waitFor(() => expect(mockedModule.startBuffering).toHaveBeenCalledTimes(1));
    });

    it('only counts one background trip per return', async () => {
      await renderHook(() => useCircularBuffer());

      for (const state of ['background', 'active', 'inactive', 'active']) {
        await act(async () => {
          handler?.(state);
        });
      }

      expect(mockedModule.isBuffering).toHaveBeenCalledTimes(1);
    });

    it('treats a launch straight into the background as a background trip', async () => {
      Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true });
      await renderHook(() => useCircularBuffer());

      await act(async () => {
        handler?.('active');
      });

      expect(mockedModule.isBuffering).toHaveBeenCalledTimes(1);
    });

    it('keeps "buffering" through a background round trip with a live buffer', async () => {
      const { result } = await renderHook(() => useCircularBuffer());
      await act(async () => {
        await result.current.start();
      });

      for (const state of ['inactive', 'background', 'active']) {
        await act(async () => {
          handler?.(state);
        });
      }

      expect(useRecordingStore.getState().phase).toBe('buffering');
    });

    it('swallows an isBuffering() rejection', async () => {
      await renderHook(() => useCircularBuffer());
      mockedModule.isBuffering.mockRejectedValueOnce(new Error('bridge gone'));

      await act(async () => {
        handler?.('background');
      });
      await act(async () => {
        handler?.('active');
      });

      expect(mockedModule.startBuffering).not.toHaveBeenCalled();
    });

    it('leaves a still-alive buffer alone', async () => {
      await renderHook(() => useCircularBuffer());
      mockedModule.isBuffering.mockResolvedValueOnce(true);

      await act(async () => {
        handler?.('background');
      });
      await act(async () => {
        handler?.('active');
      });

      expect(mockedModule.isBuffering).toHaveBeenCalled();
      expect(mockedModule.startBuffering).not.toHaveBeenCalled();
    });
  });

  it('startRecording() retries after E_NOT_BUFFERING once the buffer reports ready', async () => {
    jest.useFakeTimers();
    try {
      mockedModule.startManualRecording.mockRejectedValueOnce(Object.assign(new Error('not buffering'), { code: 'E_NOT_BUFFERING' }));
      mockedModule.isBuffering.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      const { result } = await renderHook(() => useCircularBuffer());

      let pending: Promise<void> | undefined;
      await act(async () => {
        pending = result.current.startRecording();
      });
      for (let i = 0; i < 3; i++) {
        await act(async () => {
          jest.advanceTimersByTime(300);
        });
      }
      await act(async () => {
        await pending;
      });

      expect(mockedModule.startManualRecording).toHaveBeenCalledTimes(2);
      expect(useRecordingStore.getState().phase).toBe('recording');
    } finally {
      jest.useRealTimers();
    }
  });

  it('start() asks for the notification permission on Android (best-effort)', async () => {
    Platform.OS = 'android';
    const { requestNotifications } = require('react-native-permissions');
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });

    expect(requestNotifications).toHaveBeenCalled();
  });

  it('Android, first start: waits for the notification answer before starting the buffer', async () => {
    Platform.OS = 'android';
    const { requestNotifications } = require('react-native-permissions');
    let answer: (value: unknown) => void = () => undefined;
    requestNotifications.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    const { result } = await renderHook(() => useCircularBuffer());

    let started: Promise<void> = Promise.resolve();
    await act(async () => {
      started = result.current.start();
    });
    // The prompt is open: the foreground service (and its notification) must not start yet.
    expect(mockedModule.startBuffering).not.toHaveBeenCalled();

    await act(async () => {
      answer({ status: 'denied', settings: {} });
      await started;
    });
    // Denied or not, recording starts once the user answered.
    expect(mockedModule.startBuffering).toHaveBeenCalled();
  });

  it('Android, first start: starts the buffer anyway when the notification prompt never answers', async () => {
    jest.useFakeTimers();
    try {
      Platform.OS = 'android';
      const { requestNotifications } = require('react-native-permissions');
      requestNotifications.mockImplementationOnce(() => new Promise(() => undefined));
      const { result } = await renderHook(() => useCircularBuffer());

      let started: Promise<void> = Promise.resolve();
      await act(async () => {
        started = result.current.start();
      });
      expect(mockedModule.startBuffering).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(10_000);
        await started;
      });
      expect(mockedModule.startBuffering).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks for the notification permission only once per session, across restarts and remounts', async () => {
    Platform.OS = 'android';
    const { requestNotifications } = require('react-native-permissions');
    const first = await renderHook(() => useCircularBuffer());
    await act(async () => {
      await first.result.current.start();
    });
    await act(async () => {
      await first.result.current.start();
    });
    await first.unmount();

    const second = await renderHook(() => useCircularBuffer());
    await act(async () => {
      await second.result.current.start();
    });

    expect(requestNotifications).toHaveBeenCalledTimes(1);
  });

  it('never asks for the notification permission on iOS', async () => {
    const { requestNotifications } = require('react-native-permissions');
    const { result } = await renderHook(() => useCircularBuffer());

    await act(async () => {
      await result.current.start();
    });

    expect(requestNotifications).not.toHaveBeenCalled();
  });

  describe('stop/start ordering', () => {
    // The real bridge: stop resolves after a native round-trip, well after
    // start() got through its cached capabilities on a microtask.
    beforeEach(() => {
      mockedModule.startBuffering.mockImplementation(() => new Promise(resolve => setTimeout(resolve, 5)));
      mockedModule.stopBuffering.mockImplementation(() => new Promise(resolve => setTimeout(resolve, 1)));
    });

    afterEach(() => {
      mockedModule.startBuffering.mockReset();
      mockedModule.startBuffering.mockResolvedValue(undefined);
      mockedModule.stopBuffering.mockReset();
      mockedModule.stopBuffering.mockResolvedValue(undefined);
    });

    async function settle() {
      await act(async () => {
        await nextMacrotask(50);
      });
    }

    it('stays "buffering" when a settings change restarts the buffer', async () => {
      await renderHook(() => useBufferLifecycle());
      await settle();
      expect(useRecordingStore.getState().phase).toBe('buffering');

      await act(async () => {
        useSettingsStore.setState({ bufferSeconds: DEFAULT_SETTINGS.bufferSeconds + 15 });
      });
      await settle();

      expect(mockedModule.stopBuffering).toHaveBeenCalledTimes(1);
      expect(mockedModule.startBuffering).toHaveBeenCalledTimes(2);
      expect(mockedModule.startBuffering).toHaveBeenLastCalledWith(
        expect.objectContaining({ bufferSeconds: DEFAULT_SETTINGS.bufferSeconds + 15 }),
      );
      expect(useRecordingStore.getState().phase).toBe('buffering');
    });

    it('stays "buffering" on a first start whose saved quality/fps gets clamped', async () => {
      useSettingsStore.setState({ videoQuality: '4k', fps: 60 });
      mockedModule.getCaptureCapabilities.mockResolvedValue({
        supportedQualities: ['1080p'],
        fpsByQuality: { '1080p': [30] },
      });

      await renderHook(() => useBufferLifecycle());
      await settle();

      expect(useSettingsStore.getState().videoQuality).toBe('1080p');
      expect(useSettingsStore.getState().fps).toBe(30);
      expect(useRecordingStore.getState().phase).toBe('buffering');
    });

    it('stop() still lands on "idle" when no later start() began', async () => {
      const { result } = await renderHook(() => useBufferLifecycle());
      await settle();

      await act(async () => {
        await result.current.stop();
      });

      expect(useRecordingStore.getState().phase).toBe('idle');
    });

    it('a start() right after stop() (Retomar) wins regardless of who resolves first', async () => {
      const { result } = await renderHook(() => useBufferLifecycle());
      await settle();

      await act(async () => {
        const stopping = result.current.stop();
        const starting = result.current.start();
        await Promise.all([stopping, starting]);
      });

      expect(useRecordingStore.getState().phase).toBe('buffering');
    });

    it('stop() resets to idle and rethrows when the native call rejects', async () => {
      const { result } = await renderHook(() => useCircularBuffer());
      mockedModule.stopBuffering.mockRejectedValueOnce(new Error('stop failed'));
      await act(async () => {
        useRecordingStore.setState({ phase: 'buffering' });
      });

      await act(async () => {
        await expect(result.current.stop()).rejects.toThrow('stop failed');
      });

      expect(useRecordingStore.getState().phase).toBe('idle');
    });

    it('a stop() during start() keeps the superseded start from reaching native', async () => {
      const { result } = await renderHook(() => useCircularBuffer());

      await act(async () => {
        const starting = result.current.start();
        const stopping = result.current.stop();
        await Promise.all([starting, stopping]);
      });

      expect(mockedModule.startBuffering).not.toHaveBeenCalled();
      expect(useRecordingStore.getState().phase).toBe('idle');
    });

    it('ignores a rejection from a superseded start()', async () => {
      const { result } = await renderHook(() => useCircularBuffer());
      mockedModule.startBuffering.mockImplementationOnce(
        () => new Promise((_, reject) => setTimeout(() => reject(new Error('Já está em execução')), 5)),
      );

      await act(async () => {
        const superseded = result.current.start();
        await nextMacrotask(1);
        await Promise.all([superseded, result.current.start()]);
      });

      expect(useRecordingStore.getState().errorMessage).toBeNull();
      expect(useRecordingStore.getState().phase).toBe('buffering');
    });

    it('still surfaces a rejection from the current start()', async () => {
      const { result } = await renderHook(() => useCircularBuffer());
      mockedModule.startBuffering.mockRejectedValueOnce('not an Error');

      await act(async () => {
        await result.current.start();
      });

      expect(useRecordingStore.getState().errorMessage).toBe('Não foi possível ligar a câmera. Feche e abra o Peguei de novo.');
    });
  });

  describe('CircularBufferRecordingFinalized', () => {
    const REASONS = [
      ['memoryLimit', 'buffering', 'Gravação encerrada: a memória do celular encheu.'],
      ['recovery', 'buffering', 'Gravação encerrada: a câmera foi reiniciada.'],
      ['stopped', 'idle', 'Gravação encerrada: a câmera foi desligada.'],
    ] as const;

    async function recording() {
      const hook = await renderHook(() => useCircularBuffer());
      await act(async () => {
        await hook.result.current.start();
      });
      await act(async () => {
        await hook.result.current.startRecording();
      });
      expect(useRecordingStore.getState().phase).toBe('recording');
      return hook;
    }

    async function finalize(payload: unknown) {
      await act(async () => {
        emit('CircularBufferRecordingFinalized', payload);
      });
    }

    it.each(REASONS)('%s with a saved clip completes like a normal save', async (reason, phase, why) => {
      await recording();

      await finalize({ reason, path: '/clips/clip_9.mp4', durationSeconds: 7 });

      const state = useRecordingStore.getState();
      expect(state.phase).toBe(phase);
      expect(state.errorMessage).toBeNull();
      expect(state.noticeMessage).toBe(`${why} O vídeo foi salvo.`);
      expect(state.clips).toHaveLength(1);
      expect(state.clips[0]).toMatchObject({
        path: expect.stringMatching(/^\/clips\/clip_\d+_d7000\.mp4$/),
        durationSeconds: 7,
        triggeredBy: 'manual',
      });
      expect(RNFS.moveFile).toHaveBeenCalled();
      expect(mockedModule.playRecordingStopSound).toHaveBeenCalledTimes(1);
    });

    it.each(REASONS)('%s with an error shows it and leaves the recording phase', async (reason, phase, why) => {
      await recording();

      await finalize({ reason, error: 'writer failed' });

      const state = useRecordingStore.getState();
      expect(state.phase).toBe(phase);
      expect(state.errorMessage).toBe(`${why} Não foi possível salvar o vídeo.`);
      expect(state.noticeMessage).toBeNull();
      expect(state.clips).toHaveLength(0);
    });

    it('is ignored when not recording', async () => {
      const { result } = await renderHook(() => useCircularBuffer());
      await act(async () => {
        await result.current.start();
      });

      await finalize({ reason: 'memoryLimit', path: '/clips/clip_9.mp4', durationSeconds: 7 });

      const state = useRecordingStore.getState();
      expect(state.phase).toBe('buffering');
      expect(state.noticeMessage).toBeNull();
      expect(state.clips).toHaveLength(0);
      expect(mockedModule.playRecordingStopSound).not.toHaveBeenCalled();
    });

    it('is ignored once the recording was already saved through stopRecording()', async () => {
      const { result } = await recording();
      await act(async () => {
        await result.current.stopRecording();
      });

      await finalize({ reason: 'stopped', path: '/clips/clip_1.mp4', durationSeconds: 12 });

      expect(useRecordingStore.getState().clips).toHaveLength(1);
      expect(useRecordingStore.getState().phase).toBe('buffering');
    });

    it('handles a recording phase left over from a previous hook instance', async () => {
      await renderHook(() => useCircularBuffer());
      await act(async () => {
        useRecordingStore.setState({ phase: 'recording' });
      });

      await finalize({ reason: 'recovery', path: '/clips/clip_9.mp4', durationSeconds: 7 });

      expect(useRecordingStore.getState().phase).toBe('buffering');
      expect(useRecordingStore.getState().clips).toHaveLength(1);
    });

    // Restart on a config change while recording: the new start() has already
    // put the phase on 'buffering' when 'stopped' arrives. Forcing 'idle'
    // here would bring back the "Parado" bug.
    it('does not knock a restarted buffer back to idle', async () => {
      await recording();
      await act(async () => {
        useRecordingStore.setState({ phase: 'buffering' });
      });

      await finalize({ reason: 'stopped', path: '/clips/clip_9.mp4', durationSeconds: 7 });

      expect(useRecordingStore.getState().phase).toBe('buffering');
      expect(useRecordingStore.getState().clips).toHaveLength(1);
    });

    it('does not knock a restarted buffer back to idle on an error either', async () => {
      await recording();
      await act(async () => {
        useRecordingStore.setState({ phase: 'buffering' });
      });

      await finalize({ reason: 'stopped', error: 'writer failed' });

      expect(useRecordingStore.getState().phase).toBe('buffering');
      expect(useRecordingStore.getState().errorMessage).toContain('Não foi possível salvar');
    });

    it('treats a payload with neither path nor error as a failed save', async () => {
      await recording();

      await finalize({ reason: 'recovery' });

      expect(useRecordingStore.getState().errorMessage).toBe(
        'Gravação encerrada: a câmera foi reiniciada. Não foi possível salvar o vídeo.',
      );
    });

    it('falls back to a generic message for a reason this JS does not know yet', async () => {
      await recording();

      await finalize({ reason: 'somethingNew', path: '/clips/clip_9.mp4', durationSeconds: 7 });

      expect(useRecordingStore.getState().noticeMessage).toBe('Gravação encerrada. O vídeo foi salvo.');
    });

    it('keeps the native filename when the payload has no duration', async () => {
      await recording();
      (RNFS.moveFile as jest.Mock).mockClear();

      await finalize({ reason: 'recovery', path: '/clips/clip_9.mp4' });

      expect(RNFS.moveFile).not.toHaveBeenCalled();
      expect(useRecordingStore.getState().clips[0]).toMatchObject({ path: '/clips/clip_9.mp4', durationSeconds: 0 });
    });

    it('keeps the clip under its native path when the rename fails', async () => {
      await recording();
      (RNFS.moveFile as jest.Mock).mockRejectedValueOnce(new Error('rename failed'));

      await finalize({ reason: 'recovery', path: '/clips/clip_9.mp4', durationSeconds: 7 });

      expect(useRecordingStore.getState().clips[0].path).toBe('/clips/clip_9.mp4');
    });

    it('does not touch the store when the screen unmounts during the rename', async () => {
      const { unmount } = await recording();
      let finishRename: () => void = () => undefined;
      (RNFS.moveFile as jest.Mock).mockImplementationOnce(
        () => new Promise<void>(resolve => { finishRename = resolve; }),
      );

      await finalize({ reason: 'recovery', path: '/clips/clip_9.mp4', durationSeconds: 7 });
      await unmount();
      await act(async () => {
        finishRename();
      });

      expect(useRecordingStore.getState().clips).toHaveLength(0);
    });

    describe('a stopManualRecording() rejected with "no recording in progress"', () => {
      const noRecording = () => Object.assign(new Error('Nenhuma gravação em andamento.'), { code: 'E_SAVE_FAILED' });

      // The event never comes: the screen must not stay on "Salvando..." forever.
      async function stopAndWaitForTheEvent(result: { current: ReturnType<typeof useCircularBuffer> }) {
        jest.useFakeTimers();
        try {
          await act(async () => {
            await result.current.stopRecording();
          });
          expect(useRecordingStore.getState().phase).toBe('saving');
          await act(async () => {
            await jest.advanceTimersByTimeAsync(20000);
          });
        } finally {
          jest.useRealTimers();
        }
      }

      it('shows no error when the event arrived first', async () => {
        const { result } = await recording();
        await finalize({ reason: 'memoryLimit', path: '/clips/clip_9.mp4', durationSeconds: 7 });
        mockedModule.stopManualRecording.mockRejectedValueOnce(noRecording());

        let clip;
        await act(async () => {
          clip = await result.current.stopRecording();
        });

        expect(clip).toBeNull();
        expect(useRecordingStore.getState().errorMessage).toBeNull();
        expect(useRecordingStore.getState().phase).toBe('buffering');
      });

      it('shows no error and still takes a late event when the rejection arrived first', async () => {
        const { result } = await recording();
        mockedModule.stopManualRecording.mockRejectedValueOnce(noRecording());

        await act(async () => {
          await result.current.stopRecording();
        });
        expect(useRecordingStore.getState().errorMessage).toBeNull();
        // Not 'buffering' yet: a new recording would be ended by this one's event.
        expect(useRecordingStore.getState().phase).toBe('saving');

        await finalize({ reason: 'memoryLimit', path: '/clips/clip_9.mp4', durationSeconds: 7 });

        expect(useRecordingStore.getState().phase).toBe('buffering');
        expect(useRecordingStore.getState().clips).toHaveLength(1);
        expect(useRecordingStore.getState().noticeMessage).toContain('O vídeo foi salvo.');
      });

      it('the fallback of one recording never ends the save of the next', async () => {
        const { result } = await recording();
        mockedModule.stopManualRecording.mockRejectedValueOnce(noRecording());
        jest.useFakeTimers();
        try {
          await act(async () => {
            await result.current.stopRecording();
          });
          await finalize({ reason: 'memoryLimit', path: '/clips/clip_9.mp4', durationSeconds: 7 });
          await act(async () => {
            useRecordingStore.setState({ phase: 'saving' });
            await jest.advanceTimersByTimeAsync(20000);
          });
        } finally {
          jest.useRealTimers();
        }

        expect(useRecordingStore.getState().phase).toBe('saving');
      });

      it('lands on idle when the buffer turned out to be stopped too', async () => {
        const { result } = await recording();
        mockedModule.stopManualRecording.mockRejectedValueOnce(noRecording());
        mockedModule.isBuffering.mockResolvedValueOnce(false);

        await stopAndWaitForTheEvent(result);

        expect(useRecordingStore.getState().phase).toBe('idle');
      });

      it('assumes the buffer is alive when isBuffering() itself fails', async () => {
        const { result } = await recording();
        mockedModule.stopManualRecording.mockRejectedValueOnce(new Error('no recording in progress'));
        mockedModule.isBuffering.mockRejectedValueOnce(new Error('bridge gone'));

        await stopAndWaitForTheEvent(result);

        expect(useRecordingStore.getState().errorMessage).toBeNull();
        expect(useRecordingStore.getState().phase).toBe('buffering');
      });

      it('does not move the phase if the event settled it during the isBuffering() check', async () => {
        const { result } = await recording();
        mockedModule.stopManualRecording.mockRejectedValueOnce(noRecording());
        mockedModule.isBuffering.mockImplementationOnce(async () => {
          emit('CircularBufferRecordingFinalized', { reason: 'stopped', error: 'writer failed' });
          return true;
        });

        await stopAndWaitForTheEvent(result);

        expect(useRecordingStore.getState().phase).toBe('idle');
      });

      it('still reports any other save failure as an error', async () => {
        const { result } = await recording();
        mockedModule.stopManualRecording.mockRejectedValueOnce(new Error('Armazenamento insuficiente'));

        await act(async () => {
          await result.current.stopRecording();
        });

        expect(useRecordingStore.getState().errorMessage).toBe('Não foi possível salvar o vídeo. Tente de novo.');
        expect(useRecordingStore.getState().phase).toBe('buffering');
      });
    });

    it('stays on the error when the save failed because the buffer stopped', async () => {
      const { result } = await recording();
      mockedModule.stopManualRecording.mockRejectedValueOnce(new Error('writer failed'));
      mockedModule.isBuffering.mockResolvedValueOnce(false);

      await act(async () => {
        await result.current.stopRecording();
      });

      expect(useRecordingStore.getState().phase).toBe('error');
    });

    it('a discarded recording is not announced or counted as saved', async () => {
      const { result } = await recording();
      mockedTrack.mockClear();

      let clip;
      await act(async () => {
        clip = await result.current.stopRecording({ discard: true });
      });

      expect(clip).toBeNull();
      expect(RNFS.unlink).toHaveBeenCalledWith('/clips/clip_1.mp4');
      expect(useRecordingStore.getState().phase).toBe('buffering');
      expect(useRecordingStore.getState().clips).toHaveLength(0);
      expect(mockedTrack).not.toHaveBeenCalledWith('video_saved', expect.anything());
    });

    it('gives the new clip the same id the gallery list will give it', async () => {
      const { result } = await recording();

      await act(async () => {
        await result.current.stopRecording();
      });

      const [clip] = useRecordingStore.getState().clips;
      expect(clip.path.endsWith(`/${clip.id}`)).toBe(true);
    });

    it('does not add the clip twice when the in-flight stop also resolves with it', async () => {
      const { result } = await recording();
      let resolveStop: (value: { path: string; durationSeconds: number }) => void = () => undefined;
      mockedModule.stopManualRecording.mockImplementationOnce(
        () => new Promise(resolve => { resolveStop = resolve; }),
      );

      let pending: Promise<unknown> = Promise.resolve();
      await act(async () => {
        pending = result.current.stopRecording();
      });
      expect(useRecordingStore.getState().phase).toBe('saving');

      await finalize({ reason: 'recovery', path: '/clips/clip_9.mp4', durationSeconds: 7 });
      expect(useRecordingStore.getState().phase).toBe('buffering');

      await act(async () => {
        resolveStop({ path: '/clips/clip_9.mp4', durationSeconds: 7 });
        await pending;
      });

      expect(useRecordingStore.getState().clips).toHaveLength(1);
      expect(mockedModule.playRecordingStopSound).toHaveBeenCalledTimes(1);
    });

    it('does not take the screen down when subscribing throws on an older binary', async () => {
      (circularBufferEvents?.addListener as jest.Mock).mockImplementationOnce(() => ({ remove: jest.fn() }));
      (circularBufferEvents?.addListener as jest.Mock).mockImplementationOnce(() => ({ remove: jest.fn() }));
      (circularBufferEvents?.addListener as jest.Mock).mockImplementationOnce(() => {
        throw new Error('`CircularBufferRecordingFinalized` is not a supported event');
      });

      const { result } = await renderHook(() => useCircularBuffer());

      expect(result.current.phase).toBe('idle');
    });
  });

  describe('analytics', () => {
    it('logs buffer_started with buffer length and lens, and buffer_stopped with minutes', async () => {
      useSettingsStore.setState({ bufferSeconds: 45 });
      useCameraStore.setState({ zoomFactor: 0.5 });
      const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
      const { result } = await renderHook(() => useCircularBuffer());

      await act(async () => {
        await result.current.start();
      });
      expect(mockedTrack).toHaveBeenCalledWith('buffer_started', { buffer_s: 45, lente: '0.5x' });

      now.mockReturnValue(1_000_000 + 90_000);
      await act(async () => {
        await result.current.stop();
      });
      expect(mockedTrack).toHaveBeenCalledWith('buffer_stopped', { duracao_min: 1.5 });
      now.mockRestore();
    });

    it('does not log buffer_stopped for a buffer that never started', async () => {
      const { result } = await renderHook(() => useCircularBuffer());
      await act(async () => {
        await result.current.stop();
      });
      expect(mockedTrack).not.toHaveBeenCalledWith('buffer_stopped', expect.anything());
    });

    it('logs capture_triggered and video_saved for a recording', async () => {
      useSettingsStore.setState({ bufferSeconds: 30, videoQuality: '1080p', fps: 30 });
      const { result } = await renderHook(() => useCircularBuffer());

      await act(async () => {
        await result.current.startRecording();
      });
      await act(async () => {
        await result.current.stopRecording();
      });

      expect(mockedTrack).toHaveBeenCalledWith('capture_triggered', { buffer_s: 30 });
      expect(mockedTrack).toHaveBeenCalledWith('video_saved', { duracao_s: 12, resolucao: '1080p', fps: 30, lente: '1x' });
      expect(mockedTrack).toHaveBeenCalledWith('capture_latency_measured', {
        toque_ate_salvo_ms: expect.any(Number),
        buffer_s: 30,
        resolucao: '1080p',
      });
    });

    it('logs capture_failed with the stage and native code, never a path', async () => {
      const err = Object.assign(new Error('falhou em /var/mobile/clip.mp4'), { code: 'E_SAVE_FAILED' });
      mockedModule.stopManualRecording.mockRejectedValueOnce(err);
      mockedModule.startManualRecording.mockRejectedValueOnce(new Error('sem câmera em /dev/x'));
      const { result } = await renderHook(() => useCircularBuffer());

      await act(async () => {
        await result.current.startRecording();
      });
      await act(async () => {
        await result.current.stopRecording();
      });

      expect(mockedTrack).toHaveBeenCalledWith('capture_failed', expect.objectContaining({ erro: 'record_start:sem câmera em <path>', tipo: 'falha' }));
      expect(mockedTrack).toHaveBeenCalledWith('capture_failed', expect.objectContaining({ erro: 'record_stop:E_SAVE_FAILED', tipo: 'falha' }));
      expect(mockedTrack).toHaveBeenCalledWith('capture_discarded', { motivo: 'erro_salvar' });
    });

    it('logs capture_failed for an async native error event', async () => {
      await renderHook(() => useCircularBuffer());
      await act(async () => {
        emit('CircularBufferError', { code: 'E_CAMERA_BUSY', message: 'Câmera em uso' });
      });
      expect(mockedTrack).toHaveBeenCalledWith('capture_failed', expect.objectContaining({ erro: 'native:E_CAMERA_BUSY', tipo: 'camera_ocupada' }));
    });
  });

  describe('non-visual feedback and accessibility announcements', () => {
    const { AccessibilityInfo, Vibration } = require('react-native');
    let vibrateSpy: jest.SpyInstance;

    beforeEach(() => {
      vibrateSpy = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
    });

    afterEach(() => {
      vibrateSpy.mockRestore();
    });

    it('announces recording start and stop when saving', async () => {
      useSettingsStore.setState({ bufferSeconds: 45 });
      const { result } = await renderHook(() => useCircularBuffer());

      await act(async () => {
        await result.current.startRecording();
      });
      expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
        'Gravando. O vídeo já inclui os segundos antes do toque.',
      );

      await act(async () => {
        await result.current.stopRecording();
      });
      expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Gravação parada, salvando…');
    });

    it('does not announce saving when discarding a voice recording', async () => {
      const { result } = await renderHook(() => useCircularBuffer());
      await act(async () => {
        await result.current.startRecording();
      });
      (AccessibilityInfo.announceForAccessibility as jest.Mock).mockClear();

      await act(async () => {
        await result.current.stopRecording({ discard: true });
      });
      expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
    });

    it('fires error vibration and skips stop vibration/sound when stopRecording fails', async () => {
      mockedModule.stopManualRecording.mockRejectedValueOnce(new Error('save failed'));
      const { result } = await renderHook(() => useCircularBuffer());

      await act(async () => {
        await result.current.stopRecording();
      });

      expect(mockedModule.playRecordingStopSound).not.toHaveBeenCalled();
      expect(vibrateSpy).not.toHaveBeenCalledWith([0, 40, 80, 40]);
      expect(vibrateSpy).toHaveBeenCalledWith([0, 300]);
    });

    it('fires error vibration and skips stop vibration/sound when finalized event fails', async () => {
      const { result } = await renderHook(() => useCircularBuffer());
      await act(async () => {
        await result.current.start();
      });
      await act(async () => {
        await result.current.startRecording();
      });
      vibrateSpy.mockClear();

      await act(async () => {
        emit('CircularBufferRecordingFinalized', { reason: 'memoryLimit', error: 'writer failed' });
      });

      expect(mockedModule.playRecordingStopSound).not.toHaveBeenCalled();
      expect(vibrateSpy).not.toHaveBeenCalledWith([0, 40, 80, 40]);
      expect(vibrateSpy).toHaveBeenCalledWith([0, 300]);
    });
  });
});
