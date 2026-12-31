import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { Vibration } from 'react-native';
import { CameraScreen } from '../CameraScreen';
import { useRecordingStore } from '../../../shared/store/recordingStore';
import { useSettingsStore, DEFAULT_SETTINGS } from '../../settings/store/settingsStore';
import * as useCircularBufferModule from '../hooks/useCircularBuffer';
import * as useZoomModule from '../hooks/useZoom';
import { CircularBufferModule, circularBufferEvents } from '../native/CircularBufferModule';
import { track } from '../../../analytics';
import { useHintsStore } from '../../hints/hintsStore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as RC from '@react-native-firebase/remote-config';
import { recordConviteVideoSaved } from '../../ecosystem/pescaCertaConvite';
import { CONVITE_POST_SAVE_DELAY_MS } from '../../ecosystem/usePescaCertaConvite';

jest.mock('../native/CircularBufferModule', () => {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  return {
    CircularBufferPreview: 'CircularBufferPreviewView',
    CircularBufferModule: {
      getBufferStatus: jest.fn().mockResolvedValue(null),
      setTorch: jest.fn().mockImplementation(async (on: boolean) => on),
      setPocketMode: jest.fn().mockResolvedValue(undefined),
      setBackgroundSaverEnabled: jest.fn().mockResolvedValue(undefined),
      setHardwareTriggerEnabled: jest.fn().mockResolvedValue(undefined),
      getScreenOffTimeout: jest.fn().mockResolvedValue(null),
      getVoiceCommandStatus: jest.fn().mockResolvedValue({ available: false, reason: 'no_keyword', keywords: [] }),
      setVoiceCommandEnabled: jest.fn().mockResolvedValue(true),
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

jest.mock('../hooks/useCircularBuffer');
jest.mock('../hooks/useZoom');
jest.mock('../hooks/usePinchToZoom', () => ({
  usePinchToZoom: () => ({}),
}));

const mockedUseCircularBuffer = useCircularBufferModule.useCircularBuffer as jest.Mock;
const mockedUseZoom = useZoomModule.useZoom as jest.Mock;

const navigateMock = jest.fn();
const replaceMock = jest.fn();
const addListenerMock = jest.fn(() => jest.fn());
const fakeNavigation = { navigate: navigateMock, replace: replaceMock, addListener: addListenerMock } as never;

function baseCircularBuffer(overrides: Partial<ReturnType<typeof useCircularBufferModule.useCircularBuffer>> = {}) {
  return {
    phase: 'buffering',
    start: jest.fn(),
    stop: jest.fn(),
    startRecording: jest.fn(),
    stopRecording: jest.fn(),
    ...overrides,
  };
}

describe('CameraScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useRecordingStore.setState({ phase: 'idle', errorMessage: null, noticeMessage: null, clips: [], bufferHealth: 'healthy' });
    useSettingsStore.setState(DEFAULT_SETTINGS);
    mockedUseZoom.mockReturnValue({ zoomFactor: 1, minZoom: 1, maxZoom: 1, hasUltraWide: false, pillLevels: [], setZoom: jest.fn() });
  });

  it('renders the "buffering" state with the buffer indicator active and no error banner', async () => {
    mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer({ phase: 'buffering' }));

    const { queryByTestId, getByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

    expect(queryByTestId('camera-screen')).toBeTruthy();
    expect(getByTestId('buffer-indicator')).toBeTruthy();
    expect(queryByTestId('error-banner')).toBeNull();
  });

  it('renders the error state with a dismissible banner', async () => {
    mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer({ phase: 'error' }));
    useRecordingStore.setState({ errorMessage: 'Câmera ocupada por outro app.', phase: 'error', clips: [] });

    const { queryByTestId, getByText } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

    expect(queryByTestId('error-banner')).toBeTruthy();
    expect(getByText('Câmera ocupada por outro app.')).toBeTruthy();
  });

  describe('notice banner', () => {
    beforeEach(() => {
      jest.useFakeTimers();
      mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer());
      useRecordingStore.setState({ noticeMessage: 'Gravação encerrada: a memória do celular encheu. O vídeo foi salvo.' });
    });

    afterEach(async () => {
      await act(async () => {
        useRecordingStore.setState({ noticeMessage: null });
      });
      jest.useRealTimers();
    });

    it('shows the message and clears it on its own', async () => {
      const { getByText, queryByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);
      expect(getByText(/a memória do celular encheu/)).toBeTruthy();

      await act(async () => {
        jest.advanceTimersByTime(10_000);
      });

      expect(queryByTestId('notice-banner')).toBeNull();
      expect(useRecordingStore.getState().noticeMessage).toBeNull();
    });

    it('can be dismissed', async () => {
      const { getByTestId, queryByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

      await act(async () => {
        fireEvent.press(getByTestId('notice-banner'));
      });

      expect(queryByTestId('notice-banner')).toBeNull();
    });

    it('gives way to an error banner', async () => {
      useRecordingStore.setState({ errorMessage: 'Falhou.' });

      const { getByTestId, queryByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

      expect(getByTestId('error-banner')).toBeTruthy();
      expect(queryByTestId('notice-banner')).toBeNull();
    });

    it('waits out pocket mode so the message can still be read afterwards', async () => {
      const { getByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

      await act(async () => {
        fireEvent.press(getByTestId('enter-pocket-mode'));
      });
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });

      expect(useRecordingStore.getState().noticeMessage).not.toBeNull();
    });
  });

  it('renders the "saving" state while a clip is being written', async () => {
    mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer({ phase: 'saving' }));

    const { getByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

    expect(getByTestId('record-button').props.accessibilityState.disabled).toBe(true);
  });

  it('tapping the record button while buffering starts a manual recording', async () => {
    const startRecording = jest.fn();
    mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer({ phase: 'buffering', startRecording }));

    const { getByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

    await act(async () => {
      fireEvent.press(getByTestId('record-button'));
    });

    expect(startRecording).toHaveBeenCalled();
  });

  it('tapping the record button while recording stops and saves the clip', async () => {
    const stopRecording = jest.fn();
    mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer({ phase: 'recording', stopRecording }));

    const { getByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

    await act(async () => {
      fireEvent.press(getByTestId('record-button'));
    });

    expect(stopRecording).toHaveBeenCalled();
  });

  // Regression test for the bug where a settings change (buffer seconds,
  // quality, fps) made on SettingsScreen had no effect on an already-running
  // buffer: React Navigation's native-stack keeps CameraScreen mounted
  // underneath Settings, so its start()/stop() effect only re-applies a
  // config change if it depends on the hook's start/stop identities (which
  // useCircularBuffer changes whenever the underlying settings change) --
  // not on an empty array. Simulating a settings change here as a new
  // start/stop identity (independent of useCircularBuffer's own internals,
  // covered separately in useCircularBuffer.test.ts) isolates CameraScreen's
  // half of that contract.
  it('tears down the old buffer and starts a new one when start/stop identity changes (e.g. after a settings change)', async () => {
    const firstStart = jest.fn();
    const firstStop = jest.fn();
    mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer({ start: firstStart, stop: firstStop }));

    const { rerender } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);
    expect(firstStart).toHaveBeenCalledTimes(1);

    const secondStart = jest.fn();
    const secondStop = jest.fn();
    mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer({ start: secondStart, stop: secondStop }));

    await act(async () => {
      rerender(<CameraScreen navigation={fakeNavigation} route={{} as never} />);
    });

    expect(firstStop).toHaveBeenCalledTimes(1);
    expect(secondStart).toHaveBeenCalledTimes(1);
  });

  it('navigates to Gallery and Settings from the top bar', async () => {
    mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer());

    const { getByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

    await act(async () => {
      fireEvent.press(getByTestId('open-gallery'));
    });
    await act(async () => {
      fireEvent.press(getByTestId('open-settings'));
    });

    expect(navigateMock).toHaveBeenCalledWith('Gallery');
    expect(navigateMock).toHaveBeenCalledWith('Settings');
  });

  it.each(['recording', 'saving'] as const)('hides Gallery and Settings while %s, since leaving would cut the video', async phase => {
    mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer({ phase }));

    const { queryByTestId } = await render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);

    expect(queryByTestId('open-gallery')).toBeNull();
    expect(queryByTestId('open-settings')).toBeNull();
  });

  describe('torch and buffer status', () => {
    const native = CircularBufferModule as jest.Mocked<typeof CircularBufferModule>;
    const status = (over = {}) => ({ bufferedSeconds: 29.9, torchAvailable: true, torchOn: false, ...over });

    beforeEach(() => {
      native.getBufferStatus.mockResolvedValue(status());
      native.setTorch.mockImplementation(async on => on);
    });

    afterEach(() => {
      native.getBufferStatus.mockResolvedValue(null);
    });

    const renderCamera = async (phase: 'buffering' | 'recording' = 'buffering') => {
      mockedUseCircularBuffer.mockReturnValue(baseCircularBuffer({ phase }));
      return render(<CameraScreen navigation={fakeNavigation} route={{} as never} />);
    };

    it('says ready once native holds the whole window', async () => {
      const { findByText } = await renderCamera();
      expect(await findByText('Pronto')).toBeTruthy();
    });

    it('lights the torch without touching the buffer, also during a recording', async () => {
      const { findByTestId, getByTestId } = await renderCamera('recording');
      await act(async () => {
        fireEvent.press(await findByTestId('torch-button'));
      });

      expect(native.setTorch).toHaveBeenCalledWith(true);
      expect(getByTestId('torch-button').props.accessibilityState.checked).toBe(true);
      expect(track).toHaveBeenCalledWith('torch_toggled', { ligada: true, gravando: true });
    });

    it('says so when the phone refuses, and stays off', async () => {
      native.setTorch.mockRejectedValueOnce(new Error('hot'));
      const { findByTestId, getByTestId, getByText } = await renderCamera();
      await act(async () => {
        fireEvent.press(await findByTestId('torch-button'));
      });

      expect(getByText('Não foi possível ligar a lanterna.')).toBeTruthy();
      expect(getByTestId('torch-button').props.accessibilityState.checked).toBe(false);
    });

    it('hides the button on a phone with no flash', async () => {
      native.getBufferStatus.mockResolvedValue(status({ torchAvailable: false }));
      const { findByText, queryByTestId } = await renderCamera();
      await findByText('Pronto');
      expect(queryByTestId('torch-button')).toBeNull();
    });

    it('turns the torch off when the phone overheats, but not in the middle of a recording', async () => {
      native.getBufferStatus.mockResolvedValue(status({ torchOn: true }));
      useRecordingStore.setState({ bufferHealth: 'throttled' });

      const recording = await renderCamera('recording');
      await recording.findByTestId('torch-button');
      expect(native.setTorch).not.toHaveBeenCalled();
      await recording.unmount();

      const { findByText } = await renderCamera('buffering');
      expect(await findByText('Lanterna desligada: celular quente.')).toBeTruthy();
      expect(native.setTorch).toHaveBeenCalledWith(false);
    });
  });
});

const mockedNative = CircularBufferModule as jest.Mocked<typeof CircularBufferModule>;
const emitTrigger = (source = 'volumeUp') =>
  (circularBufferEvents as unknown as { __emit: (name: string, p: unknown) => void }).__emit(
    'CircularBufferHardwareTrigger',
    { source },
  );

// Navigation double that actually keeps focus/blur listeners, so tests can
// simulate pushing Gallery/Settings on top of the camera.
function makeNavigation() {
  const listeners: Record<string, (() => void)[]> = {};
  const navigation = {
    navigate: jest.fn(),
    replace: jest.fn(),
    addListener: jest.fn((event: string, cb: () => void) => {
      listeners[event] = listeners[event] ?? [];
      listeners[event].push(cb);
      return () => {
        listeners[event] = listeners[event].filter(l => l !== cb);
      };
    }),
  };
  const fire = (event: string) => (listeners[event] ?? []).forEach(cb => cb());
  return { navigation: navigation as never, fire };
}

describe('CameraScreen reliability/battery features', () => {
  const { Animated } = require('react-native');

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    // The JS pulse loops would otherwise schedule a frame every 16 ms of the
    // hours of fake time these tests advance through.
    jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });
    useRecordingStore.setState({ phase: 'idle', errorMessage: null, noticeMessage: null, clips: [], bufferHealth: 'healthy' });
    useSettingsStore.setState(DEFAULT_SETTINGS);
    mockedUseZoom.mockReturnValue({ zoomFactor: 1, minZoom: 1, maxZoom: 1, hasUltraWide: false, pillLevels: [], setZoom: jest.fn() });
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  async function renderScreen(overrides: Partial<ReturnType<typeof useCircularBufferModule.useCircularBuffer>> = {}) {
    const buffer = baseCircularBuffer(overrides);
    mockedUseCircularBuffer.mockReturnValue(buffer);
    const { navigation, fire } = makeNavigation();
    const utils = await render(<CameraScreen navigation={navigation} route={{} as never} />);
    const rerenderWith = async (next: Partial<ReturnType<typeof useCircularBufferModule.useCircularBuffer>>) => {
      Object.assign(buffer, next);
      mockedUseCircularBuffer.mockReturnValue({ ...buffer });
      await act(async () => {
        utils.rerender(<CameraScreen navigation={navigation} route={{} as never} />);
      });
    };
    return { ...utils, buffer, fire, navigation, rerenderWith };
  }

  describe('contextual hints', () => {
    const clip = { id: 'c1', path: '/clips/c1.mp4', createdAt: 1, durationSeconds: 10, triggeredBy: 'manual' } as const;

    const { Platform } = require('react-native');
    const originalOS = Platform.OS;

    beforeEach(() => {
      useHintsStore.setState({ hydrated: true, seen: {}, cameraOpens: 0, sessionScreens: {} });
      useRecordingStore.setState({ savedCount: 0 });
      // Volume triggers on iOS need 17.2+, and the test renderer reports no iOS version.
      Platform.OS = 'android';
    });

    afterEach(() => {
      Platform.OS = originalOS;
    });

    it('teaches hands-free recording once a clip exists, never during a recording', async () => {
      useRecordingStore.setState({ clips: [clip], savedCount: 1 });
      const { findByTestId, queryByTestId, getByTestId, rerenderWith } = await renderScreen({ phase: 'buffering' });

      expect(await findByTestId('hint-hands-free')).toHaveTextContent(/botão de volume/);
      await rerenderWith({ phase: 'recording' });
      expect(queryByTestId('hint-hands-free')).toBeNull();

      await rerenderWith({ phase: 'buffering' });
      await act(async () => {
        fireEvent.press(getByTestId('hint-hands-free-dismiss'));
      });
      expect(queryByTestId('hint-hands-free')).toBeNull();
      expect(useHintsStore.getState().seen.camera_hands_free).toBeDefined();
    });

    it('shows nothing on the very first open with no clips, and the pocket-mode hint from the second open', async () => {
      const first = await renderScreen({ phase: 'buffering' });
      expect(first.queryByTestId('hint-pocket-mode')).toBeNull();
      expect(first.queryByTestId('hint-hands-free')).toBeNull();
      await first.unmount();

      useHintsStore.setState({ sessionScreens: {} });
      const second = await renderScreen({ phase: 'buffering' });
      expect(await second.findByTestId('hint-pocket-mode')).toHaveTextContent(/Modo bolso/);
    });

    it('points at the gear once the pocket-mode hint is done, and opening Settings retires it', async () => {
      useHintsStore.setState({ hydrated: true, seen: { camera_pocket_mode: 'x' }, cameraOpens: 2, sessionScreens: {} });
      const { findByTestId, queryByTestId, getByTestId, navigation } = await renderScreen({ phase: 'buffering' });
      expect(await findByTestId('hint-camera-settings')).toHaveTextContent(/Em Configurações/);

      await act(async () => {
        fireEvent.press(getByTestId('open-settings'));
      });
      expect((navigation as unknown as { navigate: jest.Mock }).navigate).toHaveBeenCalledWith('Settings');
      expect(useHintsStore.getState().seen.camera_settings).toBeDefined();
      expect(queryByTestId('hint-camera-settings')).toBeNull();
    });

    it('keeps "Pausar fora da tela" off in the native service unless chosen', async () => {
      await renderScreen({ phase: 'buffering' });
      expect(mockedNative.setBackgroundSaverEnabled).toHaveBeenLastCalledWith(false);
      await act(async () => {
        useSettingsStore.setState({ backgroundSaverEnabled: true });
      });
      expect(mockedNative.setBackgroundSaverEnabled).toHaveBeenLastCalledWith(true);
    });

    it('stays out of the way of a banner', async () => {
      useRecordingStore.setState({ clips: [clip], savedCount: 1, noticeMessage: 'Vídeo salvo' });
      const { queryByTestId } = await renderScreen({ phase: 'buffering' });
      expect(queryByTestId('hint-hands-free')).toBeNull();
    });
  });

  describe('pocket mode', () => {
    it('enters from the camera button (dimming natively) and exits on a single tap', async () => {
      const { getByTestId, queryByTestId } = await renderScreen({ phase: 'buffering' });

      await act(async () => {
        fireEvent.press(getByTestId('enter-pocket-mode'));
      });
      expect(getByTestId('pocket-mode-overlay')).toBeTruthy();
      expect(getByTestId('pocket-mode-status').props.children).toBe('Guardando');
      expect(mockedNative.setPocketMode).toHaveBeenLastCalledWith(true);

      await act(async () => {
        fireEvent.press(getByTestId('pocket-mode-overlay'));
      });
      expect(queryByTestId('pocket-mode-overlay')).toBeNull();
      expect(mockedNative.setPocketMode).toHaveBeenLastCalledWith(false);
    });

    it('hides the manual button when the buffer is not running', async () => {
      const { queryByTestId } = await renderScreen({ phase: 'idle' });
      expect(queryByTestId('enter-pocket-mode')).toBeNull();
    });

    it('auto-enters after 20 s without touches; a touch restarts the countdown', async () => {
      const { getByTestId, queryByTestId } = await renderScreen({ phase: 'buffering' });

      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      await act(async () => {
        fireEvent(getByTestId('camera-screen'), 'touchStart');
      });
      await act(async () => {
        jest.advanceTimersByTime(15_000);
      });
      expect(queryByTestId('pocket-mode-overlay')).toBeNull();

      await act(async () => {
        jest.advanceTimersByTime(5_000);
      });
      expect(getByTestId('pocket-mode-overlay')).toBeTruthy();
    });

    it('exits when navigating away (blur)', async () => {
      const { getByTestId, queryByTestId, fire } = await renderScreen({ phase: 'buffering' });
      await act(async () => {
        fireEvent.press(getByTestId('enter-pocket-mode'));
      });

      await act(async () => {
        fire('blur');
      });
      expect(queryByTestId('pocket-mode-overlay')).toBeNull();
      expect(mockedNative.setPocketMode).toHaveBeenLastCalledWith(false);
    });

    it('restores the screen on unmount', async () => {
      const { getByTestId, unmount } = await renderScreen({ phase: 'buffering' });
      await act(async () => {
        fireEvent.press(getByTestId('enter-pocket-mode'));
      });
      await unmount();
      expect(mockedNative.setPocketMode).toHaveBeenLastCalledWith(false);
    });
  });

  describe('hardware triggers', () => {
    it('starts recording while buffering and stops while recording, debounced', async () => {
      const { buffer, rerenderWith } = await renderScreen({ phase: 'buffering' });
      expect(mockedNative.setHardwareTriggerEnabled).toHaveBeenLastCalledWith(true);

      await act(async () => {
        emitTrigger('volumeUp');
        emitTrigger('enter'); // same physical click on a BT remote -- dropped
      });
      expect(buffer.startRecording).toHaveBeenCalledTimes(1);

      await rerenderWith({ phase: 'recording' });
      await act(async () => {
        jest.advanceTimersByTime(700);
        emitTrigger('volumeDown');
      });
      expect(buffer.stopRecording).toHaveBeenCalledTimes(1);
    });

    it('is ignored while a clip is saving', async () => {
      const { buffer } = await renderScreen({ phase: 'saving' });
      await act(async () => {
        emitTrigger();
      });
      expect(buffer.startRecording).not.toHaveBeenCalled();
      expect(buffer.stopRecording).not.toHaveBeenCalled();
    });

    it('works inside pocket mode without leaving it', async () => {
      const { buffer, getByTestId } = await renderScreen({ phase: 'buffering' });
      await act(async () => {
        fireEvent.press(getByTestId('enter-pocket-mode'));
      });
      await act(async () => {
        emitTrigger('media');
      });
      expect(buffer.startRecording).toHaveBeenCalledTimes(1);
      expect(getByTestId('pocket-mode-overlay')).toBeTruthy();
    });

    it('is not enabled when the setting is off, and is released on blur', async () => {
      useSettingsStore.setState({ hardwareTriggersEnabled: false });
      const off = await renderScreen({ phase: 'buffering' });
      expect(mockedNative.setHardwareTriggerEnabled).not.toHaveBeenCalled();
      await act(async () => {
        emitTrigger();
      });
      expect(off.buffer.startRecording).not.toHaveBeenCalled();
      await off.unmount();

      useSettingsStore.setState({ hardwareTriggersEnabled: true });
      const on = await renderScreen({ phase: 'buffering' });
      expect(mockedNative.setHardwareTriggerEnabled).toHaveBeenLastCalledWith(true);
      await act(async () => {
        on.fire('blur');
      });
      expect(mockedNative.setHardwareTriggerEnabled).toHaveBeenLastCalledWith(false);
    });
  });

  it('shows the native buffer health in the indicator', async () => {
    useRecordingStore.setState({ bufferHealth: 'recovering' });
    const { getByTestId } = await renderScreen({ phase: 'buffering' });

    expect(getByTestId('buffer-indicator-title').props.children).toBe('Recuperando…');
  });

  describe('auto-stop after inactivity', () => {
    it('never fires with "Nunca"', async () => {
      useSettingsStore.setState({ autoStopMinutes: 0 });
      const { buffer } = await renderScreen({ phase: 'buffering' });
      await act(async () => {
        jest.advanceTimersByTime(3 * 60 * 60_000);
      });
      expect(buffer.stop).not.toHaveBeenCalled();
    });

    it('stops the buffer after the configured time, shows a clear state and resumes on "Retomar"', async () => {
      useSettingsStore.setState({ autoStopMinutes: 30, pocketModeAutoEnabled: false });
      const { buffer, getByTestId, queryByTestId, rerenderWith } = await renderScreen({ phase: 'buffering' });

      await act(async () => {
        jest.advanceTimersByTime(30 * 60_000);
      });
      expect(buffer.stop).toHaveBeenCalledTimes(1);

      await rerenderWith({ phase: 'idle' });
      expect(getByTestId('auto-stopped-overlay')).toBeTruthy();

      const startCallsBefore = (buffer.start as jest.Mock).mock.calls.length;
      await act(async () => {
        fireEvent.press(getByTestId('resume-buffer'));
      });
      expect(buffer.start).toHaveBeenCalledTimes(startCallsBefore + 1);
      expect(queryByTestId('auto-stopped-overlay')).toBeNull();
    });

    it('a hardware trigger on the stopped screen brings the buffer back instead of recording', async () => {
      useSettingsStore.setState({ autoStopMinutes: 30, pocketModeAutoEnabled: false });
      const { buffer, queryByTestId, rerenderWith } = await renderScreen({ phase: 'buffering' });
      await act(async () => {
        jest.advanceTimersByTime(30 * 60_000);
      });
      await rerenderWith({ phase: 'idle' });
      expect(queryByTestId('auto-stopped-overlay')).toBeTruthy();

      const startCallsBefore = (buffer.start as jest.Mock).mock.calls.length;
      await act(async () => {
        emitTrigger();
      });
      expect(buffer.start).toHaveBeenCalledTimes(startCallsBefore + 1);
      expect(buffer.startRecording).not.toHaveBeenCalled();
      expect(queryByTestId('auto-stopped-overlay')).toBeNull();
    });

    it('warns 5 minutes before, and a touch hides the warning and restarts the countdown', async () => {
      useSettingsStore.setState({ autoStopMinutes: 30, pocketModeAutoEnabled: false });
      const vibrate = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
      const { buffer, getByTestId, queryByTestId } = await renderScreen({ phase: 'buffering' });

      await act(async () => {
        jest.advanceTimersByTime(24 * 60_000);
      });
      expect(queryByTestId('auto-stop-warning')).toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(getByTestId('auto-stop-warning')).toHaveTextContent(/vai desligar em 5 min/);
      expect(vibrate).toHaveBeenCalled();

      await act(async () => {
        fireEvent(getByTestId('camera-screen'), 'touchStart');
      });
      expect(queryByTestId('auto-stop-warning')).toBeNull();
      await act(async () => {
        jest.advanceTimersByTime(10 * 60_000);
      });
      expect(buffer.stop).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(15 * 60_000);
      });
      expect(getByTestId('auto-stop-warning')).toBeTruthy();
      vibrate.mockRestore();
    });

    it('touches and hardware triggers count as activity, and recording pauses the countdown', async () => {
      useSettingsStore.setState({ autoStopMinutes: 30, pocketModeAutoEnabled: false });
      const { buffer, getByTestId, rerenderWith } = await renderScreen({ phase: 'buffering' });

      await act(async () => {
        jest.advanceTimersByTime(20 * 60_000);
      });
      await act(async () => {
        fireEvent(getByTestId('camera-screen'), 'touchStart');
      });
      await act(async () => {
        jest.advanceTimersByTime(20 * 60_000);
      });
      expect(buffer.stop).not.toHaveBeenCalled();

      await act(async () => {
        emitTrigger();
      });
      await rerenderWith({ phase: 'recording' });
      await act(async () => {
        jest.advanceTimersByTime(60 * 60_000);
      });
      expect(buffer.stop).not.toHaveBeenCalled();

      // Back to plain buffering: a fresh full countdown.
      await rerenderWith({ phase: 'buffering' });
      await act(async () => {
        jest.advanceTimersByTime(29 * 60_000);
      });
      expect(buffer.stop).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(60_000);
      });
      expect(buffer.stop).toHaveBeenCalledTimes(1);
    });

    it('clears the stopped state by itself once the buffer is running again (e.g. restarted on return to foreground)', async () => {
      useSettingsStore.setState({ autoStopMinutes: 30, pocketModeAutoEnabled: false });
      const { queryByTestId, rerenderWith } = await renderScreen({ phase: 'buffering' });
      await act(async () => {
        jest.advanceTimersByTime(30 * 60_000);
      });
      await rerenderWith({ phase: 'idle' });
      expect(queryByTestId('auto-stopped-overlay')).toBeTruthy();

      await rerenderWith({ phase: 'buffering' });
      await rerenderWith({ phase: 'idle' });
      expect(queryByTestId('auto-stopped-overlay')).toBeNull();
    });
  });

  describe('voice command', () => {
    const emitVoice = (keyword = 'Peguei') =>
      (circularBufferEvents as unknown as { __emit: (name: string, p: unknown) => void }).__emit(
        'CircularBufferVoiceTrigger',
        { keyword },
      );

    beforeEach(() => {
      mockedNative.getVoiceCommandStatus.mockResolvedValue({ available: true, reason: 'ok', keywords: ['Peguei'] });
    });

    it('toggles recording on "Peguei!" when enabled and available', async () => {
      useSettingsStore.setState({ voiceCommandEnabled: true, voiceSensitivity: 'high' });
      const { buffer, rerenderWith } = await renderScreen({ phase: 'buffering' });
      await waitFor(() => expect(mockedNative.setVoiceCommandEnabled).toHaveBeenLastCalledWith(true, 'high'));

      await act(async () => {
        emitVoice();
      });
      expect(buffer.startRecording).toHaveBeenCalledTimes(1);

      await rerenderWith({ phase: 'recording' });
      await act(async () => {
        emitVoice();
      });
      expect(buffer.stopRecording).toHaveBeenCalledTimes(1);
    });

    it('stays off when the setting is off or the build has no voice support', async () => {
      useSettingsStore.setState({ voiceCommandEnabled: false });
      const off = await renderScreen({ phase: 'buffering' });
      await act(async () => {});
      expect(mockedNative.setVoiceCommandEnabled).not.toHaveBeenCalled();
      await off.unmount();

      useSettingsStore.setState({ voiceCommandEnabled: true });
      mockedNative.getVoiceCommandStatus.mockResolvedValue({ available: false, reason: 'no_keyword', keywords: [] });
      await renderScreen({ phase: 'buffering' });
      await act(async () => {});
      expect(mockedNative.setVoiceCommandEnabled).not.toHaveBeenCalled();
    });

    it('is ignored while saving', async () => {
      useSettingsStore.setState({ voiceCommandEnabled: true });
      const { buffer } = await renderScreen({ phase: 'saving' });
      await waitFor(() => expect(mockedNative.setVoiceCommandEnabled).toHaveBeenCalled());
      await act(async () => {
        emitVoice();
      });
      expect(buffer.startRecording).not.toHaveBeenCalled();
      expect(buffer.stopRecording).not.toHaveBeenCalled();
    });

    it('tells the user when the engine fails to start', async () => {
      useSettingsStore.setState({ voiceCommandEnabled: true });
      const { findByText } = await renderScreen({ phase: 'buffering' });
      await waitFor(() => expect(mockedNative.setVoiceCommandEnabled).toHaveBeenCalled());
      await act(async () => {
        (circularBufferEvents as unknown as { __emit: (name: string, p: unknown) => void }).__emit(
          'CircularBufferVoiceError',
          { reason: 'activation_failed' },
        );
      });
      expect(await findByText(/Voz indisponível/)).toBeTruthy();
    });

    it('shows a voice-started notice when voice starts a recording and auto-hides after 8 s', async () => {
      useSettingsStore.setState({ voiceCommandEnabled: true });
      const { getByTestId, queryByTestId, rerenderWith } = await renderScreen({ phase: 'buffering' });
      await waitFor(() => expect(mockedNative.setVoiceCommandEnabled).toHaveBeenCalled());

      await act(async () => {
        emitVoice();
      });
      await rerenderWith({ phase: 'recording' });

      expect(getByTestId('voice-recording-banner')).toHaveTextContent(/Gravando por voz/);
      expect(getByTestId('voice-recording-discard')).toHaveTextContent('Descartar');

      await act(async () => {
        jest.advanceTimersByTime(7999);
      });
      expect(queryByTestId('voice-recording-banner')).toBeTruthy();

      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(queryByTestId('voice-recording-banner')).toBeNull();
    });

    it('hides the voice-started notice when recording stops and does not show it when voice stops a recording', async () => {
      useSettingsStore.setState({ voiceCommandEnabled: true });
      const { queryByTestId, rerenderWith } = await renderScreen({ phase: 'buffering' });
      await waitFor(() => expect(mockedNative.setVoiceCommandEnabled).toHaveBeenCalled());

      await act(async () => {
        emitVoice();
      });
      await rerenderWith({ phase: 'recording' });
      expect(queryByTestId('voice-recording-banner')).toBeTruthy();

      await rerenderWith({ phase: 'saving' });
      expect(queryByTestId('voice-recording-banner')).toBeNull();

      // Stopping an ongoing recording by voice must not show the notice.
      await rerenderWith({ phase: 'recording' });
      await act(async () => {
        emitVoice();
      });
      expect(queryByTestId('voice-recording-banner')).toBeNull();
    });

    it('stops and discards the clip when "Descartar" is pressed', async () => {
      useSettingsStore.setState({ voiceCommandEnabled: true });
      const stopRecording = jest.fn().mockResolvedValue(null);
      const { getByTestId, queryByTestId, rerenderWith } = await renderScreen({
        phase: 'buffering',
        stopRecording,
      });
      await waitFor(() => expect(mockedNative.setVoiceCommandEnabled).toHaveBeenCalled());

      await act(async () => {
        emitVoice();
      });
      await rerenderWith({ phase: 'recording' });

      await act(async () => {
        fireEvent.press(getByTestId('voice-recording-discard'));
      });

      expect(stopRecording).toHaveBeenCalledTimes(1);
      expect(stopRecording).toHaveBeenCalledWith({ discard: true });
      expect(track).toHaveBeenCalledWith('voice_recording_discarded');
      expect(queryByTestId('voice-recording-banner')).toBeNull();
    });
  });

  describe('Pesca Certa invite', () => {
    const setRCValues = (RC as unknown as { __setValues: (v: Record<string, unknown>) => void }).__setValues;

    beforeEach(async () => {
      await AsyncStorage.clear();
      setRCValues({});
      useRecordingStore.setState({ savedCount: 0, clips: [], noticeMessage: null, errorMessage: null });
    });

    afterEach(() => {
      setRCValues({});
    });

    it('never renders when Remote Config flag is off', async () => {
      await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);
      const { queryByTestId } = await renderScreen({ phase: 'buffering' });

      await act(async () => {
        useRecordingStore.setState({ savedCount: 2 });
      });
      await act(async () => {
        jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
      });

      expect(queryByTestId('pesca-certa-convite-card')).toBeNull();
    });

    it('stays hidden on the 1st save and appears after the 2nd save when enabled', async () => {
      setRCValues({ pesca_certa_convite_enabled: true });
      const { queryByTestId, getByTestId } = await renderScreen({ phase: 'buffering' });

      await recordConviteVideoSaved();
      await act(async () => {
        useRecordingStore.setState({ savedCount: 1 });
      });
      await act(async () => {
        jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
      });
      expect(queryByTestId('pesca-certa-convite-card')).toBeNull();

      await recordConviteVideoSaved();
      await act(async () => {
        useRecordingStore.setState({ savedCount: 2 });
      });
      await act(async () => {
        jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
      });

      expect(getByTestId('pesca-certa-convite-card')).toBeTruthy();
      expect(track).toHaveBeenCalledWith('pesca_certa_convite_visto');
    });

    it('suppresses hints during the 750 ms delay when due (no flash), without blocking hints on the 1st save', async () => {
      const { Platform } = require('react-native');
      const originalOS = Platform.OS;
      Platform.OS = 'android';
      try {
        setRCValues({ pesca_certa_convite_enabled: true });
        useHintsStore.setState({ seen: {}, cameraOpens: 0, hydrated: true, sessionScreens: {} });

        // 1st save: invite is NOT due -> hands-free hint renders immediately.
        const first = await renderScreen({ phase: 'buffering' });
        await recordConviteVideoSaved();
        await act(async () => {
          useRecordingStore.setState({ savedCount: 1 });
        });
        expect(first.queryByTestId('hint-hands-free')).toBeTruthy();
        await first.unmount();

        // 2nd save (saving -> buffering): invite IS due -> hint must not flash during the 750 ms delay or while card is visible.
        useHintsStore.setState({ seen: {}, cameraOpens: 0, hydrated: true, sessionScreens: {} });
        useRecordingStore.setState({ savedCount: 1, clips: [] });
        const second = await renderScreen({ phase: 'saving' });
        await recordConviteVideoSaved();
        await act(async () => {
          useRecordingStore.setState({ savedCount: 2 });
        });
        await second.rerenderWith({ phase: 'buffering' });
        expect(second.queryByTestId('hint-hands-free')).toBeNull();
        expect(second.queryByTestId('pesca-certa-convite-card')).toBeNull();

        await act(async () => {
          jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
        });
        expect(second.getByTestId('pesca-certa-convite-card')).toBeTruthy();
        expect(second.queryByTestId('hint-hands-free')).toBeNull();
      } finally {
        Platform.OS = originalOS;
      }
    });

    it('keeps RecordButton pressable while the card is visible and hides the card when recording starts', async () => {
      setRCValues({ pesca_certa_convite_enabled: true });
      await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);
      const { getByTestId, queryByTestId, rerenderWith, buffer } = await renderScreen({ phase: 'buffering' });

      await act(async () => {
        useRecordingStore.setState({ savedCount: 2 });
      });
      await act(async () => {
        jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
      });
      expect(getByTestId('pesca-certa-convite-card')).toBeTruthy();

      await act(async () => {
        fireEvent.press(getByTestId('record-button'));
      });
      expect(buffer.startRecording).toHaveBeenCalledTimes(1);

      await rerenderWith({ phase: 'recording' });
      expect(queryByTestId('pesca-certa-convite-card')).toBeNull();
    });
  });
});
