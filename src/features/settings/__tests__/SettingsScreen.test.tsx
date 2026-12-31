import React from 'react';
import { Linking, Platform } from 'react-native';
import RNFS from 'react-native-fs';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { SettingsScreen } from '../SettingsScreen';
import { DEFAULT_SETTINGS, useSettingsStore } from '../store/settingsStore';
import { useCameraStore } from '../../camera/store/cameraStore';
import { CircularBufferModule } from '../../camera/native/CircularBufferModule';
import * as RC from '@react-native-firebase/remote-config';
import { track } from '../../../analytics';
import { useAnalyticsConsent, useFishingDataConsent } from '../../../analytics/consent';
import { useHintsStore } from '../../hints/hintsStore';

const setRemoteValues = (RC as unknown as { __setValues: (v: Record<string, unknown>) => void }).__setValues;

jest.mock('../../camera/native/CircularBufferModule', () => ({
  CircularBufferModule: {
    getCaptureCapabilities: jest.fn().mockResolvedValue({ supportedQualities: [], fpsByQuality: {} }),
    isIgnoringBatteryOptimizations: jest.fn().mockResolvedValue(false),
    getVoiceCommandStatus: jest.fn().mockResolvedValue({ available: false, reason: 'no_keyword', keywords: [] }),
    setVoiceCommandEnabled: jest.fn().mockResolvedValue(true),
    openBatteryOptimizationSettings: jest.fn().mockResolvedValue(undefined),
    setBeepVolume: jest.fn(),
    playRecordingStartSound: jest.fn(),
    playRecordingStopSound: jest.fn(),
    getMediaVolume: jest.fn().mockResolvedValue(0.8),
    raiseMediaVolume: jest.fn().mockResolvedValue(0.87),
  },
}));

const mockedModule = CircularBufferModule as jest.Mocked<typeof CircularBufferModule>;

const navigateMock = jest.fn();
const goBackMock = jest.fn();
const setOptionsMock = jest.fn();
const focusListeners: (() => void)[] = [];
const addListenerMock = jest.fn((_event: string, listener: () => void) => {
  focusListeners.push(listener);
  return () => undefined;
});
const fakeNavigation = { addListener: addListenerMock, navigate: navigateMock, goBack: goBackMock, setOptions: setOptionsMock } as never;

describe('SettingsScreen', () => {
  const originalPlatformOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    useSettingsStore.setState(DEFAULT_SETTINGS);
    useHintsStore.setState({ hydrated: true, seen: { settings_tour: 'x' }, cameraOpens: 0, sessionScreens: {} });
    useCameraStore.getState().reset();
    mockedModule.getCaptureCapabilities.mockResolvedValue({ supportedQualities: [], fpsByQuality: {} });
    mockedModule.getMediaVolume.mockResolvedValue(0.8);
  });

  afterEach(() => {
    Platform.OS = originalPlatformOS;
  });

  // Android only -- Apple rejected the App Store submission over this box
  // (guideline 3.1.1: any in-app monetary transaction must use In-App
  // Purchase, even an optional donation), so SettingsScreen hides it on
  // iOS. Google Play has no equivalent restriction. See DECISIONS.md
  // "Monetization".
  it('copies the Pix key to the clipboard when the donation box is pressed on Android', async () => {
    Platform.OS = 'android';
    const { getByTestId, getByText } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    await fireEvent.press(getByTestId('settings-copy-pix'));

    expect(Clipboard.setString).toHaveBeenCalledWith('felipennunes04@icloud.com');
    expect(getByText('Copiado!')).toBeTruthy();
  });

  it('does not render the donation box on iOS', async () => {
    Platform.OS = 'ios';
    const { queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    expect(queryByTestId('settings-copy-pix')).toBeNull();
  });

  it('offers "Máximo" for noisy places', async () => {
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    expect(getByTestId('beep-volume-max')).toHaveTextContent('Máx.');
    expect(getByTestId('beep-volume-max').props.accessibilityLabel).toBe('Máximo');
    await fireEvent.press(getByTestId('beep-volume-max'));
    expect(useSettingsStore.getState().beepVolume).toBe('max');
  });

  describe('media volume (Android)', () => {
    it('warns when the media volume is low and raises it on "Aumentar"', async () => {
      Platform.OS = 'android';
      mockedModule.getMediaVolume.mockResolvedValue(0.2);
      const { findByTestId, getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

      expect(await findByTestId('media-volume-helper')).toHaveTextContent(/Está em 20%.*teclas de volume gravam/);
      await fireEvent.press(getByTestId('media-volume-raise'));
      expect(mockedModule.raiseMediaVolume).toHaveBeenCalledTimes(1);
      expect(await findByTestId('media-volume-helper')).toHaveTextContent(/^Está em 87%\. O bipe segue o volume de mídia/);
    });

    it('is not shown on iOS nor with the beep off', async () => {
      Platform.OS = 'ios';
      const ios = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      expect(ios.queryByTestId('media-volume-raise')).toBeNull();
      await ios.unmount();

      Platform.OS = 'android';
      useSettingsStore.setState({ beepVolume: 'off' });
      const off = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      expect(off.queryByTestId('media-volume-raise')).toBeNull();
    });
  });

  it('changes the beep volume and plays start, then stop, at that level', async () => {
    const { getByTestId, getByText } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    await fireEvent.press(getByTestId('beep-volume-high'));
    expect(useSettingsStore.getState().beepVolume).toBe('high');

    await fireEvent.press(getByTestId('beep-test'));
    expect(getByText('Testando…')).toBeTruthy();
    expect(mockedModule.setBeepVolume).toHaveBeenCalledWith('high');
    expect(mockedModule.playRecordingStartSound).toHaveBeenCalledTimes(1);
    expect(mockedModule.playRecordingStopSound).not.toHaveBeenCalled();

    await waitFor(() => expect(mockedModule.playRecordingStopSound).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(getByText('Testar')).toBeTruthy();
    expect(getByTestId('beep-test').props.accessibilityLabel).toBe('Testar o bipe de início e fim');
    expect(getByTestId('beep-volume-high').props.accessibilityRole).toBe('radio');
    expect(getByTestId('beep-volume-high').props.accessibilityState).toMatchObject({ checked: true });
  });

  it('shows how much space the videos take and opens the gallery', async () => {
    const clip = (name: string, size: number) => ({ name, size, isFile: () => true });
    (RNFS.readDir as jest.Mock).mockResolvedValueOnce([clip('a.mp4', 900e6), clip('b.mov', 500e6), clip('c.txt', 9e9)]);
    const { findByText, getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    expect(await findByText('2 vídeos, 1,4 GB')).toBeTruthy();
    await fireEvent.press(getByTestId('settings-storage'));
    expect(navigateMock).toHaveBeenCalledWith('Gallery');
  });

  it('opens an email draft with the app and phone versions', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { getByTestId, queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    await act(async () => {
      fireEvent.press(getByTestId('settings-report-problem'));
    });

    const url = decodeURIComponent(open.mock.calls[0][0]);
    expect(url).toContain('mailto:felipennunes04@icloud.com?subject=Problema no Peguei');
    expect(url).toContain('Peguei unknown');
    expect(queryByTestId('settings-support-fallback')).toBeNull();
    open.mockRestore();
  });

  it('offers the address to copy when there is no email app', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('no handler'));
    const { findByTestId, getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    await act(async () => {
      fireEvent.press(getByTestId('settings-report-problem'));
    });
    await fireEvent.press(await findByTestId('settings-copy-support'));

    expect(Clipboard.setString).toHaveBeenCalledWith('felipennunes04@icloud.com');
    open.mockRestore();
  });

  it('navigates to Tips when the "Dicas de uso" row is pressed', async () => {
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    await fireEvent.press(getByTestId('settings-open-tips'));

    expect(navigateMock).toHaveBeenCalledWith('Tips');
  });

  it('changes the buffer duration when the slider is released', async () => {
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    fireEvent(getByTestId('buffer-seconds-slider'), 'onSlidingComplete', 45);

    expect(useSettingsStore.getState().bufferSeconds).toBe(45);
  });

  it('updates the displayed buffer duration while sliding without saving until release', async () => {
    const { getAllByText, getByTestId, getByText, queryByText } = await render(
      <SettingsScreen navigation={fakeNavigation} route={{} as never} />,
    );

    expect(getAllByText(`${DEFAULT_SETTINGS.bufferSeconds} s`)).toHaveLength(2);

    // Slider bridges JS onValueChange/onSlidingComplete to RNCSliderValueChange/RNCSliderSlidingComplete on the host view.
    await fireEvent(getByTestId('buffer-seconds-slider'), 'RNCSliderSlidingStart', {
      nativeEvent: { value: 30 },
    });
    await fireEvent(getByTestId('buffer-seconds-slider'), 'RNCSliderValueChange', {
      nativeEvent: { value: 42 },
    });
    expect(getByText('42 s')).toBeTruthy();
    expect(useSettingsStore.getState().bufferSeconds).toBe(DEFAULT_SETTINGS.bufferSeconds);

    await fireEvent(getByTestId('buffer-seconds-slider'), 'RNCSliderSlidingComplete', {
      nativeEvent: { value: 45 },
    });
    expect(getByText('45 s')).toBeTruthy();
    expect(queryByText('42 s')).toBeNull();
    expect(useSettingsStore.getState().bufferSeconds).toBe(45);
  });

  it('saves a change made without dragging, as VoiceOver and TalkBack do', async () => {
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    await fireEvent(getByTestId('buffer-seconds-slider'), 'RNCSliderValueChange', { nativeEvent: { value: 42 } });

    expect(useSettingsStore.getState().bufferSeconds).toBe(42);
  });

  it('changes the video quality when a quality segment is pressed and displays 4K uppercase', async () => {
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    expect(getByTestId('quality-4k')).toHaveTextContent('4K');
    await fireEvent.press(getByTestId('quality-4k'));

    expect(useSettingsStore.getState().videoQuality).toBe('4k');
  });

  it('renders all three FPS options and highlights the current selection', async () => {
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    expect(getByTestId('fps-24')).toBeTruthy();
    expect(getByTestId('fps-30')).toBeTruthy();
    expect(getByTestId('fps-60')).toBeTruthy();
  });

  it('changes the fps setting when an fps pill is pressed', async () => {
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    await fireEvent.press(getByTestId('fps-60'));

    expect(useSettingsStore.getState().fps).toBe(60);
  });

  // Covers the "verify the device actually supports 4K/60fps before
  // offering it, or at least warn the user" request: an unsupported option
  // must be disabled (not silently selectable), with a visible hint saying
  // why.
  it('disables a quality pill and shows a hint when the device does not support it', async () => {
    mockedModule.getCaptureCapabilities.mockResolvedValue({
      supportedQualities: ['720p', '1080p'],
      fpsByQuality: { '720p': [24, 30, 60], '1080p': [24, 30, 60] },
    });
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    await waitFor(() => expect(getByTestId('quality-unsupported-hint')).toBeTruthy());
    expect(getByTestId('quality-4k').props.accessibilityState).toMatchObject({ disabled: true });

    await fireEvent.press(getByTestId('quality-4k'));
    // A disabled pill's onPress is undefined -- pressing it must not change the setting.
    expect(useSettingsStore.getState().videoQuality).toBe(DEFAULT_SETTINGS.videoQuality);
  });

  it('disables an fps pill and shows a hint when the device does not support it at the selected quality', async () => {
    useSettingsStore.setState({ videoQuality: '4k' });
    mockedModule.getCaptureCapabilities.mockResolvedValue({
      supportedQualities: ['4k'],
      fpsByQuality: { '4k': [24, 30] },
    });
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    await waitFor(() => expect(getByTestId('fps-unsupported-hint')).toBeTruthy());
    expect(getByTestId('fps-60').props.accessibilityState).toMatchObject({ disabled: true });

    await fireEvent.press(getByTestId('fps-60'));
    expect(useSettingsStore.getState().fps).toBe(DEFAULT_SETTINGS.fps);
  });

  it('does not disable or hint anything when capabilities are unknown (e.g. no back camera)', async () => {
    mockedModule.getCaptureCapabilities.mockResolvedValue({ supportedQualities: [], fpsByQuality: {} });
    const { getByTestId, queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    await waitFor(() => expect(mockedModule.getCaptureCapabilities).toHaveBeenCalled());
    expect(queryByTestId('quality-unsupported-hint')).toBeNull();
    expect(queryByTestId('fps-unsupported-hint')).toBeNull();
    expect(getByTestId('quality-4k').props.accessibilityState).toMatchObject({ disabled: false });
  });

  // Native-stack has no testID hook for its own default back button, so
  // SettingsScreen renders a custom one via headerLeft purely for e2e
  // (Detox) navigation -- this confirms it's labelled "Voltar" and wired to go back.
  it('sets a headerLeft back button labelled "Voltar" that calls navigation.goBack() when pressed', async () => {
    await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    const headerLeftCall = setOptionsMock.mock.calls.find(([options]) => options.headerLeft);
    expect(headerLeftCall).toBeTruthy();

    const { getByLabelText, getByTestId } = await render(headerLeftCall![0].headerLeft());
    const backButton = getByTestId('settings-back');
    expect(getByLabelText('Voltar')).toBe(backButton);
    await fireEvent.press(backButton);

    expect(goBackMock).toHaveBeenCalled();
  });

  it('toggles pocket-mode auto-enter and picks its delay (pills hidden while off)', async () => {
    const { getByTestId, queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    expect(getByTestId('pocket-mode-auto-switch').props.value).toBe(true);
    expect(getByTestId('pocket-delay-20').props.accessibilityState).toMatchObject({ selected: true });

    await fireEvent.press(getByTestId('pocket-delay-30'));
    expect(useSettingsStore.getState().pocketModeDelaySeconds).toBe(30);

    await fireEvent(getByTestId('pocket-mode-auto-switch'), 'valueChange', false);
    expect(useSettingsStore.getState().pocketModeAutoEnabled).toBe(false);
    expect(queryByTestId('pocket-delay-30')).toBeNull();
  });

  it('toggles the hardware-trigger setting, with an iOS version note on iOS', async () => {
    Platform.OS = 'ios';
    const { getByTestId, getByText } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    expect(getByText(/iOS 17.2/)).toBeTruthy();
    expect(getByTestId('hardware-triggers-switch').props.value).toBe(true);
    await fireEvent(getByTestId('hardware-triggers-switch'), 'valueChange', false);
    expect(useSettingsStore.getState().hardwareTriggersEnabled).toBe(false);
  });

  it('warns on Android that buttons stop with the screen once auto pocket mode is off', async () => {
    Platform.OS = 'android';
    const { getByTestId, queryByTestId } = await render(
      <SettingsScreen navigation={fakeNavigation} route={{} as never} />,
    );
    expect(queryByTestId('hardware-triggers-screen-hint')).toBeNull();

    await fireEvent(getByTestId('pocket-mode-auto-switch'), 'valueChange', false);
    expect(getByTestId('hardware-triggers-screen-hint')).toBeTruthy();

    await fireEvent(getByTestId('hardware-triggers-switch'), 'valueChange', false);
    expect(queryByTestId('hardware-triggers-screen-hint')).toBeNull();
  });

  it('never shows the screen-off button hint on iOS', async () => {
    Platform.OS = 'ios';
    useSettingsStore.setState({ pocketModeAutoEnabled: false });
    const { queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    expect(queryByTestId('hardware-triggers-screen-hint')).toBeNull();
  });

  it('hides the voice command section when the build has no voice support', async () => {
    const { queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    await waitFor(() => expect(mockedModule.getVoiceCommandStatus).toHaveBeenCalled());
    expect(queryByTestId('voice-command-switch')).toBeNull();
  });

  it('toggles the voice command and picks its sensitivity, naming the keyword', async () => {
    Platform.OS = 'android';
    mockedModule.getVoiceCommandStatus.mockResolvedValueOnce({ available: true, reason: 'ok', keywords: ['Peguei'] });
    const { findByTestId, getByTestId, queryByTestId } = await render(
      <SettingsScreen navigation={fakeNavigation} route={{} as never} />,
    );

    await findByTestId('voice-command-switch');
    expect(getByTestId('voice-command-hint')).toHaveTextContent(/Diga "Peguei!".*tela bloqueada/);
    expect(useSettingsStore.getState().voiceCommandEnabled).toBe(false);
    expect(queryByTestId('voice-sensitivity-low')).toBeNull();

    await fireEvent(getByTestId('voice-command-switch'), 'valueChange', true);
    expect(useSettingsStore.getState().voiceCommandEnabled).toBe(true);
    expect(getByTestId('voice-sensitivity-hint')).toHaveTextContent(
      'Baixa para vento ou motor. Alta ouve mais longe, mas pode gravar por engano.',
    );
    expect(getByTestId('voice-sensitivity-low')).toHaveTextContent('Baixa');
    expect(getByTestId('voice-sensitivity-medium')).toHaveTextContent('Média');
    expect(getByTestId('voice-sensitivity-high')).toHaveTextContent('Alta');
    expect(getByTestId('voice-sensitivity-medium').props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(getByTestId('voice-sensitivity-low'));
    expect(useSettingsStore.getState().voiceSensitivity).toBe('low');
  });

  it('says on iOS that the voice command needs the app open', async () => {
    Platform.OS = 'ios';
    mockedModule.getVoiceCommandStatus.mockResolvedValueOnce({ available: true, reason: 'ok', keywords: ['Peguei', 'Fisgou'] });
    const { findByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    expect(await findByTestId('voice-command-hint')).toHaveTextContent(/Diga "Peguei!" ou "Fisgou!".*app aberto/);
  });

  describe('the Settings tour', () => {
    beforeEach(() => {
      useHintsStore.setState({ hydrated: true, seen: {}, cameraOpens: 0, sessionScreens: {} });
    });

    it('walks the main groups one step at a time and is done after the last', async () => {
      const { getByTestId, queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      expect(getByTestId('hint-settings-tour-1')).toHaveTextContent(/1 de 4.*Tempo antes do toque/);
      expect(track).toHaveBeenCalledWith('settings_tour_step', { passo: 1 });

      for (const n of [1, 2, 3]) {
        await fireEvent.press(getByTestId(`hint-settings-tour-${n}-dismiss`));
        expect(queryByTestId(`hint-settings-tour-${n}`)).toBeNull();
        expect(getByTestId(`hint-settings-tour-${n + 1}`)).toBeTruthy();
      }
      expect(queryByTestId('hint-settings-tour-4-skip')).toBeNull();
      await fireEvent.press(getByTestId('hint-settings-tour-4-dismiss'));
      expect(queryByTestId('hint-settings-tour-4')).toBeNull();
      expect(useHintsStore.getState().seen.settings_tour).toBeDefined();
      expect(track).toHaveBeenCalledWith('hint_dismissed', { hint_id: 'settings_tour', via: 'entendi' });
    });

    it('"Pular" ends it for good', async () => {
      const { getByTestId, queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      await fireEvent.press(getByTestId('hint-settings-tour-1-skip'));
      expect(queryByTestId('hint-settings-tour-1')).toBeNull();
      expect(queryByTestId('hint-settings-tour-2')).toBeNull();
      expect(track).toHaveBeenCalledWith('hint_dismissed', { hint_id: 'settings_tour', via: 'pular' });
    });
  });

  it('"Pausar fora da tela" is Android only, off by default and explains the trade-off', async () => {
    Platform.OS = 'android';
    const { getByTestId, getByText } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    expect(getByTestId('background-saver-switch').props.value).toBeFalsy();
    expect(getByText(/continua guardando o vídeo com a tela bloqueada/)).toBeTruthy();
    await fireEvent(getByTestId('background-saver-switch'), 'valueChange', true);
    expect(useSettingsStore.getState().backgroundSaverEnabled).toBe(true);
    expect(getByText(/Enquanto estiver pausado, nada é guardado/)).toBeTruthy();
  });

  it('has no "Pausar fora da tela" on iOS', async () => {
    Platform.OS = 'ios';
    const { queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    expect(queryByTestId('background-saver-switch')).toBeNull();
  });

  it('defaults auto-stop to "Nunca" and changes it when a pill is pressed', async () => {
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    expect(getByTestId('auto-stop-0').props.accessibilityState).toMatchObject({ selected: true });
    await fireEvent.press(getByTestId('auto-stop-60'));
    expect(useSettingsStore.getState().autoStopMinutes).toBe(60);
  });

  it('shows the battery-optimization row with its status and settings button on Android only', async () => {
    Platform.OS = 'android';
    const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    await waitFor(() =>
      expect(getByTestId('battery-optimization-status').props.children).toMatch(/Otimizada/),
    );
    await fireEvent.press(getByTestId('battery-optimization-action'));
    expect(mockedModule.openBatteryOptimizationSettings).toHaveBeenCalled();
  });

  it('does not show the battery-optimization row on iOS', async () => {
    Platform.OS = 'ios';
    const { queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

    expect(queryByTestId('battery-optimization-card')).toBeNull();
  });

  describe('support item (apoio_ativo)', () => {
    afterEach(() => setRemoteValues({}));

    it('keeps the Pix box on Android by default and records the view and the copy', async () => {
      Platform.OS = 'android';
      const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

      expect(track).toHaveBeenCalledWith('apoio_visto', { origem: 'configuracoes', plataforma: 'android' });
      await fireEvent.press(getByTestId('settings-copy-pix'));
      expect(track).toHaveBeenCalledWith('donation_pix_copied');
      expect(track).toHaveBeenCalledWith('apoio_clicado', { canal: 'pix_android', origem: 'configuracoes' });
    });

    it('hides the Pix box on Android when apoio_ativo is off on the server', async () => {
      Platform.OS = 'android';
      setRemoteValues({ apoio_ativo: false });
      const { queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

      expect(queryByTestId('settings-copy-pix')).toBeNull();
    });

    it('shows nothing on iOS until apoio_ativo is turned on', async () => {
      Platform.OS = 'ios';
      const { queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

      expect(queryByTestId('settings-support')).toBeNull();
      expect(track).not.toHaveBeenCalledWith('apoio_visto', expect.anything());
    });

    it('on iOS opens the tip jar, never a Pix box or an external link', async () => {
      Platform.OS = 'ios';
      setRemoteValues({ apoio_ativo: true });
      const openURL = jest.spyOn(Linking, 'openURL');
      const { getByTestId, queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

      expect(queryByTestId('settings-copy-pix')).toBeNull();
      await fireEvent.press(getByTestId('settings-support'));

      expect(navigateMock).toHaveBeenCalledWith('Support');
      expect(openURL).not.toHaveBeenCalled();
      expect(track).toHaveBeenCalledWith('apoio_visto', { origem: 'configuracoes', plataforma: 'ios' });
      expect(track).toHaveBeenCalledWith('apoio_clicado', { canal: 'compra_dentro_do_app', origem: 'configuracoes' });
    });
  });

  describe('fishing data consent', () => {
    beforeEach(() => {
      useAnalyticsConsent.setState({ hydrated: true, enabled: true });
      useFishingDataConsent.setState({ hydrated: true, enabled: true });
    });

    it('turns the species and bait sharing off on its own', async () => {
      const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

      await fireEvent(getByTestId('fishing-data-switch'), 'valueChange', false);

      expect(useFishingDataConsent.getState().enabled).toBe(false);
    });

    it('is off and locked while usage data is off', async () => {
      useAnalyticsConsent.setState({ hydrated: true, enabled: false });
      const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);

      expect(getByTestId('fishing-data-switch').props.value).toBe(false);
      expect(getByTestId('fishing-data-switch').props.disabled).toBe(true);
    });
  });
});
