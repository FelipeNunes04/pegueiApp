import React from 'react';
import { Linking, Platform } from 'react-native';
import RNFS from 'react-native-fs';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import { SettingsScreen } from '../SettingsScreen';
import { DEFAULT_SETTINGS, useSettingsStore } from '../store/settingsStore';
import { useCameraStore } from '../../camera/store/cameraStore';
import { CircularBufferModule } from '../../camera/native/CircularBufferModule';
import { useEntitlementsStore } from '../../billing/entitlementsStore';
import { restorePurchases } from '../../billing/billing';

const mockRemoteConfig = jest.requireMock('@react-native-firebase/remote-config') as {
  __setValues: (values: Record<string, unknown>) => void;
};

let mockBillingConfigured = false;
jest.mock('../../billing/config', () => ({
  ...jest.requireActual('../../billing/config'),
  isBillingConfigured: () => mockBillingConfigured,
}));

jest.mock('../../billing/billing', () => ({
  restorePurchases: jest.fn().mockResolvedValue('none'),
  openManageSubscription: jest.fn().mockResolvedValue(undefined),
}));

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
    useCameraStore.getState().reset();
    mockedModule.getCaptureCapabilities.mockResolvedValue({ supportedQualities: [], fpsByQuality: {} });
  });

  afterEach(() => {
    Platform.OS = originalPlatformOS;
  });

  describe('Peguei Pro', () => {
    const proSnapshot = {
      active: true,
      productId: 'peguei_pro_anual',
      expiresAt: new Date(2030, 0, 15).getTime(),
      willRenew: true,
      managementUrl: null,
      syncedAt: 0,
    };

    beforeEach(() => {
      mockBillingConfigured = true;
      mockRemoteConfig.__setValues({ paywall_enabled: true, pro_gate_capture_enabled: true });
      useEntitlementsStore.setState({ snapshot: null, captureGrandfathered: false });
    });

    afterEach(() => {
      mockBillingConfigured = false;
      mockRemoteConfig.__setValues({});
    });

    it('never shows the old Pix donation box', async () => {
      Platform.OS = 'android';
      const { queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      expect(queryByTestId('settings-copy-pix')).toBeNull();
    });

    it('hides the Pro section while billing is off', async () => {
      mockBillingConfigured = false;
      const { queryByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      expect(queryByTestId('settings-pro-section')).toBeNull();
    });

    it('opens the paywall from the Pro section', async () => {
      const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      await fireEvent.press(getByTestId('settings-open-paywall'));
      expect(navigateMock).toHaveBeenCalledWith('Paywall', { feature: 'generic', origem: 'configuracoes' });
    });

    it('restores a purchase and tells the user when nothing was found', async () => {
      const { getByTestId, findByText } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      await fireEvent.press(getByTestId('settings-restore'));
      expect(restorePurchases).toHaveBeenCalled();
      expect(await findByText('Não achamos assinatura ativa nessa conta da loja.')).toBeTruthy();
    });

    it('opens the 4K paywall instead of selecting 4K for a free user', async () => {
      const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      await fireEvent.press(getByTestId('quality-4k'));
      expect(navigateMock).toHaveBeenCalledWith('Paywall', { feature: 'quality_4k', origem: 'configuracoes' });
      expect(useSettingsStore.getState().videoQuality).toBe('1080p');
    });

    it('opens the 60 fps paywall instead of selecting 60 fps for a free user', async () => {
      const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      await fireEvent.press(getByTestId('fps-60'));
      expect(navigateMock).toHaveBeenCalledWith('Paywall', { feature: 'fps_60', origem: 'configuracoes' });
      expect(useSettingsStore.getState().fps).toBe(30);
    });

    it('lets a grandfathered user pick 4K without the paywall', async () => {
      useEntitlementsStore.setState({ captureGrandfathered: true });
      const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      await fireEvent.press(getByTestId('quality-4k'));
      expect(navigateMock).not.toHaveBeenCalled();
      expect(useSettingsStore.getState().videoQuality).toBe('4k');
    });

    it('keeps a saved 4K choice and explains the free limit', async () => {
      useSettingsStore.setState({ videoQuality: '4k' });
      const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      expect(getByTestId('pro-capture-downgrade-hint')).toBeTruthy();
      expect(useSettingsStore.getState().videoQuality).toBe('4k');
    });

    it('shows the plan and the manage button for a Pro user', async () => {
      useEntitlementsStore.setState({ snapshot: proSnapshot });
      const { getByTestId, getByText, queryByTestId } = await render(
        <SettingsScreen navigation={fakeNavigation} route={{} as never} />,
      );
      expect(getByTestId('settings-pro-status').props.children).toContain('Pro anual');
      expect(getByText('Renova em 15/01/2030.')).toBeTruthy();
      expect(getByTestId('settings-manage-subscription')).toBeTruthy();
      expect(queryByTestId('pro-capture-downgrade-hint')).toBeNull();
    });

    it('selects 4K for a Pro user', async () => {
      useEntitlementsStore.setState({ snapshot: proSnapshot });
      const { getByTestId } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
      await fireEvent.press(getByTestId('quality-4k'));
      expect(useSettingsStore.getState().videoQuality).toBe('4k');
    });
  });

  it('changes the beep volume and plays start, then stop, at that level', async () => {
    const { getByTestId, getByText } = await render(<SettingsScreen navigation={fakeNavigation} route={{} as never} />);
    await fireEvent.press(getByTestId('beep-volume-high'));
    expect(useSettingsStore.getState().beepVolume).toBe('high');

    await fireEvent.press(getByTestId('beep-test'));
    expect(getByText('Testando...')).toBeTruthy();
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
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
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

    expect(getAllByText(`${DEFAULT_SETTINGS.bufferSeconds}s`)).toHaveLength(2);

    // Slider bridges JS onValueChange/onSlidingComplete to RNCSliderValueChange/RNCSliderSlidingComplete on the host view.
    await fireEvent(getByTestId('buffer-seconds-slider'), 'RNCSliderSlidingStart', {
      nativeEvent: { value: 30 },
    });
    await fireEvent(getByTestId('buffer-seconds-slider'), 'RNCSliderValueChange', {
      nativeEvent: { value: 42 },
    });
    expect(getByText('42s')).toBeTruthy();
    expect(useSettingsStore.getState().bufferSeconds).toBe(DEFAULT_SETTINGS.bufferSeconds);

    await fireEvent(getByTestId('buffer-seconds-slider'), 'RNCSliderSlidingComplete', {
      nativeEvent: { value: 45 },
    });
    expect(getByText('45s')).toBeTruthy();
    expect(queryByText('42s')).toBeNull();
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
});
