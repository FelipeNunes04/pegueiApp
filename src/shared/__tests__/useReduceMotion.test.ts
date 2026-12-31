import { AccessibilityInfo } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useReduceMotion } from '../hooks/useReduceMotion';

describe('useReduceMotion', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reads the initial AccessibilityInfo.isReduceMotionEnabled value', async () => {
    (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValueOnce(true);

    const { result } = await renderHook(() => useReduceMotion());

    await waitFor(() => expect(result.current).toBe(true));
  });

  it('updates when reduceMotionChanged fires and removes the listener on unmount', async () => {
    let listener: ((enabled: boolean) => void) | undefined;
    const remove = jest.fn();
    (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValueOnce(false);
    (AccessibilityInfo.addEventListener as jest.Mock).mockImplementationOnce(
      (eventName: string, cb: (enabled: boolean) => void) => {
        if (eventName === 'reduceMotionChanged') {
          listener = cb;
        }
        return { remove };
      },
    );

    const { result, unmount } = await renderHook(() => useReduceMotion());
    expect(result.current).toBe(false);

    await act(async () => {
      listener?.(true);
    });
    expect(result.current).toBe(true);

    await act(async () => {
      listener?.(false);
    });
    expect(result.current).toBe(false);

    await unmount();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
