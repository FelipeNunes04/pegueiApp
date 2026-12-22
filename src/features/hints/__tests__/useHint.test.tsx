import { act, fireEvent, render, renderHook } from '@testing-library/react-native';
import React from 'react';
import * as RC from '@react-native-firebase/remote-config';
import { track } from '../../../analytics';
import { markHintUsed, useHint } from '../useHint';
import { useHintsStore } from '../hintsStore';
import { HintBubble } from '../components/HintBubble';

jest.mock('../../../analytics', () => ({ track: jest.fn() }));

const setRemoteValues = (RC as unknown as { __setValues: (v: Record<string, unknown>) => void }).__setValues;

describe('useHint', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setRemoteValues({});
    useHintsStore.setState({ hydrated: true, seen: {}, cameraOpens: 0, sessionScreens: {} });
  });

  it('shows once eligible, records it, and stays dismissed', async () => {
    const { result, rerender } = await renderHook(({ eligible }: { eligible: boolean }) => useHint('camera_pocket_mode', 'camera', eligible, 'Dica'), {
      initialProps: { eligible: false },
    });
    expect(result.current.visible).toBe(false);

    await rerender({ eligible: true });
    expect(result.current.visible).toBe(true);
    expect(track).toHaveBeenCalledWith('hint_shown', { hint_id: 'camera_pocket_mode' });

    await act(async () => result.current.dismiss());
    expect(result.current.visible).toBe(false);
    expect(useHintsStore.getState().seen.camera_pocket_mode).toBeDefined();
    expect(track).toHaveBeenCalledWith('hint_dismissed', { hint_id: 'camera_pocket_mode', via: 'entendi' });
  });

  it('losing eligibility hides it without counting it as seen', async () => {
    const { result, rerender } = await renderHook(({ eligible }: { eligible: boolean }) => useHint('preview_tag', 'preview', eligible, 'Dica'), {
      initialProps: { eligible: true },
    });
    await rerender({ eligible: false });
    expect(result.current.visible).toBe(false);
    expect(useHintsStore.getState().seen.preview_tag).toBeUndefined();
  });

  it('hiding for a moment and coming back is the same showing: recorded once', async () => {
    const { rerender } = await renderHook(({ eligible }: { eligible: boolean }) => useHint('preview_tag', 'preview', eligible, 'Dica'), {
      initialProps: { eligible: true },
    });
    await rerender({ eligible: false });
    await rerender({ eligible: true });
    expect((track as jest.Mock).mock.calls.filter(c => c[0] === 'hint_shown')).toHaveLength(1);
  });

  it('a screen shows one hint per session', async () => {
    const first = await renderHook(() => useHint('preview_tag', 'preview', true, 'A'));
    expect(first.result.current.visible).toBe(true);
    await act(async () => first.result.current.dismiss());

    const second = await renderHook(() => useHint('preview_export', 'preview', true, 'B'));
    expect(second.result.current.visible).toBe(false);

    // Next session (sessionScreens isn't persisted): its turn.
    await act(async () => useHintsStore.setState({ sessionScreens: {} }));
    expect(second.result.current.visible).toBe(true);
  });

  it('"Rever dicas" brings dismissed hints back', async () => {
    const { result } = await renderHook(() => useHint('gallery_multiselect', 'gallery', true, 'Dica'));
    await act(async () => result.current.dismiss());
    expect(result.current.visible).toBe(false);
    await act(async () => useHintsStore.getState().reset());
    expect(result.current.visible).toBe(true);
  });

  it('shows nothing until the saved state is read back', async () => {
    useHintsStore.setState({ hydrated: false });
    const { result } = await renderHook(() => useHint('camera_hands_free', 'camera', true, 'Dica'));
    expect(result.current.visible).toBe(false);
    await act(async () => useHintsStore.setState({ hydrated: true }));
    expect(result.current.visible).toBe(true);
  });

  it('the hints_enabled flag turns them all off', async () => {
    setRemoteValues({ hints_enabled: false });
    const { result } = await renderHook(() => useHint('camera_hands_free', 'camera', true, 'Dica'));
    expect(result.current.visible).toBe(false);
  });

  it('using the feature retires the hint, counted as by use only if it was shown', async () => {
    const { result } = await renderHook(() => useHint('gallery_multiselect', 'gallery', true, 'Dica'));
    expect(result.current.visible).toBe(true);
    await act(async () => markHintUsed('gallery_multiselect'));
    expect(result.current.visible).toBe(false);
    expect(track).toHaveBeenCalledWith('hint_dismissed', { hint_id: 'gallery_multiselect', via: 'uso' });

    (track as jest.Mock).mockClear();
    markHintUsed('preview_export');
    expect(useHintsStore.getState().seen.preview_export).toBeDefined();
    expect(track).not.toHaveBeenCalled();
  });

  it('after "Rever dicas" a mounted screen shows, claims and records it again', async () => {
    const { result } = await renderHook(() => useHint('camera_pocket_mode', 'camera', true, 'Dica'));
    await act(async () => result.current.dismiss());
    (track as jest.Mock).mockClear();
    await act(async () => useHintsStore.getState().reset());
    expect(result.current.visible).toBe(true);
    expect(track).toHaveBeenCalledWith('hint_shown', { hint_id: 'camera_pocket_mode' });
    expect(useHintsStore.getState().sessionScreens.camera).toBe('camera_pocket_mode');
  });

  it('a saved state of the wrong shape starts the hints over instead of crashing', () => {
    const persist = (useHintsStore as unknown as { persist: { getOptions: () => { merge: (p: unknown, c: unknown) => { seen: unknown; cameraOpens: unknown } } } }).persist;
    const merged = persist.getOptions().merge({ seen: null, cameraOpens: 'x' }, useHintsStore.getState());
    expect(merged.seen).toEqual({});
    expect(merged.cameraOpens).toBe(0);
  });

  it('only persists what was seen and the camera opens', () => {
    useHintsStore.setState({ hydrated: true, seen: { preview_tag: 'x' }, cameraOpens: 3, sessionScreens: { preview: 'preview_tag' } });
    const persist = (useHintsStore as unknown as { persist: { getOptions: () => { partialize: (s: unknown) => unknown } } }).persist;
    expect(persist.getOptions().partialize(useHintsStore.getState())).toEqual({ seen: { preview_tag: 'x' }, cameraOpens: 3 });
  });
});

describe('HintBubble', () => {
  it('dismisses only from its labelled "Entendi" button', async () => {
    const onDismiss = jest.fn();
    const { getByTestId, getByText } = await render(
      <HintBubble text="Segure um vídeo" onDismiss={onDismiss} arrow="up-end" arrowInset={40} testID="hint" />,
    );
    expect(getByText('Segure um vídeo')).toBeTruthy();
    const button = getByTestId('hint-dismiss');
    expect(button.props.accessibilityRole).toBe('button');
    expect(button.props.accessibilityLabel).toBe('Entendi, fechar a dica');
    await fireEvent.press(button);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
