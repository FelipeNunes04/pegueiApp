import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useVoiceCommand, useVoiceCommandAvailability } from '../hooks/useVoiceCommand';
import { CircularBufferModule, circularBufferEvents } from '../native/CircularBufferModule';
import { getFlag } from '../../../config/remoteConfig';
import { track } from '../../../analytics';

jest.mock('../native/CircularBufferModule', () => {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  return {
    CircularBufferModule: {
      getVoiceCommandStatus: jest.fn(),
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
jest.mock('../../../config/remoteConfig', () => ({ getFlag: jest.fn(() => true) }));
jest.mock('../../../analytics', () => ({ track: jest.fn() }));

const mockedModule = CircularBufferModule as jest.Mocked<typeof CircularBufferModule>;
const mockedGetFlag = getFlag as jest.MockedFunction<typeof getFlag>;
const emit = (eventName: string, payload: unknown) =>
  (circularBufferEvents as unknown as { __emit: (name: string, p: unknown) => void }).__emit(eventName, payload);

describe('useVoiceCommand', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetFlag.mockReturnValue(true);
  });

  it('starts the engine while enabled and stops it on cleanup', async () => {
    const { rerender, unmount } = await renderHook(
      ({ enabled }: { enabled: boolean }) => useVoiceCommand(enabled, 'medium', jest.fn()),
      { initialProps: { enabled: true } },
    );
    expect(mockedModule.setVoiceCommandEnabled).toHaveBeenLastCalledWith(true, 'medium');

    await rerender({ enabled: false });
    expect(mockedModule.setVoiceCommandEnabled).toHaveBeenLastCalledWith(false, 'medium');

    await rerender({ enabled: true });
    await unmount();
    expect(mockedModule.setVoiceCommandEnabled).toHaveBeenLastCalledWith(false, 'medium');
  });

  it('never starts the engine or subscribes while disabled', async () => {
    await renderHook(() => useVoiceCommand(false, 'medium', jest.fn()));
    expect(mockedModule.setVoiceCommandEnabled).not.toHaveBeenCalled();
    expect(circularBufferEvents?.addListener).not.toHaveBeenCalled();
  });

  it('restarts the engine with the new sensitivity', async () => {
    const { rerender } = await renderHook(
      ({ sensitivity }: { sensitivity: 'low' | 'medium' | 'high' }) => useVoiceCommand(true, sensitivity, jest.fn()),
      { initialProps: { sensitivity: 'medium' as const } },
    );
    await rerender({ sensitivity: 'low' });
    expect(mockedModule.setVoiceCommandEnabled.mock.calls).toEqual([
      [true, 'medium'],
      [false, 'medium'],
      [true, 'low'],
    ]);
  });

  it('subscribes before starting the engine and forwards detections to the latest callback', async () => {
    const first = jest.fn();
    const second = jest.fn();
    const { rerender } = await renderHook(
      ({ onTrigger }: { onTrigger: jest.Mock }) => useVoiceCommand(true, 'medium', onTrigger),
      { initialProps: { onTrigger: first } },
    );
    const addListener = circularBufferEvents?.addListener as jest.Mock;
    expect(addListener.mock.invocationCallOrder[0]).toBeLessThan(
      mockedModule.setVoiceCommandEnabled.mock.invocationCallOrder[0],
    );

    await rerender({ onTrigger: second });
    await act(async () => emit('CircularBufferVoiceTrigger', { keyword: 'Peguei' }));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith({ keyword: 'Peguei' });
    // The engine wasn't restarted just because the callback changed.
    expect(mockedModule.setVoiceCommandEnabled).toHaveBeenCalledTimes(1);
  });

  it('reports an engine error once per start, with analytics', async () => {
    const onError = jest.fn();
    await renderHook(() => useVoiceCommand(true, 'medium', jest.fn(), onError));
    await act(async () => {
      emit('CircularBufferVoiceError', { reason: 'init_failed' });
      emit('CircularBufferVoiceError', { reason: 'process_failed' });
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith({ reason: 'init_failed' });
    expect(track).toHaveBeenCalledWith('voice_command_error', { motivo: 'init_failed' });
  });
});

describe('useVoiceCommandAvailability', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedGetFlag.mockReturnValue(true);
  });

  it('passes the native status through', async () => {
    mockedModule.getVoiceCommandStatus.mockResolvedValue({ available: true, reason: 'ok', keywords: ['Peguei'] });
    const { result } = await renderHook(() => useVoiceCommandAvailability());
    await waitFor(() => expect(result.current).toEqual({ available: true, reason: 'ok', keywords: ['Peguei'] }));
  });

  it('is unavailable when the remote kill switch is off', async () => {
    mockedGetFlag.mockReturnValue(false);
    mockedModule.getVoiceCommandStatus.mockResolvedValue({ available: true, reason: 'ok', keywords: ['Peguei'] });
    const { result } = await renderHook(() => useVoiceCommandAvailability());
    await waitFor(() => expect(result.current?.reason).toBe('remote_disabled'));
    expect(result.current?.available).toBe(false);
  });

  it('is unavailable when the native call fails', async () => {
    mockedModule.getVoiceCommandStatus.mockRejectedValue(new Error('boom'));
    const { result } = await renderHook(() => useVoiceCommandAvailability());
    await waitFor(() => expect(result.current).toEqual({ available: false, reason: 'not_linked', keywords: [] }));
  });
});
