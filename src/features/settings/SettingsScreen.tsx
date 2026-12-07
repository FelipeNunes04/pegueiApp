import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import Slider from '@react-native-community/slider';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  AUTO_STOP_OPTIONS,
  BUFFER_SECONDS_MAX,
  BUFFER_SECONDS_MIN,
  POCKET_MODE_DELAY_OPTIONS,
  VIDEO_FPS_OPTIONS,
  type AutoStopMinutes,
  type RootStackParamList,
  type VideoQuality,
} from '../../shared/types';
import { useSettingsStore } from './store/settingsStore';
import { useCameraStore } from '../camera/store/cameraStore';
import { isFpsSupported, isQualitySupported } from '../../shared/utils/captureCapabilities';
import { setAnalyticsEnabled, useAnalyticsConsent } from '../../analytics';
import { colors } from '../../shared/theme/colors';
import { BatteryOptimizationCard } from '../permissions/components/BatteryOptimizationCard';
import { useVoiceCommandAvailability } from '../camera/hooks/useVoiceCommand';
import { VOICE_SENSITIVITY_OPTIONS, type VoiceSensitivity } from '../../shared/types';
import {
  currentPlan,
  isPaywallEnabled,
  useEntitlementsStore,
  useIsPro,
  useProCapture,
} from '../billing/entitlementsStore';
import { openManageSubscription, restorePurchases } from '../billing/billing';
import { isFpsPro, isQualityPro, type ProFeature } from '../billing/planLimits';
import { styles } from './SettingsScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

const QUALITY_OPTIONS: VideoQuality[] = ['720p', '1080p', '4k'];

const AUTO_STOP_LABEL: Record<AutoStopMinutes, string> = {
  0: 'Nunca',
  30: '30 min',
  60: '1 h',
  120: '2 h',
};

const SWITCH_TRACK = { false: colors.surfaceDark, true: colors.accent };

function SettingSwitch({
  label,
  value,
  onValueChange,
  testID,
}: {
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  testID: string;
}) {
  return (
    <View style={styles.switchRow}>
      <Text style={styles.switchLabel}>{label}</Text>
      <Switch
        testID={testID}
        value={value}
        onValueChange={onValueChange}
        trackColor={SWITCH_TRACK}
        accessibilityLabel={label}
      />
    </View>
  );
}

// Defined outside SettingsScreen (rather than inline in the headerLeft
// factory) so react-navigation's header doesn't see a new component type on
// every render -- mirrors GalleryScreen's SelectionCancelButton. Native-stack
// has no testID hook for its own default back button, so this exists purely
// to give e2e (Detox) a stable way to navigate back from Settings.
function SettingsBackButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" testID="settings-back" onPress={onPress} hitSlop={8}>
      <Text style={styles.headerBack}>‹</Text>
    </Pressable>
  );
}

function PrivacySection() {
  const analyticsEnabled = useAnalyticsConsent(s => s.enabled);
  return (
    <>
      <Text style={styles.section}>Privacidade</Text>
      <Text style={styles.sectionHint}>
        Dados de uso anônimos (quais recursos são usados, falhas, para onde os
        vídeos são compartilhados) ajudam a melhorar o app. Nunca enviamos seus
        vídeos nem sua localização.
      </Text>
      <SettingSwitch
        label="Enviar dados de uso"
        value={analyticsEnabled}
        onValueChange={setAnalyticsEnabled}
        testID="analytics-switch"
      />
    </>
  );
}

const PLAN_LABEL = { gratis: 'Grátis', pro_mensal: 'Pro mensal', pro_anual: 'Pro anual', pro: 'Pro' } as const;

function formatDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function ProSection({ onOpenPaywall }: { onOpenPaywall: (feature: ProFeature) => void }) {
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
      outcome === 'restored'
        ? 'Assinatura encontrada. O Pro está liberado.'
        : outcome === 'none'
        ? 'Não achamos assinatura ativa nessa conta da loja.'
        : 'Não deu para falar com a loja agora. Tente de novo.',
    );
  };

  if (isPro) {
    const expiresAt = snapshot?.expiresAt ?? null;
    return (
      <View testID="settings-pro-section">
        <Text style={styles.section}>Peguei Pro</Text>
        <Text style={styles.label} testID="settings-pro-status">
          Seu plano: {PLAN_LABEL[currentPlan(snapshot)]}
        </Text>
        {expiresAt !== null && (
          <Text style={styles.sectionHint}>
            {snapshot?.willRenew ? 'Renova em' : 'Acesso até'} {formatDate(expiresAt)}.
          </Text>
        )}
        <Pressable
          onPress={() => openManageSubscription()}
          style={styles.tipsRow}
          accessibilityRole="button"
          testID="settings-manage-subscription"
        >
          <Text style={styles.tipsRowLabel}>Gerenciar ou cancelar assinatura</Text>
          <Text style={styles.tipsRowChevron}>›</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View testID="settings-pro-section">
      <Text style={styles.section}>Peguei Pro</Text>
      <Text style={styles.sectionHint}>
        Grave em 4K e a 60 quadros por segundo. Salvar e compartilhar continuam
        grátis, sempre.
      </Text>
      <Pressable
        onPress={() => onOpenPaywall('generic')}
        style={styles.proCta}
        accessibilityRole="button"
        testID="settings-open-paywall"
      >
        <Text style={styles.proCtaText}>Conhecer o Peguei Pro</Text>
      </Pressable>
      <Pressable
        onPress={handleRestore}
        disabled={restoring}
        style={styles.restoreRow}
        accessibilityRole="button"
        testID="settings-restore"
      >
        {restoring ? (
          <ActivityIndicator />
        ) : (
          <Text style={styles.restoreText}>Restaurar compra</Text>
        )}
      </Pressable>
      {restoreMessage && <Text style={styles.sectionHint}>{restoreMessage}</Text>}
    </View>
  );
}

const VOICE_SENSITIVITY_LABEL: Record<VoiceSensitivity, string> = {
  low: 'Baixa',
  medium: 'Média',
  high: 'Alta',
};

/** ["Peguei", "Fisgou"] -> 'Peguei!" ou "Fisgou' (the caller adds the outer quotes and "!"). */
export function voiceKeywordPhrase(keywords: string[]): string {
  return (keywords.length > 0 ? keywords : ['Peguei']).join('!" ou "');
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

  useEffect(() => {
    loadCaptureCapabilities();
  }, [loadCaptureCapabilities]);

  const unsupportedQualities = QUALITY_OPTIONS.filter(
    option => !isQualitySupported(captureCapabilities, option),
  );
  const unsupportedFps = VIDEO_FPS_OPTIONS.filter(
    option => !isFpsSupported(captureCapabilities, videoQuality, option),
  );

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
      {showPro && <ProSection onOpenPaywall={openPaywall} />}

      <Text style={styles.section}>Gravação contínua</Text>
      <Text style={styles.sectionHint}>
        Quantos segundos antes de você tocar em gravar ficam guardados no clipe
        salvo.
      </Text>
      <Text style={styles.label}>Tempo guardado: {bufferSeconds}s</Text>
      <Slider
        testID="buffer-seconds-slider"
        minimumValue={BUFFER_SECONDS_MIN}
        maximumValue={BUFFER_SECONDS_MAX}
        step={1}
        value={bufferSeconds}
        onSlidingComplete={setBufferSeconds}
      />

      <Text style={styles.section}>Qualidade de vídeo</Text>
      <View style={styles.row}>
        {QUALITY_OPTIONS.map(option => {
          const supported = isQualitySupported(captureCapabilities, option);
          const locked = !hasProCapture && isQualityPro(option);
          const onPress = !supported
            ? undefined
            : locked
            ? () => openPaywall('quality_4k')
            : () => setVideoQuality(option);
          return (
            <Text
              key={option}
              testID={`quality-${option}`}
              onPress={onPress}
              accessibilityState={{ disabled: !supported, selected: videoQuality === option }}
              accessibilityHint={locked ? 'Recurso do Peguei Pro' : undefined}
              style={[
                styles.pill,
                videoQuality === option && styles.pillActive,
                !supported && styles.pillDisabled,
              ]}
            >
              {option}
              {locked ? ' · PRO' : ''}
            </Text>
          );
        })}
      </View>
      {unsupportedQualities.length > 0 && (
        <Text style={styles.sectionHint} testID="quality-unsupported-hint">
          Indisponível neste aparelho: {unsupportedQualities.join(', ')}.
        </Text>
      )}

      <Text style={styles.section}>Taxa de quadros (FPS)</Text>
      <View style={styles.row}>
        {VIDEO_FPS_OPTIONS.map(option => {
          const supported = isFpsSupported(captureCapabilities, videoQuality, option);
          const locked = !hasProCapture && isFpsPro(option);
          const onPress = !supported
            ? undefined
            : locked
            ? () => openPaywall('fps_60')
            : () => setFps(option);
          return (
            <Text
              key={option}
              testID={`fps-${option}`}
              onPress={onPress}
              accessibilityState={{ disabled: !supported, selected: fps === option }}
              accessibilityHint={locked ? 'Recurso do Peguei Pro' : undefined}
              style={[
                styles.pill,
                fps === option && styles.pillActive,
                !supported && styles.pillDisabled,
              ]}
            >
              {option}
              {locked ? ' · PRO' : ''}
            </Text>
          );
        })}
      </View>
      {unsupportedFps.length > 0 && (
        <Text style={styles.sectionHint} testID="fps-unsupported-hint">
          Indisponível em {videoQuality} neste aparelho: {unsupportedFps.join(', ')}.
        </Text>
      )}
      {!hasProCapture && (isQualityPro(videoQuality) || isFpsPro(fps)) && (
        <Text style={styles.sectionHint} testID="pro-capture-downgrade-hint">
          No plano grátis o Peguei grava em até 1080p a 30 quadros. Sua escolha
          fica guardada e volta quando você assinar o Pro.
        </Text>
      )}

      <Text style={styles.section}>Modo bolso</Text>
      <Text style={styles.sectionHint}>
        Tela preta enquanto o buffer continua gravando -- economiza bateria com
        o celular no bolso ou no painel. Toque na tela para sair.
      </Text>
      <SettingSwitch
        label="Entrar sozinho quando não houver toques"
        value={pocketModeAutoEnabled}
        onValueChange={setPocketModeAutoEnabled}
        testID="pocket-mode-auto-switch"
      />
      {pocketModeAutoEnabled && (
        <View style={styles.row}>
          {POCKET_MODE_DELAY_OPTIONS.map(option => (
            <Text
              key={option}
              testID={`pocket-delay-${option}`}
              onPress={() => setPocketModeDelaySeconds(option)}
              accessibilityRole="button"
              accessibilityLabel={`Após ${option} segundos`}
              accessibilityState={{ selected: pocketModeDelaySeconds === option }}
              style={[styles.pill, pocketModeDelaySeconds === option && styles.pillActive]}
            >
              {option}s
            </Text>
          ))}
        </View>
      )}

      <Text style={styles.section}>Botões físicos</Text>
      <Text style={styles.sectionHint}>
        Um clique no volume (ou num controle Bluetooth de selfie) começa e
        termina a gravação, também no modo bolso.
        {Platform.OS === 'ios' ? ' No iPhone, requer iOS 17.2 ou posterior.' : ''}
      </Text>
      <SettingSwitch
        label="Botões de volume e controle Bluetooth"
        value={hardwareTriggersEnabled}
        onValueChange={setHardwareTriggersEnabled}
        testID="hardware-triggers-switch"
      />
      {/* Android only routes these keys to the app while its screen is on.
          Auto pocket mode keeps it on (dimmed); without it the screen times
          out normally (battery, see DECISIONS.md) and locks. iOS keeps the
          screen awake while buffering. */}
      {Platform.OS === 'android' && hardwareTriggersEnabled && !pocketModeAutoEnabled && (
        <Text style={styles.sectionHint} testID="hardware-triggers-screen-hint">
          Os botões só funcionam com a tela acesa. Com o modo bolso automático
          desligado, a tela apaga no tempo normal do celular e é preciso
          desbloquear para voltar a usá-los.
        </Text>
      )}

      {voiceAvailability?.available && (
        <>
          <Text style={styles.section}>Comando de voz</Text>
          <Text style={styles.sectionHint} testID="voice-command-hint">
            Diga "{voiceKeywordPhrase(voiceAvailability.keywords)}!" para começar a gravar e de novo
            para terminar, também no modo bolso.
            {Platform.OS === 'android'
              ? ' Funciona até com a tela bloqueada.'
              : ' Funciona com o Peguei aberto na tela.'}{' '}
            O áudio é processado só no celular.
          </Text>
          <SettingSwitch
            label="Ouvir o comando de voz"
            value={voiceCommandEnabled}
            onValueChange={setVoiceCommandEnabled}
            testID="voice-command-switch"
          />
          {voiceCommandEnabled && (
            <>
              <Text style={styles.sectionHint}>
                Sensibilidade: use "Baixa" se gravar sozinho com vento ou motor, "Alta" se
                não reconhecer de longe.
              </Text>
              <View style={styles.row}>
                {VOICE_SENSITIVITY_OPTIONS.map(option => (
                  <Text
                    key={option}
                    testID={`voice-sensitivity-${option}`}
                    onPress={() => setVoiceSensitivity(option)}
                    accessibilityRole="button"
                    accessibilityLabel={`Sensibilidade ${VOICE_SENSITIVITY_LABEL[option]}`}
                    accessibilityState={{ selected: voiceSensitivity === option }}
                    style={[styles.pill, voiceSensitivity === option && styles.pillActive]}
                  >
                    {VOICE_SENSITIVITY_LABEL[option]}
                  </Text>
                ))}
              </View>
            </>
          )}
        </>
      )}

      <Text style={styles.section}>Desligar buffer após inatividade</Text>
      <Text style={styles.sectionHint}>
        Se ninguém tocar na tela nem gravar nada por esse tempo, o buffer para
        para poupar bateria. Basta tocar em "Retomar" para voltar.
      </Text>
      <View style={styles.row}>
        {AUTO_STOP_OPTIONS.map(option => (
          <Text
            key={option}
            testID={`auto-stop-${option}`}
            onPress={() => setAutoStopMinutes(option)}
            accessibilityRole="button"
            accessibilityState={{ selected: autoStopMinutes === option }}
            style={[styles.pill, autoStopMinutes === option && styles.pillActive]}
          >
            {AUTO_STOP_LABEL[option]}
          </Text>
        ))}
      </View>

      <PrivacySection />

      {Platform.OS === 'android' && (
        <View style={styles.batterySection}>
          <BatteryOptimizationCard />
        </View>
      )}


      <Pressable
        onPress={() => navigation.navigate('Tips')}
        style={styles.tipsRow}
        accessibilityRole="button"
        testID="settings-open-tips"
      >
        <Text style={styles.tipsRowLabel}>Dicas de uso</Text>
        <Text style={styles.tipsRowChevron}>›</Text>
      </Pressable>
    </ScrollView>
  );
}
