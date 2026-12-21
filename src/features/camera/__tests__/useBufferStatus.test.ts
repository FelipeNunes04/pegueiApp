import { act, renderHook } from '@testing-library/react-native';
import { useBufferStatus } from '../hooks/useBufferStatus';
import { CircularBufferModule } from '../native/CircularBufferModule';
import type { RecordingPhase } from '../../../shared/types';

jest.mock('../native/CircularBufferModule', () => ({
  CircularBufferModule: { getBufferStatus: jest.fn(), setTorch: jest.fn() },
}));

const native = CircularBufferModule as jest.Mocked<typeof CircularBufferModule>;
const status = (bufferedSeconds: number, torchOn = false) => ({ bufferedSeconds, torchAvailable: true, torchOn });

type HookProps = { phase: RecordingPhase; isFocused?: boolean; paused?: boolean };
const renderStatus = (initialProps: HookProps) =>
  renderHook(
    ({ phase, isFocused = true, paused = false }: HookProps) => useBufferStatus(phase, 30, { isFocused, paused }),
    { initialProps },
  );
const advance = (ms: number) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });

describe('useBufferStatus', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    native.setTorch.mockImplementation(async on => on);
  });
  afterEach(() => jest.useRealTimers());

  it('asks every second while filling, then slows down once full', async () => {
    native.getBufferStatus.mockResolvedValue(status(3.9));
    const { result } = await renderStatus({ phase: 'buffering' });
    await advance(0);
    expect(result.current.bufferFull).toBe(false);

    native.getBufferStatus.mockResolvedValue(status(29.97));
    await advance(1000);
    expect(result.current.bufferFull).toBe(true);

    const calls = native.getBufferStatus.mock.calls.length;
    await advance(4000);
    expect(native.getBufferStatus).toHaveBeenCalledTimes(calls);

    // The buffer restarted behind JS's back (e.g. a recovery).
    native.getBufferStatus.mockResolvedValue(status(1.2));
    await advance(1000);
    expect(result.current.bufferFull).toBe(false);
  });

  it('does not ask while another screen is in front, and forgets the state', async () => {
    native.getBufferStatus.mockResolvedValue(status(10, true));
    const { result, rerender } = await renderStatus({ phase: 'buffering' });
    await advance(0);
    expect(result.current.torchOn).toBe(true);

    await rerender({ phase: 'buffering', isFocused: false });
    native.getBufferStatus.mockClear();
    await advance(10_000);
    expect(native.getBufferStatus).not.toHaveBeenCalled();
    expect(result.current.bufferFull).toBeNull();
    expect(result.current.torchOn).toBe(false);
  });

  it('asks only every 5 s in pocket mode', async () => {
    native.getBufferStatus.mockResolvedValue(status(10));
    await renderStatus({ phase: 'buffering', paused: true });
    await advance(9000);
    expect(native.getBufferStatus).toHaveBeenCalledTimes(2);
  });

  it('ignores an answer from before the tap', async () => {
    native.getBufferStatus.mockResolvedValue(status(5));
    const { result } = await renderStatus({ phase: 'buffering' });
    await advance(0);

    let answer: (value: ReturnType<typeof status>) => void = () => undefined;
    native.getBufferStatus.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    await advance(1000);
    await act(async () => {
      await result.current.setTorch(true);
    });
    await act(async () => answer(status(6, false)));

    expect(result.current.torchOn).toBe(true);
  });

  it('knows nothing on a binary without the method', async () => {
    native.getBufferStatus.mockResolvedValue(null);
    const { result } = await renderStatus({ phase: 'buffering' });
    await advance(0);
    expect(result.current.bufferFull).toBeNull();
    expect(result.current.torchAvailable).toBe(false);
  });
});
