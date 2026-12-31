import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { RecordButton } from '../components/RecordButton';

describe('RecordButton', () => {
  it('calls onPress when tapped', async () => {
    const onPress = jest.fn();
    const { getByTestId } = await render(
      <RecordButton phase="idle" onPress={onPress} />,
    );

    await fireEvent.press(getByTestId('record-button'));

    expect(onPress).toHaveBeenCalled();
  });

  it('is disabled while saving', async () => {
    const { getByTestId } = await render(
      <RecordButton phase="saving" onPress={jest.fn()} />,
    );

    expect(getByTestId('record-button').props.accessibilityState.disabled).toBe(
      true,
    );
  });

  it('respects an explicit disabled prop while idle', async () => {
    const { getByTestId } = await render(
      <RecordButton phase="idle" onPress={jest.fn()} disabled />,
    );

    expect(getByTestId('record-button').props.accessibilityState.disabled).toBe(
      true,
    );
  });
});

describe('RecordButton while paused (pocket mode)', () => {
  const { act } = require('@testing-library/react-native');
  const { Animated } = require('react-native');

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('stops the pulse loop, then resumes it', async () => {
    const loopSpy = jest.spyOn(Animated, 'loop');
    const { rerender } = await render(<RecordButton phase="recording" onPress={jest.fn()} />);
    expect(loopSpy).toHaveBeenCalledTimes(1);

    loopSpy.mockClear();
    await rerender(<RecordButton phase="recording" onPress={jest.fn()} paused />);
    expect(loopSpy).not.toHaveBeenCalled();

    await rerender(<RecordButton phase="recording" onPress={jest.fn()} />);
    expect(loopSpy).toHaveBeenCalledTimes(1);
  });

  it('briefly flashes a "Vídeo salvo" confirmation and fires saved feedback once the clip is really saved', async () => {
    const { AccessibilityInfo, Vibration } = require('react-native');
    const vibrate = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
    const { getByTestId, rerender } = await render(
      <RecordButton phase="saving" onPress={jest.fn()} savedCount={2} />,
    );
    await rerender(<RecordButton phase="buffering" onPress={jest.fn()} savedCount={3} />);
    expect(getByTestId('record-button').props.accessibilityLabel).toBe('Vídeo salvo');
    expect(vibrate).toHaveBeenCalledWith([0, 20, 60, 20]);
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('Vídeo salvo');

    await act(async () => {
      jest.advanceTimersByTime(700);
    });
    expect(getByTestId('record-button').props.accessibilityLabel).toBe('Iniciar gravação');
  });

  it('never says "Vídeo salvo" when the save failed', async () => {
    const { getByTestId, rerender } = await render(
      <RecordButton phase="saving" onPress={jest.fn()} savedCount={2} />,
    );
    await rerender(<RecordButton phase="buffering" onPress={jest.fn()} savedCount={2} />);
    expect(getByTestId('record-button').props.accessibilityLabel).toBe('Iniciar gravação');
  });

  it('shows the new recording, not the saved check, when recording again right after a save', async () => {
    const { getByTestId, rerender } = await render(<RecordButton phase="buffering" onPress={jest.fn()} savedCount={0} />);
    await rerender(<RecordButton phase="buffering" onPress={jest.fn()} savedCount={1} />);
    expect(getByTestId('record-button').props.accessibilityLabel).toBe('Vídeo salvo');

    await rerender(<RecordButton phase="recording" onPress={jest.fn()} savedCount={1} />);

    expect(getByTestId('record-button').props.accessibilityLabel).toBe('Parar gravação');
  });

  it('does not pulse while recording when Reduce Motion is enabled', async () => {
    const { AccessibilityInfo } = require('react-native');
    const stop = jest.fn();
    const loopSpy = jest.spyOn(Animated, 'loop').mockReturnValue({ start: jest.fn(), stop, reset: jest.fn() });
    (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValueOnce(true);

    const { rerender } = await render(<RecordButton phase="recording" onPress={jest.fn()} />);
    expect(stop).toHaveBeenCalled();

    loopSpy.mockClear();
    await rerender(<RecordButton phase="recording" onPress={jest.fn()} savedCount={0} />);
    expect(loopSpy).not.toHaveBeenCalled();
  });
});
