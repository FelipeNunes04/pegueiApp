import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import Clipboard from '@react-native-clipboard/clipboard';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  AUTO_STOP_OPTIONS,
  BEEP_VOLUME_OPTIONS,
  BUFFER_SECONDS_MAX,
  BUFFER_SECONDS_MIN,
  POCKET_MODE_DELAY_OPTIONS,
  VIDEO_FPS_OPTIONS,
  VOICE_SENSITIVITY_OPTIONS,
  type AutoStopMinutes,
  type BeepVolume,
  type RootStackParamList,
  type VideoQuality,
  type VoiceSensitivity,
} from '../../shared/types';
import { useSettingsStore } from './store/settingsStore';
import { useCameraStore } from '../camera/store/cameraStore';
import { isFpsSupported, isQualitySupported } from '../../shared/utils/captureCapabilities';
import { setAnalyticsEnabled, toggleInternalUser, track, useAnalyticsConsent } from '../../analytics';
import { version as appVersion } from '../../../package.json';
import { colors } from '../../shared/theme/colors';
import { BackArrowIcon } from '../../shared/components/icons';
import { BatteryOptimizationCard } from '../permissions/components/BatteryOptimizationCard';
import { useVoiceCommandAvailability } from '../camera/hooks/useVoiceCommand';
import { playStartFeedback, playStopFeedback } from '../camera/utils/recordingFeedback';
import { getClipsUsage } from '../../shared/utils/files';
import { SUPPORT_EMAIL, openProblemReport } from './support';
import {
  currentPlan,
  isPaywallEnabled,
  useEntitlementsStore,
  useIsPro,
  useProCapture,
} from '../billing/entitlementsStore';
import { openManageSubscription, restorePurchases } from '../billing/billing';
import { isFpsPro, isQualityPro, type ProFeature } from '../billing/planLimits';
import { SettingsGroup } from './components/SettingsGroup';
import { SettingLinkRow, SettingRow, SettingSwitchRow } from './components/SettingRow';
import { SegmentedControl, type SegmentedOption } from './components/SegmentedControl';
import { styles } from './SettingsScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

const QUALITY_OPTIONS: VideoQuality[] = ['720p', '1080p', '4k'];

const QUALITY_LABEL: Record<VideoQuality, string> = {
  '720p': '720p',
  '1080p': '1080p',
  '4k': '4K',
};

const AUTO_STOP_LABEL: Record<AutoStopMinutes, string> = {
  0: 'Nunca',
  30: '30 min',
  60: '1 h',
  120: '2 h',
};

const BEEP_VOLUME_LABEL: Record<BeepVolume, string> = {
  off: 'Sem som',
  low: 'Baixo',
  normal: 'Normal',
  high: 'Alto',
};

const VOICE_SENSITIVITY_LABEL: Record<VoiceSensitivity, string> = {
  low: 'Baixa',
  medium: 'Média',
  high: 'Alta',
};

const BEEP_TEST_GAP_MS = 1000;

const POCKET_DELAY_OPTIONS: readonly SegmentedOption<number>[] = POCKET_MODE_DELAY_OPTIONS.map(
  option => ({
    value: option,
    label: `${option}s`,
    testID: `pocket-delay-${option}`,
    accessibilityLabel: `Após ${option} segundos`,
  }),
);

const AUTO_STOP_SEGMENT_OPTIONS: readonly SegmentedOption<AutoStopMinutes>[] = AUTO_STOP_OPTIONS.map(
  option => ({
    value: option,
    label: AUTO_STOP_LABEL[option],
    testID: `auto-stop-${option}`,
  }),
);

const BEEP_SEGMENT_OPTIONS: readonly SegmentedOption<BeepVolume>[] = BEEP_VOLUME_OPTIONS.map(
  option => ({
    value: option,
    label: BEEP_VOLUME_LABEL[option],
    testID: `beep-volume-${option}`,
  }),
);

const VOICE_SENSITIVITY_SEGMENT_OPTIONS: readonly SegmentedOption<VoiceSensitivity>[] =
  VOICE_SENSITIVITY_OPTIONS.map(option => ({
    value: option,
    label: VOICE_SENSITIVITY_LABEL[option],
    testID: `voice-sensitivity-${option}`,
    accessibilityLabel: `Sensibilidade ${VOICE_SENSITIVITY_LABEL[option]}`,
  }));

// Defined outside SettingsScreen (rather than inline in the headerLeft
// factory) so react-navigation's header doesn't see a new component type on
// every render -- mirrors GalleryScreen's SelectionCancelButton. Native-stack
// has no testID hook for its own default back button, so this exists purely
// to give e2e (Detox) a stable way to navigate back from Settings.
function SettingsBackButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Voltar"
      testID="settings-back"
      onPress={onPress}
      hitSlop={8}
      style={[styles.headerBackButton, Platform.OS === 'ios' && styles.headerBackButtonIOS]}
    >
      <View style={styles.headerBackIcon}>
        <BackArrowIcon color={colors.textDark} />
      </View>
    </Pressable>
  );
}

/** ["Peguei", "Fisgou"] -> 'Peguei!" ou "Fisgou' (the caller adds the outer quotes and "!"). */
export function voiceKeywordPhrase(keywords: string[]): string {
  return (keywords.length > 0 ? keywords : ['Peguei']).join('!" ou "');
}

function SoundGroup() {
  const beepVolume = useSettingsStore(s => s.beepVolume);
  const setBeepVolume = useSettingsStore(s => s.setBeepVolume);
  const [testing, setTesting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const handleTest = () => {
    setTesting(true);
    playStartFeedback();
    timer.current = setTimeout(() => {
      playStopFeedback();
      setTesting(false);
    }, BEEP_TEST_GAP_MS);
  };

  return (
    <SettingsGroup title="Som">
      <SettingRow
        title="Volume do bipe"
        helper="Toca ao começar e ao terminar. A vibração continua mesmo sem som."
        headerRight={
          <Pressable
            onPress={handleTest}
            disabled={testing}
            accessibilityRole="button"
            accessibilityLabel="Testar o bipe de início e fim"
            accessibilityState={{ disabled: testing }}
            hitSlop={8}
            style={[styles.testButton, testing && styles.testButtonDisabled]}
            testID="beep-test"
          >
            <Text style={styles.testButtonLabel} numberOfLines={1} maxFontSizeMultiplier={1.2} adjustsFontSizeToFit>
              {testing ? 'Testando...' : 'Testar'}
            </Text>
          </Pressable>
        }
      >
        <SegmentedControl
          options={BEEP_SEGMENT_OPTIONS}
          value={beepVolume}
          onChange={setBeepVolume}
          role="radio"
          groupAccessibilityRole="radiogroup"
        />
      </SettingRow>
    </SettingsGroup>
  );
}

function formatUsage({ count, bytes }: { count: number; bytes: number }): string {
  if (count === 0) return 'Nenhum vídeo salvo';
  const mb = bytes / 1_000_000;
  const size =
    mb >= 1000
      ? `${(mb / 1000).toFixed(1).replace('.', ',')} GB`
      : `${mb < 1 ? 'menos de 1' : Math.round(mb)} MB`;
  return `${count} ${count === 1 ? 'vídeo' : 'vídeos'}, ${size}`;
}

function VideosAndHelpGroup({
  navigation,
  onOpenGallery,
  onOpenTips,
}: {
  navigation: Props['navigation'];
  onOpenGallery: () => void;
  onOpenTips: () => void;
}) {
  const [usage, setUsage] = useState('Calculando...');
  const [noEmailApp, setNoEmailApp] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      getClipsUsage()
        .then(formatUsage, () => 'Não foi possível calcular')
        .then(text => {
          if (mounted) setUsage(text);
        });
    };
    refresh();
    // This screen stays mounted under Gallery, where videos can be deleted.
    const unsubscribe = navigation.addListener('focus', refresh);
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, [navigation]);

  const handleReport = async () => {
    const opened = await openProblemReport();
    setNoEmailApp(!opened);
    if (opened) track('problem_report_opened');
  };

  const handleCopy = () => {
    Clipboard.setString(SUPPORT_EMAIL);
    setCopied(true);
  };

  return (
    <SettingsGroup title="Vídeos e ajuda">
      <SettingLinkRow
        title="Vídeos no celular"
        helper={usage}
        helperTestID="settings-storage-value"
        onPress={onOpenGallery}
        accessibilityHint="Abre a galeria"
        testID="settings-storage"
      />
      <SettingLinkRow
        title="Dicas de uso"
        onPress={onOpenTips}
        testID="settings-open-tips"
      />
      <SettingLinkRow
        title="Relatar um problema"
        helper="Abre um email com a versão do app e o modelo do celular."
        onPress={handleReport}
        testID="settings-report-problem"
        footer={
          noEmailApp ? (
            <View style={styles.fallbackBox} testID="settings-support-fallback">
              <Text style={styles.fallbackText}>Copie o endereço e escreva para nós.</Text>
              <Text style={styles.fallbackEmail}>{SUPPORT_EMAIL}</Text>
              <Pressable
                onPress={handleCopy}
                accessibilityRole="button"
                style={styles.fallbackButton}
                testID="settings-copy-support"
              >
                <Text style={styles.fallbackButtonLabel}>
                  {copied ? 'Copiado!' : 'Copiar email'}
                </Text>
              </Pressable>
            </View>
          ) : null
        }
      />
    </SettingsGroup>
  );
}

function PrivacyGroup() {
  const analyticsEnabled = useAnalyticsConsent(s => s.enabled);

  return (
    <SettingsGroup title="Privacidade">
      <SettingSwitchRow
        title="Enviar dados de uso"
        helper="Dados anônimos de uso e de falhas. Nunca enviamos seus vídeos nem sua localização."
        value={analyticsEnabled}
        onValueChange={setAnalyticsEnabled}
        testID="analytics-switch"
      />
    </SettingsGroup>
  );
}

const PLAN_LABEL = { gratis: 'Grátis', pro_mensal: 'Pro mensal', pro_anual: 'Pro anual', pro: 'Pro' } as const;

const RESTORE_MESSAGE = {
  restored: 'Assinatura encontrada. O Pro está liberado.',
  none: 'Não achamos assinatura ativa nessa conta da loja.',
  error: 'Não deu para falar com a loja agora. Tente de novo.',
} as const;

function formatDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function ProGroup({ onOpenPaywall }: { onOpenPaywall: (feature: ProFeature) => void }) {
  const isPro = useIsPro();
  const snapshot = useEntitlementsStore(s => s.snapshot);
  const [restoring, setRestoring] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);

  const handleRestore = async () => {
    setRestoring(true);
    setRestoreMessage(null);
    const outcome = await restorePurchases();
    setRestoring(false);
    setRestoreMessage(
      outcome === 'restored' || outcome === 'none' ? RESTORE_MESSAGE[outcome] : RESTORE_MESSAGE.error,
    );
  };

  if (isPro) {
    const expiresAt = snapshot?.expiresAt ?? null;
    return (
      <View testID="settings-pro-section">
        <SettingsGroup title="Peguei Pro">
          <SettingRow
            title="Seu plano"
            helper={PLAN_LABEL[currentPlan(snapshot)]}
            helperTestID="settings-pro-status"
          >
            {expiresAt !== null && (
              <Text style={styles.inlineHint}>
                {`${snapshot?.willRenew ? 'Renova em' : 'Acesso até'} ${formatDate(expiresAt)}.`}
              </Text>
            )}
          </SettingRow>
          <SettingLinkRow
            title="Gerenciar ou cancelar assinatura"
            onPress={() => openManageSubscription()}
            testID="settings-manage-subscription"
          />
        </SettingsGroup>
      </View>
    );
  }

  return (
    <View testID="settings-pro-section">
      <SettingsGroup title="Peguei Pro">
        <SettingRow
          title="Grave em 4K e a 60 quadros por segundo"
          helper="Salvar e compartilhar continuam grátis, sempre."
        >
          <Pressable
            onPress={() => onOpenPaywall('generic')}
            style={styles.proCta}
            accessibilityRole="button"
            testID="settings-open-paywall"
          >
            <Text style={styles.proCtaLabel}>Conhecer o Peguei Pro</Text>
          </Pressable>
        </SettingRow>
        <Pressable
          onPress={handleRestore}
          disabled={restoring}
          style={styles.restoreRow}
          accessibilityRole="button"
          accessibilityState={{ disabled: restoring, busy: restoring }}
          testID="settings-restore"
        >
          {restoring ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <Text style={styles.restoreLabel}>Restaurar compra</Text>
          )}
          {restoreMessage && <Text style={styles.restoreMessage}>{restoreMessage}</Text>}
        </Pressable>
      </SettingsGroup>
    </View>
  );
}

export function SettingsScreen({ navigation }: Props) {
  const bufferSeconds = useSettingsStore(s => s.bufferSeconds);
  const videoQuality = useSettingsStore(s => s.videoQuality);
  const fps = useSettingsStore(s => s.fps);
  const setBufferSeconds = useSettingsStore(s => s.setBufferSeconds);
  const setVideoQuality = useSettingsStore(s => s.setVideoQuality);
  const setFps = useSettingsStore(s => s.setFps);
  const pocketModeAutoEnabled = useSettingsStore(s => s.pocketModeAutoEnabled);
  const pocketModeDelaySeconds = useSettingsStore(s => s.pocketModeDelaySeconds);
  const hardwareTriggersEnabled = useSettingsStore(s => s.hardwareTriggersEnabled);
  const autoStopMinutes = useSettingsStore(s => s.autoStopMinutes);
  const setPocketModeAutoEnabled = useSettingsStore(s => s.setPocketModeAutoEnabled);
  const setPocketModeDelaySeconds = useSettingsStore(s => s.setPocketModeDelaySeconds);
  const setHardwareTriggersEnabled = useSettingsStore(s => s.setHardwareTriggersEnabled);
  const setAutoStopMinutes = useSettingsStore(s => s.setAutoStopMinutes);
  const voiceCommandEnabled = useSettingsStore(s => s.voiceCommandEnabled);
  const voiceSensitivity = useSettingsStore(s => s.voiceSensitivity);
  const setVoiceCommandEnabled = useSettingsStore(s => s.setVoiceCommandEnabled);
  const setVoiceSensitivity = useSettingsStore(s => s.setVoiceSensitivity);
  const voiceAvailability = useVoiceCommandAvailability();
  const isPro = useIsPro();
  const hasProCapture = useProCapture();
  const showPro = isPaywallEnabled() || isPro;
  const openPaywall = useCallback(
    (feature: ProFeature) => navigation.navigate('Paywall', { feature, origem: 'configuracoes' }),
    [navigation],
  );

  const captureCapabilities = useCameraStore(s => s.captureCapabilities);
  const loadCaptureCapabilities = useCameraStore(s => s.loadCaptureCapabilities);

  const [slidingSeconds, setSlidingSeconds] = useState(bufferSeconds);

  useEffect(() => {
    setSlidingSeconds(bufferSeconds);
  }, [bufferSeconds]);

  useEffect(() => {
    loadCaptureCapabilities();
  }, [loadCaptureCapabilities]);

  // VoiceOver and TalkBack change the slider without a drag, so onSlidingComplete
  // never comes: those changes are saved right away.
  const isDraggingRef = useRef(false);
  const handleSliderChange = useCallback(
    (value: number) => {
      setSlidingSeconds(value);
      if (!isDraggingRef.current) setBufferSeconds(value);
    },
    [setBufferSeconds],
  );
  const handleSlidingComplete = useCallback(
    (value: number) => {
      isDraggingRef.current = false;
      setSlidingSeconds(value);
      setBufferSeconds(value);
    },
    [setBufferSeconds],
  );

  const unsupportedQualities = QUALITY_OPTIONS.filter(
    option => !isQualitySupported(captureCapabilities, option),
  );
  const unsupportedFps = VIDEO_FPS_OPTIONS.filter(
    option => !isFpsSupported(captureCapabilities, videoQuality, option),
  );

  const qualityOptions = useMemo<SegmentedOption<VideoQuality>[]>(
    () =>
      QUALITY_OPTIONS.map(option => {
        const locked = !hasProCapture && isQualityPro(option);
        return {
          value: option,
          label: QUALITY_LABEL[option] + (locked ? ' · PRO' : ''),
          testID: `quality-${option}`,
          disabled: !isQualitySupported(captureCapabilities, option),
          accessibilityHint: locked ? 'Recurso do Peguei Pro' : undefined,
        };
      }),
    [captureCapabilities, hasProCapture],
  );

  const fpsOptions = useMemo<SegmentedOption<number>[]>(
    () =>
      VIDEO_FPS_OPTIONS.map(option => {
        const locked = !hasProCapture && isFpsPro(option);
        return {
          value: option,
          label: String(option) + (locked ? ' · PRO' : ''),
          testID: `fps-${option}`,
          disabled: !isFpsSupported(captureCapabilities, videoQuality, option),
          accessibilityHint: locked ? 'Recurso do Peguei Pro' : undefined,
        };
      }),
    [captureCapabilities, videoQuality, hasProCapture],
  );

  const handleQualityChange = (option: VideoQuality) => {
    if (!hasProCapture && isQualityPro(option)) openPaywall('quality_4k');
    else setVideoQuality(option);
  };
  const handleFpsChange = (value: number) => {
    const option = value as (typeof VIDEO_FPS_OPTIONS)[number];
    if (!hasProCapture && isFpsPro(option)) openPaywall('fps_60');
    else setFps(option);
  };

  const renderBackButton = useCallback(
    () => <SettingsBackButton onPress={() => navigation.goBack()} />,
    [navigation],
  );

  useLayoutEffect(() => {
    navigation.setOptions({ headerLeft: renderBackButton });
  }, [navigation, renderBackButton]);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      testID="settings-screen"
    >
      {showPro && <ProGroup onOpenPaywall={openPaywall} />}

      <SettingsGroup title="Gravação">
        <SettingRow
          title="Tempo antes do toque"
          helper="Quanto do que já passou entra no vídeo."
          headerRight={<Text style={styles.sliderValue}>{slidingSeconds}s</Text>}
        >
          <Slider
            testID="buffer-seconds-slider"
            minimumValue={BUFFER_SECONDS_MIN}
            maximumValue={BUFFER_SECONDS_MAX}
            step={1}
            value={bufferSeconds}
            onSlidingStart={() => {
              isDraggingRef.current = true;
            }}
            onValueChange={handleSliderChange}
            onSlidingComplete={handleSlidingComplete}
            minimumTrackTintColor={colors.accent}
            thumbTintColor={Platform.OS === 'android' ? colors.accent : undefined}
            accessibilityLabel="Tempo antes do toque, em segundos"
            style={styles.slider}
          />
        </SettingRow>

        <SettingRow title="Qualidade">
          <SegmentedControl
            options={qualityOptions}
            value={videoQuality}
            onChange={handleQualityChange}
          />
          {unsupportedQualities.length > 0 && (
            <Text style={styles.inlineHint} testID="quality-unsupported-hint">
              Indisponível neste aparelho:{' '}
              {unsupportedQualities.map(option => QUALITY_LABEL[option]).join(', ')}.
            </Text>
          )}
        </SettingRow>

        <SettingRow title="Quadros por segundo">
          <SegmentedControl
            options={fpsOptions}
            value={fps}
            onChange={handleFpsChange}
          />
          {unsupportedFps.length > 0 && (
            <Text style={styles.inlineHint} testID="fps-unsupported-hint">
              Indisponível em {QUALITY_LABEL[videoQuality]} neste aparelho:{' '}
              {unsupportedFps.join(', ')}.
            </Text>
          )}
          {!hasProCapture && (isQualityPro(videoQuality) || isFpsPro(fps)) && (
            <Text style={styles.inlineHint} testID="pro-capture-downgrade-hint">
              No plano grátis o Peguei grava em até 1080p a 30 quadros. Sua escolha fica guardada e
              volta quando você assinar o Pro.
            </Text>
          )}
        </SettingRow>
      </SettingsGroup>

      <SettingsGroup title="Gravar sem tocar na tela">
        <SettingSwitchRow
          title="Botões de volume e Bluetooth"
          helper={
            'Um clique começa, outro termina. Vale também para controle de selfie.' +
            (Platform.OS === 'ios' ? ' Requer iOS 17.2 ou mais novo.' : '')
          }
          value={hardwareTriggersEnabled}
          onValueChange={setHardwareTriggersEnabled}
          testID="hardware-triggers-switch"
          footer={
            /* Android only routes these keys to the app while its screen is on.
               Auto pocket mode keeps it on (dimmed); without it the screen times
               out normally (battery, see DECISIONS.md) and locks. iOS keeps the
               screen awake while buffering. */
            Platform.OS === 'android' && hardwareTriggersEnabled && !pocketModeAutoEnabled ? (
              <Text style={styles.inlineHint} testID="hardware-triggers-screen-hint">
                Só funcionam com a tela acesa. Com o modo bolso automático desligado, a tela apaga e
                é preciso desbloquear.
              </Text>
            ) : null
          }
        />

        {voiceAvailability?.available && (
          <SettingSwitchRow
            title="Comando de voz"
            helper={`Diga "${voiceKeywordPhrase(voiceAvailability.keywords)}!" para começar e para terminar. ${
              Platform.OS === 'android'
                ? 'Funciona até com a tela bloqueada.'
                : 'Funciona com o app aberto.'
            } O áudio não sai do celular.`}
            helperTestID="voice-command-hint"
            value={voiceCommandEnabled}
            onValueChange={setVoiceCommandEnabled}
            testID="voice-command-switch"
          />
        )}

        {voiceAvailability?.available && voiceCommandEnabled && (
          <SettingRow
            title="Sensibilidade da voz"
            helper="Baixa para vento ou motor. Alta ouve mais longe, mas pode gravar por engano."
            helperTestID="voice-sensitivity-hint"
          >
            <SegmentedControl
              options={VOICE_SENSITIVITY_SEGMENT_OPTIONS}
              value={voiceSensitivity}
              onChange={setVoiceSensitivity}
            />
          </SettingRow>
        )}
      </SettingsGroup>

      <SoundGroup />

      <SettingsGroup title="Tela e bateria">
        <SettingSwitchRow
          title="Modo bolso automático"
          helper={
            'Escurece a tela e continua gravando. Toque para sair.' +
            (Platform.OS === 'ios'
              ? ' Não bloqueie o iPhone nem saia do app: a câmera para.'
              : '')
          }
          value={pocketModeAutoEnabled}
          onValueChange={setPocketModeAutoEnabled}
          testID="pocket-mode-auto-switch"
        />

        {pocketModeAutoEnabled && (
          <SettingRow title="Entrar depois de">
            <SegmentedControl
              options={POCKET_DELAY_OPTIONS}
              value={pocketModeDelaySeconds}
              onChange={setPocketModeDelaySeconds}
            />
          </SettingRow>
        )}

        <SettingRow
          title="Desligar a câmera sem uso"
          helper='Se ninguém tocar nem gravar nesse tempo. Para voltar, toque em "Retomar".'
        >
          <SegmentedControl
            options={AUTO_STOP_SEGMENT_OPTIONS}
            value={autoStopMinutes}
            onChange={setAutoStopMinutes}
          />
        </SettingRow>
      </SettingsGroup>

      {Platform.OS === 'android' && (
        <View style={styles.batteryWrapper}>
          <BatteryOptimizationCard />
        </View>
      )}

      <VideosAndHelpGroup
        navigation={navigation}
        onOpenGallery={() => navigation.navigate('Gallery')}
        onOpenTips={() => navigation.navigate('Tips')}
      />

      <PrivacyGroup />

      <VersionLabel />
    </ScrollView>
  );
}

/** "Versão x.y.z". 7 quick taps mark this phone as a test device in analytics (or unmark it). */
function VersionLabel() {
  const taps = useRef({ count: 0, at: 0 });
  const onPress = useCallback(() => {
    const now = Date.now();
    taps.current.count = now - taps.current.at < 1500 ? taps.current.count + 1 : 1;
    taps.current.at = now;
    if (taps.current.count < 7) return;
    taps.current.count = 0;
    toggleInternalUser()
      .then(internal =>
        Alert.alert(
          internal ? 'Aparelho de teste' : 'Aparelho normal',
          internal
            ? 'Este aparelho fica marcado como de teste e sai das métricas do app.'
            : 'Este aparelho volta a contar nas métricas do app.',
        ),
      )
      .catch(() => undefined);
  }, []);
  return (
    <Text style={styles.versionLabel} onPress={onPress} testID="settings-version">
      Versão {appVersion}
    </Text>
  );
}
