import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Alert, AppState, Platform, Pressable, ScrollView, type ScrollViewInstance, Text, View } from 'react-native';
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
import {
  saveFishingDataConsent,
  setAnalyticsEnabled,
  toggleInternalUser,
  track,
  useAnalyticsConsent,
  useFishingDataConsent,
} from '../../analytics';
import { supportEnabled } from '../../config/remoteConfig';
import { version as appVersion } from '../../../package.json';
import { colors } from '../../shared/theme/colors';
import { BackArrowIcon } from '../../shared/components/icons';
import { useReduceMotion } from '../../shared/hooks/useReduceMotion';
import { BatteryOptimizationCard } from '../permissions/components/BatteryOptimizationCard';
import { useVoiceCommandAvailability } from '../camera/hooks/useVoiceCommand';
import { playStartFeedback, playStopFeedback } from '../camera/utils/recordingFeedback';
import { CircularBufferModule } from '../camera/native/CircularBufferModule';
import { useHintsStore } from '../hints/hintsStore';
import { useHint } from '../hints/useHint';
import { HintBubble } from '../hints/components/HintBubble';
import { settingsTourSteps } from '../hints/hintCopy';
import { getClipsUsage } from '../../shared/utils/files';
import { SUPPORT_EMAIL, openProblemReport } from './support';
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
  max: 'Máximo',
};

const BEEP_VOLUME_SHORT_LABEL: Record<BeepVolume, string> = {
  off: 'Mudo',
  low: 'Baixo',
  normal: 'Normal',
  high: 'Alto',
  max: 'Máx.',
};

const VOICE_SENSITIVITY_LABEL: Record<VoiceSensitivity, string> = {
  low: 'Baixa',
  medium: 'Média',
  high: 'Alta',
};

const BEEP_TEST_GAP_MS = 1000;

/** Below this the beep is easy to miss outdoors: the media volume row turns into a warning. */
export const LOW_MEDIA_VOLUME = 0.5;

const POCKET_DELAY_OPTIONS: readonly SegmentedOption<number>[] = POCKET_MODE_DELAY_OPTIONS.map(
  option => ({
    value: option,
    label: `${option} s`,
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
    // Five segments must fit a 360 dp phone: short labels, full names for screen readers.
    label: BEEP_VOLUME_SHORT_LABEL[option],
    accessibilityLabel: BEEP_VOLUME_LABEL[option],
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

/**
 * Android only: the beep follows the media volume, and on the camera the
 * volume keys are record triggers, so this is the one place to raise it.
 * Re-read when the app comes back (the user may have changed it outside).
 */
function MediaVolumeRow() {
  const [volume, setVolume] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const read = () => {
      CircularBufferModule.getMediaVolume()
        .then(v => alive && setVolume(v))
        .catch(() => undefined);
    };
    read();
    const sub = AppState.addEventListener('change', state => state === 'active' && read());
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

  if (volume === null) return null;
  const percent = Math.round(volume * 100);
  const low = volume < LOW_MEDIA_VOLUME;

  const handleRaise = () => {
    CircularBufferModule.raiseMediaVolume()
      .then(v => v !== null && setVolume(v))
      .catch(() => undefined);
    track('media_volume_raised', { from_pct: percent });
  };

  return (
    <SettingRow
      title="Volume de mídia"
      helper={
        low
          ? `Está em ${percent}%: o bipe pode passar despercebido com barulho. Na câmera as teclas de volume gravam, então aumente aqui.`
          : `Está em ${percent}%. O bipe segue o volume de mídia do celular.`
      }
      helperTestID="media-volume-helper"
      headerRight={
        <Pressable
          onPress={handleRaise}
          disabled={volume >= 1}
          accessibilityRole="button"
          accessibilityLabel={`Aumentar o volume de mídia, agora em ${percent}%`}
          accessibilityState={{ disabled: volume >= 1 }}
          hitSlop={8}
          style={[styles.testButton, volume >= 1 && styles.testButtonDisabled]}
          testID="media-volume-raise"
        >
          <Text style={styles.testButtonLabel} numberOfLines={1} maxFontSizeMultiplier={1.5} adjustsFontSizeToFit>
            Aumentar
          </Text>
        </Pressable>
      }
    />
  );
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
        helper="Toca ao começar e ao terminar. Com motor ou água, use Máx. A vibração continua mesmo sem som."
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
            <Text style={styles.testButtonLabel} numberOfLines={1} maxFontSizeMultiplier={1.5} adjustsFontSizeToFit>
              {testing ? 'Testando…' : 'Testar'}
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
      {Platform.OS === 'android' && beepVolume !== 'off' ? <MediaVolumeRow /> : null}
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
  const [usage, setUsage] = useState('Calculando…');
  const resetHints = useHintsStore(s => s.reset);
  const [hintsReset, setHintsReset] = useState(false);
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
        title="Rever dicas na tela"
        helper={
          hintsReset
            ? 'Pronto: as dicas vão aparecer de novo, uma de cada vez.'
            : 'Mostra de novo os avisos curtos da câmera, da galeria e da prévia.'
        }
        helperTestID="settings-reset-hints-helper"
        onPress={() => {
          resetHints();
          setHintsReset(true);
          track('hints_reset');
        }}
        testID="settings-reset-hints"
      />
      <SettingLinkRow
        title="Relatar um problema"
        helper="Abre um e-mail com a versão do app e o modelo do celular."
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
                  {copied ? 'Copiado!' : 'Copiar e-mail'}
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
  const fishingDataEnabled = useFishingDataConsent(s => s.enabled);

  return (
    <SettingsGroup title="Privacidade">
      <SettingSwitchRow
        title="Enviar dados de uso"
        helper="Dados anônimos de uso e de falhas. Nunca enviamos seus vídeos nem sua localização."
        value={analyticsEnabled}
        onValueChange={setAnalyticsEnabled}
        testID="analytics-switch"
      />
      <SettingSwitchRow
        title="Compartilhar espécie e isca"
        helper={
          analyticsEnabled
            ? 'Quando você marca o peixe e a isca, enviamos só essa marcação e o estado que você escolheu no início. Isso ajuda a mostrar o que está dando em cada região.'
            : 'Desligado junto com os dados de uso.'
        }
        value={analyticsEnabled && fishingDataEnabled}
        onValueChange={saveFishingDataConsent}
        disabled={!analyticsEnabled}
        testID="fishing-data-switch"
      />
    </SettingsGroup>
  );
}

// Pix key (e-mail) for optional donations -- e-mail keys don't expose a
// government ID, unlike a CPF key (see conversation 2026-07-15).
const PIX_KEY = 'felipennunes04@icloud.com';

function DonationGroup() {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    track('apoio_visto', { origem: 'configuracoes', plataforma: 'android' });
    return () => clearTimeout(resetTimer.current);
  }, []);

  const handleCopy = () => {
    Clipboard.setString(PIX_KEY);
    track('donation_pix_copied');
    track('apoio_clicado', { canal: 'pix_android', origem: 'configuracoes' });
    setCopied(true);
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  return (
    <SettingsGroup title="Apoie o Peguei">
      <View style={styles.row}>
        <Text style={styles.pixDescription}>
          O app é gratuito. Se ele te ajudou, um Pix ajuda a manter o projeto.
        </Text>
      </View>
      <Pressable
        onPress={handleCopy}
        style={styles.pixCopyRow}
        accessibilityRole="button"
        testID="settings-copy-pix"
      >
        <Text style={styles.pixLabel}>Chave Pix (e-mail)</Text>
        <Text style={styles.pixKey}>{PIX_KEY}</Text>
        <Text style={styles.pixCopyHint}>{copied ? 'Copiado!' : 'Toque para copiar'}</Text>
      </Pressable>
    </SettingsGroup>
  );
}

/** iOS: a quiet row that opens the tip jar (Apple in-app purchase, no external link). */
function TipJarGroup({ onOpen }: { onOpen: () => void }) {
  useEffect(() => {
    track('apoio_visto', { origem: 'configuracoes', plataforma: 'ios' });
  }, []);

  return (
    <SettingsGroup title="Apoie o Peguei">
      <SettingLinkRow
        title="Apoiar o Peguei"
        helper="Apoio voluntário. Não desbloqueia nada."
        onPress={() => {
          track('apoio_clicado', { canal: 'compra_dentro_do_app', origem: 'configuracoes' });
          onOpen();
        }}
        testID="settings-support"
      />
    </SettingsGroup>
  );
}

/**
 * The Settings tour: on the first visit, one bubble at a time above each main
 * group ("1 de 4", "Próxima", "Pular"), scrolled into view. Settings is the one
 * calm screen where a short sequence fits (see hintsStore).
 */
function useSettingsTour(scrollRef: React.RefObject<ScrollViewInstance | null>) {
  const steps = useMemo(() => settingsTourSteps(), []);
  const tour = useHint('settings_tour', 'settings', true, steps[0]);
  const reduceMotion = useReduceMotion();
  const [step, setStep] = useState(0);
  const scrolledStepRef = useRef(-1);

  // "Rever dicas" pressed here starts it over from the first step.
  useEffect(() => {
    if (!tour.visible) {
      setStep(0);
      scrolledStepRef.current = -1;
    }
  }, [tour.visible]);

  useEffect(() => {
    if (tour.visible) {
      track('settings_tour_step', { passo: step + 1 });
    }
  }, [tour.visible, step]);

  const next = useCallback(() => {
    if (step >= steps.length - 1) {
      tour.dismiss();
      return;
    }
    setStep(step + 1);
    AccessibilityInfo.announceForAccessibility(`Dica ${step + 2} de ${steps.length}: ${steps[step + 1]}`);
  }, [step, steps, tour]);

  const bubble = (index: number) =>
    tour.visible && step === index ? (
      <View
        onLayout={e => {
          if (scrolledStepRef.current === index) return;
          scrolledStepRef.current = index;
          scrollRef.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - 24), animated: !reduceMotion });
        }}
      >
        <HintBubble
          text={steps[index]}
          step={`${index + 1} de ${steps.length}`}
          actionLabel={index === steps.length - 1 ? 'Entendi' : 'Próxima'}
          onDismiss={next}
          onSkip={index === steps.length - 1 ? undefined : () => tour.dismiss('pular')}
          arrow="down-start"
          testID={`hint-settings-tour-${index + 1}`}
          style={styles.tourBubble}
        />
      </View>
    ) : null;

  return { bubble };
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
  const backgroundSaverEnabled = useSettingsStore(s => s.backgroundSaverEnabled);
  const setBackgroundSaverEnabled = useSettingsStore(s => s.setBackgroundSaverEnabled);
  const voiceCommandEnabled = useSettingsStore(s => s.voiceCommandEnabled);
  const voiceSensitivity = useSettingsStore(s => s.voiceSensitivity);
  const setVoiceCommandEnabled = useSettingsStore(s => s.setVoiceCommandEnabled);
  const setVoiceSensitivity = useSettingsStore(s => s.setVoiceSensitivity);
  const voiceAvailability = useVoiceCommandAvailability();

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
      QUALITY_OPTIONS.map(option => ({
        value: option,
        label: QUALITY_LABEL[option],
        testID: `quality-${option}`,
        disabled: !isQualitySupported(captureCapabilities, option),
      })),
    [captureCapabilities],
  );

  const fpsOptions = useMemo<SegmentedOption<number>[]>(
    () =>
      VIDEO_FPS_OPTIONS.map(option => ({
        value: option,
        label: String(option),
        testID: `fps-${option}`,
        disabled: !isFpsSupported(captureCapabilities, videoQuality, option),
      })),
    [captureCapabilities, videoQuality],
  );

  const renderBackButton = useCallback(
    () => <SettingsBackButton onPress={() => navigation.goBack()} />,
    [navigation],
  );

  useLayoutEffect(() => {
    navigation.setOptions({ headerLeft: renderBackButton });
  }, [navigation, renderBackButton]);

  const scrollRef = useRef<ScrollViewInstance>(null);
  const tour = useSettingsTour(scrollRef);

  return (
    <ScrollView
      ref={scrollRef}
      style={styles.container}
      contentContainerStyle={styles.content}
      testID="settings-screen"
    >
      {tour.bubble(0)}
      <SettingsGroup title="Gravação">
        <SettingRow
          title="Tempo antes do toque"
          helper="Quanto do que já passou entra no vídeo."
          headerRight={<Text style={styles.sliderValue}>{slidingSeconds} s</Text>}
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
            onChange={setVideoQuality}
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
            onChange={value => setFps(value as (typeof VIDEO_FPS_OPTIONS)[number])}
          />
          {unsupportedFps.length > 0 && (
            <Text style={styles.inlineHint} testID="fps-unsupported-hint">
              Indisponível em {QUALITY_LABEL[videoQuality]} neste aparelho:{' '}
              {unsupportedFps.join(', ')}.
            </Text>
          )}
        </SettingRow>
      </SettingsGroup>

      {tour.bubble(1)}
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
                Só funcionam com a tela acesa. Sem o modo bolso automático, a tela pode apagar sozinha e aí
                é preciso desbloquear o celular.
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

      {tour.bubble(2)}
      <SoundGroup />

      {tour.bubble(3)}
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

        {Platform.OS === 'android' && (
          <SettingSwitchRow
            title="Pausar fora da tela"
            helper={
              backgroundSaverEnabled
                ? 'Com a tela bloqueada ou em outro app, o Peguei pausa após 1 h sem gravar (15 min no modo economia) ou com 15% de bateria. Enquanto estiver pausado, nada é guardado.'
                : 'Desligado: continua guardando o vídeo com a tela bloqueada, até você voltar. Ligue para poupar bateria quando não estiver pescando.'
            }
            value={backgroundSaverEnabled}
            onValueChange={setBackgroundSaverEnabled}
            testID="background-saver-switch"
          />
        )}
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

      {/* Apple rejected the App Store submission (guideline 3.1.1) over this
          box: any in-app monetary transaction, even an optional donation,
          must go through In-App Purchase. Google Play has no equivalent
          restriction, so the Pix box stays on Android -- see DECISIONS.md
          "Monetization" for the full rejection/decision. iOS gets the tip
          jar instead (In-App Purchase, consumables, nothing unlocked).
          Both are behind the apoio_ativo flag (see supportEnabled). */}
      {supportEnabled() &&
        (Platform.OS === 'ios' ? (
          <TipJarGroup onOpen={() => navigation.navigate('Support')} />
        ) : (
          <DonationGroup />
        ))}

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
