import React from 'react';
import { AccessibilityInfo, Dimensions, Linking, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as RC from '@react-native-firebase/remote-config';
import { act, fireEvent, render } from '@testing-library/react-native';
import { track } from '../../../analytics';
import { CONVITE_ANNOUNCEMENT, PescaCertaConviteCard } from '../components/PescaCertaConviteCard';
import { PESCA_CERTA_CONVITE_LANDING_URL, PESCA_CERTA_FORECAST_URL } from '../pescaCerta';
import { CONVITE_COOLDOWN_MS, getConviteState, recordConviteVideoSaved } from '../pescaCertaConvite';
import {
  CONVITE_PENDING_TTL_MS,
  CONVITE_POST_SAVE_DELAY_MS,
  usePescaCertaConvite,
} from '../usePescaCertaConvite';

const setValues = (RC as unknown as { __setValues: (v: Record<string, unknown>) => void }).__setValues;

function ConviteHarness({
  savedCount,
  canShow = true,
  isRecordingOrSaving = false,
  onActions,
}: {
  savedCount: number;
  canShow?: boolean;
  isRecordingOrSaving?: boolean;
  onActions?: (actions: ReturnType<typeof usePescaCertaConvite>) => void;
}) {
  const convite = usePescaCertaConvite({ savedCount, canShow, isRecordingOrSaving });
  onActions?.(convite);
  return <PescaCertaConviteCard visible={convite.visible} onAccept={convite.accept} onDismiss={convite.dismiss} />;
}

describe('PescaCertaConviteCard', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
    setValues({});
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('renders nothing and does not announce when visible is false', async () => {
    const announceSpy = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const { queryByTestId } = await render(
      <PescaCertaConviteCard visible={false} onAccept={jest.fn()} onDismiss={jest.fn()} />,
    );
    expect(queryByTestId('pesca-certa-convite-card')).toBeNull();
    expect(announceSpy).not.toHaveBeenCalled();
  });

  it('renders exact pt-BR copy, announces for VoiceOver without liveRegion double-read, and fires callbacks', async () => {
    const announceSpy = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const onAccept = jest.fn();
    const onDismiss = jest.fn();
    const { getByText, getByTestId, getByRole } = await render(
      <PescaCertaConviteCard visible onAccept={onAccept} onDismiss={onDismiss} />,
    );

    expect(getByRole('header')).toHaveTextContent('Sábado vai dar peixe?');
    expect(
      getByText('Veja a nota de pesca de hoje e dos próximos dias para o seu rio, no Pesca Certa. É grátis.'),
    ).toBeTruthy();
    expect(announceSpy).toHaveBeenCalledTimes(1);
    expect(announceSpy).toHaveBeenCalledWith(CONVITE_ANNOUNCEMENT);
    // Avoids Android TalkBack reading the card twice (announceForAccessibility + liveRegion).
    expect(getByTestId('pesca-certa-convite-card').props.accessibilityLiveRegion).toBeUndefined();

    await fireEvent.press(getByTestId('pesca-certa-convite-accept'));
    expect(onAccept).toHaveBeenCalledTimes(1);

    await fireEvent.press(getByTestId('pesca-certa-convite-dismiss'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('constrains card maxHeight on short/landscape viewports and large fonts', async () => {
    const original = Dimensions.get('window');
    try {
      await act(async () => {
        Dimensions.set({ window: { ...original, width: 800, height: 360, fontScale: 1.6 } });
      });
      const { getByTestId } = await render(
        <PescaCertaConviteCard visible onAccept={jest.fn()} onDismiss={jest.fn()} />,
      );

      const surfaceStyle = StyleSheet.flatten(getByTestId('pesca-certa-convite-surface').props.style);
      expect(surfaceStyle.maxHeight).toBeLessThanOrEqual(162);
      expect(surfaceStyle.overflow).toBe('hidden');
    } finally {
      await act(async () => {
        Dimensions.set({ window: original });
      });
    }
  });

  it('shows after the 2nd save delay, tracks visto, and falls back to store landing on accept', async () => {
    jest.useFakeTimers();
    setValues({ pesca_certa_convite_enabled: true });
    await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);

    const openSpy = jest
      .spyOn(Linking, 'openURL')
      .mockRejectedValueOnce(new Error('not installed'))
      .mockResolvedValueOnce(undefined);

    const { rerender, getByTestId, queryByTestId } = await render(<ConviteHarness savedCount={1} />);
    await rerender(<ConviteHarness savedCount={2} />);

    // Not shown before the save checkmark flash finishes.
    expect(queryByTestId('pesca-certa-convite-card')).toBeNull();

    await act(async () => {
      jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
    });

    expect(getByTestId('pesca-certa-convite-card')).toBeTruthy();
    expect(track).toHaveBeenCalledWith('pesca_certa_convite_visto');

    await act(async () => {
      fireEvent.press(getByTestId('pesca-certa-convite-accept'));
    });

    expect(queryByTestId('pesca-certa-convite-card')).toBeNull();
    expect(openSpy).toHaveBeenNthCalledWith(1, PESCA_CERTA_FORECAST_URL);
    expect(openSpy).toHaveBeenNthCalledWith(2, PESCA_CERTA_CONVITE_LANDING_URL);
    expect(track).toHaveBeenCalledWith('pesca_certa_convite_clicado', { destino: 'loja' });
  });

  it('permanently suppresses future invites when the "app" outcome opens Pesca Certa', async () => {
    jest.useFakeTimers();
    setValues({ pesca_certa_convite_enabled: true });
    await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);

    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    const { rerender, getByTestId, queryByTestId } = await render(<ConviteHarness savedCount={1} />);
    await rerender(<ConviteHarness savedCount={2} />);

    await act(async () => {
      jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
    });

    await act(async () => {
      fireEvent.press(getByTestId('pesca-certa-convite-accept'));
    });

    expect(openSpy).toHaveBeenCalledWith(PESCA_CERTA_FORECAST_URL);
    expect(track).toHaveBeenCalledWith('pesca_certa_convite_clicado', { destino: 'app' });
    expect((await getConviteState()).pescaCertaInstalled).toBe(true);

    // Advance well past the 7-day cooldown and save another video: must never appear again.
    jest.advanceTimersByTime(CONVITE_COOLDOWN_MS * 2);
    await recordConviteVideoSaved();
    await rerender(<ConviteHarness savedCount={3} />);
    await act(async () => {
      jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
    });

    expect(queryByTestId('pesca-certa-convite-card')).toBeNull();
  });

  it('does not burn a click when openURL fails ("falhou")', async () => {
    jest.useFakeTimers();
    setValues({ pesca_certa_convite_enabled: true });
    await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);

    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('cannot open'));

    const { rerender, getByTestId } = await render(<ConviteHarness savedCount={1} />);
    await rerender(<ConviteHarness savedCount={2} />);
    await act(async () => {
      jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
    });
    await act(async () => {
      fireEvent.press(getByTestId('pesca-certa-convite-accept'));
    });

    const state = await getConviteState();
    expect(state.verNotaClicks).toBe(0);
    expect(state.pescaCertaInstalled).toBe(false);
    expect(track).not.toHaveBeenCalledWith('pesca_certa_convite_clicado', expect.anything());
  });

  it('guards accept and dismiss against synchronous double taps', async () => {
    jest.useFakeTimers();
    setValues({ pesca_certa_convite_enabled: true });
    await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);

    let latest: ReturnType<typeof usePescaCertaConvite> | null = null;
    const { rerender } = await render(<ConviteHarness savedCount={1} onActions={c => (latest = c)} />);
    await rerender(<ConviteHarness savedCount={2} onActions={c => (latest = c)} />);
    await act(async () => {
      jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
    });

    await act(async () => {
      latest!.accept();
      latest!.accept();
      latest!.dismiss();
    });

    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(track).not.toHaveBeenCalledWith('pesca_certa_convite_dispensado');
  });

  it('drops a pending invite after 30 s if the screen stayed busy', async () => {
    jest.useFakeTimers();
    setValues({ pesca_certa_convite_enabled: true });
    await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);

    const { rerender, queryByTestId } = await render(<ConviteHarness savedCount={1} canShow={false} />);
    await rerender(<ConviteHarness savedCount={2} canShow={false} />);

    await act(async () => {
      jest.advanceTimersByTime(CONVITE_PENDING_TTL_MS + 1000);
    });

    await rerender(<ConviteHarness savedCount={2} canShow />);
    await act(async () => {
      jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
    });

    expect(queryByTestId('pesca-certa-convite-card')).toBeNull();
  });

  it('hides the card immediately when recording starts', async () => {
    jest.useFakeTimers();
    setValues({ pesca_certa_convite_enabled: true });
    await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);

    const { rerender, getByTestId, queryByTestId } = await render(<ConviteHarness savedCount={1} />);
    await rerender(<ConviteHarness savedCount={2} />);
    await act(async () => {
      jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
    });
    expect(getByTestId('pesca-certa-convite-card')).toBeTruthy();

    await rerender(<ConviteHarness savedCount={2} isRecordingOrSaving />);
    expect(queryByTestId('pesca-certa-convite-card')).toBeNull();
  });

  it('tracks pesca_certa_convite_dispensado when "Agora não" is pressed', async () => {
    jest.useFakeTimers();
    setValues({ pesca_certa_convite_enabled: true });
    await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);

    const { rerender, getByTestId, queryByTestId } = await render(<ConviteHarness savedCount={1} />);
    await rerender(<ConviteHarness savedCount={2} />);

    await act(async () => {
      jest.advanceTimersByTime(CONVITE_POST_SAVE_DELAY_MS);
    });

    await act(async () => {
      fireEvent.press(getByTestId('pesca-certa-convite-dismiss'));
    });

    expect(queryByTestId('pesca-certa-convite-card')).toBeNull();
    expect(track).toHaveBeenCalledWith('pesca_certa_convite_dispensado');
  });
});
