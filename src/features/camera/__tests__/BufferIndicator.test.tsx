import React from 'react';
import { act, render } from '@testing-library/react-native';
import { BufferIndicator } from '../components/BufferIndicator';

describe('BufferIndicator', () => {
  it('shows "Guardando" while filling, then ready with the seconds set in Settings', async () => {
    const { getByText, getByTestId, rerender } = await render(
      <BufferIndicator phase="buffering" bufferSeconds={45} bufferFull={false} />,
    );
    expect(getByTestId('buffer-indicator-ring')).toBeTruthy();
    expect(getByText('Guardando')).toBeTruthy();
    expect(getByTestId('buffer-indicator').props.accessibilityLabel).toBe(
      'Já pode gravar. Os últimos 45 segundos ainda não estão completos',
    );

    await rerender(<BufferIndicator phase="buffering" bufferSeconds={45} bufferFull />);
    expect(getByText('Pronto · 45 s')).toBeTruthy();
    expect(getByTestId('buffer-indicator').props.accessibilityLabel).toBe('Guardando os últimos 45 segundos');
  });

  it('never claims to be ready when native reports none', async () => {
    const { getByText } = await render(<BufferIndicator phase="buffering" bufferSeconds={20} />);

    expect(getByText('Guardando')).toBeTruthy();
  });

  it('shows the voice command as an icon, with the words for screen readers', async () => {
    const { getByTestId, getByText, queryByText, queryByTestId, rerender } = await render(
      <BufferIndicator phase="buffering" bufferSeconds={30} voice="listening" />,
    );
    expect(getByTestId('voice-status')).toBeTruthy();
    expect(queryByText(/Peguei/)).toBeNull();
    expect(getByTestId('buffer-indicator').props.accessibilityLabel).toContain('Diga "Peguei!"');

    await rerender(<BufferIndicator phase="recording" bufferSeconds={30} bufferFull voice="listening" />);
    expect(getByTestId('buffer-indicator').props.accessibilityLabel).toBe(
      'Gravando, com 30 segundos antes do toque. "Peguei!" para parar',
    );
    expect(getByText('+30 s antes do toque')).toBeTruthy();

    await rerender(<BufferIndicator phase="buffering" bufferSeconds={30} voice="error" />);
    expect(getByText('Sem voz')).toBeTruthy();

    await rerender(<BufferIndicator phase="buffering" bufferSeconds={30} voice="listening" health="interrupted" />);
    expect(queryByTestId('voice-status')).toBeNull();

    await rerender(<BufferIndicator phase="buffering" bufferSeconds={30} />);
    expect(queryByTestId('voice-status')).toBeNull();
  });

  it('runs the recording clock, frozen in pocket mode and right again afterwards', async () => {
    jest.useFakeTimers();
    const { getByText, rerender } = await render(<BufferIndicator phase="recording" bufferSeconds={30} />);
    expect(getByText('0:00')).toBeTruthy();

    await rerender(<BufferIndicator phase="recording" bufferSeconds={30} paused />);
    await act(async () => {
      jest.advanceTimersByTime(65_000);
    });
    expect(getByText('0:00')).toBeTruthy();

    await rerender(<BufferIndicator phase="recording" bufferSeconds={30} />);
    expect(getByText('1:05')).toBeTruthy();
    jest.useRealTimers();
  });

  it('shows a distinct label per phase', async () => {
    const { getByText, rerender } = await render(
      <BufferIndicator phase="idle" bufferSeconds={20} />,
    );
    expect(getByText('Parado')).toBeTruthy();

    await rerender(<BufferIndicator phase="recording" bufferSeconds={20} />);
    expect(getByText('0:00')).toBeTruthy();

    await rerender(<BufferIndicator phase="error" bufferSeconds={20} />);
    expect(getByText('Sem gravar')).toBeTruthy();
  });
});

describe('BufferIndicator health and pause', () => {
  const { Animated } = require('react-native');
  let loopSpy: jest.SpyInstance;

  beforeEach(() => {
    loopSpy = jest.spyOn(Animated, 'loop');
  });

  afterEach(() => {
    loopSpy.mockRestore();
  });

  it('replaces the state when nothing is being recorded, and adds a line when it only slows down', async () => {
    const { getByTestId, getByText, queryByTestId, rerender } = await render(
      <BufferIndicator phase="buffering" bufferSeconds={30} bufferFull={false} health="recovering" />,
    );
    expect(getByText('Recuperando…')).toBeTruthy();

    await rerender(<BufferIndicator phase="recording" bufferSeconds={30} health="interrupted" />);
    expect(getByText('Sem gravar')).toBeTruthy();
    expect(queryByTestId('buffer-indicator-sublabel')).toBeNull();

    await rerender(<BufferIndicator phase="buffering" bufferSeconds={30} bufferFull health="throttled" />);
    expect(getByText('Pronto · 30 s')).toBeTruthy();
    expect(getByTestId('buffer-indicator-sublabel').props.children).toBe('Celular quente');
  });

  it('hides a stale health state once the buffer is stopped', async () => {
    const { getByTestId } = await render(
      <BufferIndicator phase="idle" bufferSeconds={30} health="interrupted" />,
    );
    expect(getByTestId('buffer-indicator').props.accessibilityLabel).toBe('Parado, sem gravar agora');
  });

  it('pulses only while buffering, healthy and not paused (pocket mode)', async () => {
    const { rerender } = await render(<BufferIndicator phase="buffering" bufferSeconds={30} />);
    expect(loopSpy).toHaveBeenCalledTimes(1);

    loopSpy.mockClear();
    await rerender(<BufferIndicator phase="buffering" bufferSeconds={30} paused />);
    await rerender(<BufferIndicator phase="buffering" bufferSeconds={30} paused health="throttled" />);
    await rerender(<BufferIndicator phase="buffering" bufferSeconds={30} health="throttled" />);
    expect(loopSpy).not.toHaveBeenCalled();
  });

  it('does not pulse when Reduce Motion is enabled', async () => {
    const { AccessibilityInfo } = require('react-native');
    const stop = jest.fn();
    loopSpy.mockReturnValue({ start: jest.fn(), stop, reset: jest.fn() });
    (AccessibilityInfo.isReduceMotionEnabled as jest.Mock).mockResolvedValueOnce(true);

    const { rerender } = await render(<BufferIndicator phase="buffering" bufferSeconds={30} />);
    expect(stop).toHaveBeenCalled();

    loopSpy.mockClear();
    await rerender(<BufferIndicator phase="buffering" bufferSeconds={45} />);
    expect(loopSpy).not.toHaveBeenCalled();
  });
});
