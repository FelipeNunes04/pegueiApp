import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, Vibration, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CircularBufferModule, CircularBufferPreview } from './native/CircularBufferModule';
import { useCircularBuffer } from './hooks/useCircularBuffer';
import { useZoom } from './hooks/useZoom';
import { usePinchToZoom } from './hooks/usePinchToZoom';
import { usePocketMode } from './hooks/usePocketMode';
import { useHardwareTrigger } from './hooks/useHardwareTrigger';
import { useVoiceCommand, useVoiceCommandAvailability } from './hooks/useVoiceCommand';
import { useIdleTimer } from './hooks/useIdleTimer';
import { useBufferStatus } from './hooks/useBufferStatus';
import { useIosBackgroundNotice } from './hooks/useIosBackgroundNotice';
import { useSettingsStore } from '../settings/store/settingsStore';
import { useRecordingStore } from '../../shared/store/recordingStore';
import { useCameraStore } from './store/cameraStore';
import { BufferIndicator } from './components/BufferIndicator';
import { RecordButton } from './components/RecordButton';
import { TorchButton } from './components/TorchButton';
import { GalleryButton } from './components/GalleryButton';
import { ScrimIconButton } from '../../shared/components/ScrimIconButton';
import { ZoomControl } from './components/ZoomControl';
import { PocketModeOverlay } from './components/PocketModeOverlay';
import { AutoStoppedOverlay } from './components/AutoStoppedOverlay';
import { PocketModeIcon, SettingsGearIcon } from '../../shared/components/icons';
import { listSavedClips } from '../../shared/utils/files';
import type { RootStackParamList } from '../../shared/types';
import { styles } from './CameraScreen.styles';
import { DEMO_MODE } from '../../demo/demoMode';
import { track } from '../../analytics';
import { prepareBeep } from './utils/recordingFeedback';
import { useAppActive } from '../../shared/hooks/useAppActive';
import { markHintUsed, useHint } from '../hints/useHint';
import { useHintsStore } from '../hints/hintsStore';
import { HintBubble } from '../hints/components/HintBubble';
import { handsFreeHint, hardwareTriggersSupported, pocketModeHint, CAMERA_SETTINGS_HINT } from '../hints/hintCopy';
import { useDemoBufferStatus, useDemoCircularBuffer, useDemoZoom } from '../../demo/useDemoCircularBuffer';
import { DemoCameraPreview } from '../../demo/DemoCameraPreview';
import { PescaCertaConviteCard } from '../ecosystem/components/PescaCertaConviteCard';
import { usePescaCertaConvite } from '../ecosystem/usePescaCertaConvite';

// Picked once at module load. DEMO_MODE is a constant false outside debug
// builds launched with -pegueiDemo, so normal builds always get the real
// native buffer, zoom and preview (see src/demo/demoMode.ts).
const useBuffer = DEMO_MODE ? useDemoCircularBuffer : useCircularBuffer;
const useCameraStatus = DEMO_MODE ? useDemoBufferStatus : useBufferStatus;
const useCameraZoom = DEMO_MODE ? useDemoZoom : useZoom;
const Preview = DEMO_MODE ? DemoCameraPreview : CircularBufferPreview;

/** Lines the pocket-mode hint's pointer up with its button, the one left of the gear. */
const HINT_POCKET_ARROW_INSET = 62;
/** The gear is the rightmost button: the pointer sits near the bubble's right edge. */
const HINT_SETTINGS_ARROW_INSET = 15;

type Props = NativeStackScreenProps<RootStackParamList, 'Camera'>;

const NOTICE_DURATION_MS = 10_000;
const VOICE_NOTICE_DURATION_MS = 8000;
/** How long before the inactivity auto-stop the user is warned (banner + vibration). */
export const AUTO_STOP_WARNING_MS = 5 * 60_000;
const AUTO_STOP_WARNING_VIBRATION = [0, 250, 150, 250];
const AUTO_STOP_WARNING_TEXT = 'A câmera vai desligar em 5 min para poupar bateria. Toque na tela para continuar.';

export function CameraScreen({ navigation }: Props) {
  // native-stack keeps this screen mounted underneath Gallery/Settings, so
  // "mounted" != "in front". Pocket mode, hardware triggers and the
  // inactivity auto-stop all only make sense while it's actually in front
  // (e.g. volume keys must control playback volume again in ClipPreview).
  const [isFocused, setIsFocused] = useState(true);
  useEffect(() => {
    const unsubscribeFocus = navigation.addListener('focus', () => setIsFocused(true));
    const unsubscribeBlur = navigation.addListener('blur', () => setIsFocused(false));
    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
    };
  }, [navigation]);

  const { phase, start, stop, startRecording, stopRecording } = useBuffer(isFocused);
  const bufferSeconds = useSettingsStore(s => s.bufferSeconds);
  const hardwareTriggersEnabled = useSettingsStore(s => s.hardwareTriggersEnabled);
  const autoStopMinutes = useSettingsStore(s => s.autoStopMinutes);
  const backgroundSaverEnabled = useSettingsStore(s => s.backgroundSaverEnabled);
  const voiceCommandEnabled = useSettingsStore(s => s.voiceCommandEnabled);
  const voiceSensitivity = useSettingsStore(s => s.voiceSensitivity);
  const beepVolume = useSettingsStore(s => s.beepVolume);
  const pocketModeAutoEnabled = useSettingsStore(s => s.pocketModeAutoEnabled);
  const pocketModeDelaySeconds = useSettingsStore(s => s.pocketModeDelaySeconds);
  const setNotice = useRecordingStore(s => s.setNotice);
  const bufferHealth = useRecordingStore(s => s.bufferHealth);
  const errorMessage = useRecordingStore(s => s.errorMessage);
  const clearError = useRecordingStore(s => s.clearError);
  const noticeMessage = useRecordingStore(s => s.noticeMessage);
  const clearNotice = useRecordingStore(s => s.clearNotice);
  const clips = useRecordingStore(s => s.clips);
  const savedCount = useRecordingStore(s => s.savedCount);
  const setClips = useRecordingStore(s => s.setClips);
  const { zoomFactor, pillLevels, setZoom } = useCameraZoom(phase);
  const pinchHandlers = usePinchToZoom(zoomFactor, setZoom);

  // start/stop's identity changes whenever bufferSeconds/videoQuality/fps
  // changes (see useCircularBuffer's doc comment), so this intentionally
  // re-runs -- tearing down and reopening the native buffer with the new
  // config -- any time a setting changes while this screen stays mounted in
  // the background (e.g. the user tweaks a slider on SettingsScreen and taps
  // back). Previously this effect had an empty dependency array, so it only
  // ever applied whatever settings were current at the very first mount --
  // React Navigation's native-stack keeps CameraScreen mounted underneath
  // Settings rather than unmounting it, so settings changes silently never
  // reached the running buffer.
  useEffect(() => {
    start();
    return () => {
      stop();
    };
  }, [start, stop]);

  // Native builds the beeps for this level now, not on the first recording.
  useEffect(() => {
    prepareBeep();
  }, [beepVolume]);

  // Refreshes the shared clip list so the gallery button's thumbnail reflects
  // the most recent save, including clips saved in a previous app session.
  const refreshClips = useCallback(() => {
    listSavedClips()
      .then(setClips)
      .catch(() => undefined);
  }, [setClips]);

  useEffect(() => {
    refreshClips();
  }, [refreshClips]);

  useEffect(() => {
    if (phase === 'buffering') {
      refreshClips();
    }
  }, [phase, refreshClips]);

  // Navigating away (e.g. to Gallery) and back detaches/reattaches the
  // native preview, which silently reopens the camera at its
  // hardware-default zoom -- useZoom's own correction only runs while its
  // cached zoom range is unset, so it needs to be invalidated on every
  // refocus, not just the first mount, or the pills keep showing the old
  // level while the lens has actually reset. See DECISIONS.md "Camera zoom".
  useEffect(() => {
    const unsubscribe = navigation.addListener('focus', () => {
      useCameraStore.getState().invalidateZoomRange();
    });
    return unsubscribe;
  }, [navigation]);

  const pocketMode = usePocketMode(phase, isFocused);
  // Nobody sees the screen in pocket mode or with the app in the background
  // (Android keeps buffering there): pulses and the clock stop, and the
  // status polling stops entirely in the background.
  const appActive = useAppActive();
  const screenIdle = pocketMode.isActive || !appActive;

  const { bufferFull, torchAvailable, torchOn, torchBusy, setTorch } = useCameraStatus(phase, bufferSeconds, {
    isFocused: isFocused && appActive,
    paused: pocketMode.isActive,
  });
  const handleTorchPress = useCallback(async () => {
    const next = !torchOn;
    if (await setTorch(next)) {
      track('torch_toggled', { ligada: next, gravando: phase === 'recording' });
    } else {
      setNotice(next ? 'Não foi possível ligar a lanterna.' : 'Não foi possível desligar a lanterna.');
    }
  }, [torchOn, setTorch, setNotice, phase]);

  // The torch adds heat to a phone that is already cutting its frame rate.
  // During a recording it stays: losing the light would spoil the video.
  useEffect(() => {
    if (torchOn && bufferHealth === 'throttled' && phase === 'buffering') {
      setTorch(false).then(off => {
        if (off) setNotice('Lanterna desligada: celular quente.');
      });
    }
  }, [torchOn, bufferHealth, phase, setTorch, setNotice]);

  useIosBackgroundNotice(isFocused && (phase === 'buffering' || phase === 'recording'));

  // "Pausar fora da tela" lives in the native service (Android); off by default.
  useEffect(() => {
    CircularBufferModule.setBackgroundSaverEnabled(backgroundSaverEnabled).catch(() => undefined);
  }, [backgroundSaverEnabled]);

  // Held back while pocket mode's black overlay covers the banner, the app is
  // in the background (the guard's notices arrive there) or another screen is
  // on top (Settings, Gallery), so the message
  // is still there to read when the user comes back to the screen.
  useEffect(() => {
    if (!noticeMessage || pocketMode.isActive || !appActive || !isFocused) {
      return undefined;
    }
    const timer = setTimeout(clearNotice, NOTICE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [noticeMessage, pocketMode.isActive, appActive, isFocused, clearNotice]);

  // "Desligar buffer após inatividade": only counts down while plain
  // buffering (never during a manual recording/save) with this screen in
  // front; any touch or hardware trigger restarts it. Firing stops the
  // native buffer through the same stop() unmount uses, then shows
  // AutoStoppedOverlay until the user taps "Retomar". Note that
  // useCircularBuffer's AppState handler restarts a dead buffer on return
  // to the foreground -- coming back to the app counts as activity, and the
  // overlay clears itself as soon as phase is 'buffering' again.
  const [autoStopped, setAutoStopped] = useState(false);
  const handleAutoStop = useCallback(() => {
    setAutoStopped(true);
    stop();
  }, [stop]);
  const autoStopArmed = autoStopMinutes > 0 && phase === 'buffering' && isFocused;
  const markAutoStopIdle = useIdleTimer(autoStopArmed, autoStopMinutes * 60_000, handleAutoStop);
  // A few minutes before, a warning: a phone left on the boat rail shouldn't
  // go dark without telling anyone. Off while shown, so the next touch (which
  // hides it) re-arms it for the next idle stretch.
  const [autoStopWarning, setAutoStopWarning] = useState(false);
  const handleAutoStopWarning = useCallback(() => {
    setAutoStopWarning(true);
    Vibration.vibrate(AUTO_STOP_WARNING_VIBRATION);
    AccessibilityInfo.announceForAccessibility(AUTO_STOP_WARNING_TEXT);
  }, []);
  const markAutoStopWarnIdle = useIdleTimer(
    autoStopArmed && !autoStopWarning && autoStopMinutes * 60_000 > AUTO_STOP_WARNING_MS,
    autoStopMinutes * 60_000 - AUTO_STOP_WARNING_MS,
    handleAutoStopWarning,
  );
  const markAutoStopActivity = useCallback(() => {
    markAutoStopIdle();
    markAutoStopWarnIdle();
    setAutoStopWarning(false);
  }, [markAutoStopIdle, markAutoStopWarnIdle]);
  useEffect(() => {
    if (!autoStopArmed) {
      setAutoStopWarning(false);
    }
  }, [autoStopArmed]);
  useEffect(() => {
    if (phase === 'buffering' || phase === 'recording') {
      setAutoStopped(false);
    }
  }, [phase]);
  const showAutoStopped = autoStopped && phase === 'idle';

  const handleResume = useCallback(() => {
    setAutoStopped(false);
    markAutoStopActivity();
    start();
  }, [markAutoStopActivity, start]);

  // Same semantics as the record button: stop while recording, otherwise
  // start; nothing while a save is still being finalized.
  const toggleRecording = useCallback(() => {
    if (phase === 'saving') {
      return;
    }
    if (phase === 'recording') {
      stopRecording();
    } else {
      startRecording();
    }
  }, [phase, startRecording, stopRecording]);

  // Works inside pocket mode too (that's most of its point -- recording
  // from a pocket without looking), and intentionally doesn't exit it.
  // After an auto-stop the same button brings the buffer back (where the
  // platform still delivers it with the camera off), instead of recording.
  const handleHardwareTrigger = useCallback(() => {
    markHintUsed('camera_hands_free');
    if (showAutoStopped) {
      handleResume();
      return;
    }
    markAutoStopActivity();
    toggleRecording();
  }, [showAutoStopped, handleResume, markAutoStopActivity, toggleRecording]);
  useHardwareTrigger(hardwareTriggersEnabled && isFocused, handleHardwareTrigger);

  // "Peguei!" voice command: same toggle as the hardware triggers. isFocused
  // stays true with the app backgrounded, so on Android it keeps working
  // with the screen locked (the mic lives in the foreground service); iOS
  // stops capture in the background, so there it simply hears nothing.
  const voiceAvailability = useVoiceCommandAvailability();
  const [voiceStartedNotice, setVoiceStartedNotice] = useState(false);

  // Auto-hide the voice-started banner once the recording stops (leaving
  // 'recording', or if start fails into 'idle'/'error') -- never on the
  // initial 'buffering' render right after handleVoiceTrigger starts it.
  const prevPhaseForVoiceNoticeRef = useRef(phase);
  useEffect(() => {
    const prev = prevPhaseForVoiceNoticeRef.current;
    prevPhaseForVoiceNoticeRef.current = phase;
    if ((prev === 'recording' && phase !== 'recording') || (phase !== 'buffering' && phase !== 'recording')) {
      setVoiceStartedNotice(false);
    }
  }, [phase]);

  // Held back while pocket mode covers the screen, same as noticeMessage.
  useEffect(() => {
    if (!voiceStartedNotice || pocketMode.isActive) {
      return undefined;
    }
    const timer = setTimeout(() => setVoiceStartedNotice(false), VOICE_NOTICE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [voiceStartedNotice, pocketMode.isActive]);

  const handleVoiceTrigger = useCallback(() => {
    if (phase !== 'buffering' && phase !== 'recording') {
      return;
    }
    const starting = phase === 'buffering';
    track('voice_command_detected', { acao: starting ? 'iniciar' : 'parar' });
    handleHardwareTrigger();
    if (starting) {
      setVoiceStartedNotice(true);
    }
  }, [phase, handleHardwareTrigger]);

  const handleDiscardVoiceRecording = useCallback(async () => {
    setVoiceStartedNotice(false);
    track('voice_recording_discarded');
    await stopRecording({ discard: true });
  }, [stopRecording]);
  const handleVoiceError = useCallback(() => {
    setNotice('Voz indisponível. Use o botão para gravar.');
  }, [setNotice]);
  const voiceStatus = useVoiceCommand(
    voiceCommandEnabled && voiceAvailability?.available === true && isFocused && !showAutoStopped,
    voiceSensitivity,
    handleVoiceTrigger,
    handleVoiceError,
  );

  // onTouchStart bubbles from every descendant (buttons, pinch overlay,
  // pocket overlay) without claiming the responder, so it's a cheap "the
  // user touched the screen" hook that doesn't interfere with any of them.
  const { markActivity: markPocketActivity } = pocketMode;
  const handleTouchStart = useCallback(() => {
    markPocketActivity();
    markAutoStopActivity();
  }, [markPocketActivity, markAutoStopActivity]);

  // Leaving this screen detaches the preview, which ends the recording: no
  // Settings or Gallery until it's over and saved. Their space stays, so nothing moves.
  const canLeave = phase !== 'recording' && phase !== 'saving';
  const canEnterPocketMode = phase === 'buffering' || phase === 'recording';

  // Contextual hints: only while calmly buffering with nothing else on screen
  // (never during a recording, in pocket mode, or over a banner). At most one
  // per session here (useHint), hands-free first: it's the one people miss most.
  const noteCameraOpen = useHintsStore(s => s.noteCameraOpen);
  const cameraOpens = useHintsStore(s => s.cameraOpens);
  const hintsHydrated = useHintsStore(s => s.hydrated);
  const cameraOpenNotedRef = useRef(false);
  useEffect(() => {
    // After the saved count is read, or this open would be lost (hintsStore).
    if (hintsHydrated && !cameraOpenNotedRef.current) {
      cameraOpenNotedRef.current = true;
      noteCameraOpen();
    }
  }, [hintsHydrated, noteCameraOpen]);
  const cameraCalm =
    phase === 'buffering' &&
    isFocused &&
    appActive &&
    !pocketMode.isActive &&
    !showAutoStopped &&
    !errorMessage &&
    !noticeMessage &&
    !autoStopWarning &&
    !voiceStartedNotice;
  const convite = usePescaCertaConvite({
    savedCount,
    canShow: cameraCalm,
    isRecordingOrSaving: phase === 'recording' || phase === 'saving',
  });
  const hintCalm = cameraCalm && !convite.active;
  const handsFreeText = handsFreeHint({
    offerVoice: voiceAvailability?.available === true && !voiceCommandEnabled,
  });
  const handsFree = useHint(
    'camera_hands_free',
    'camera',
    hintCalm && hardwareTriggersEnabled && hardwareTriggersSupported() && (savedCount > 0 || clips.length > 0),
    handsFreeText,
  );
  const pocketText = pocketModeHint({ auto: pocketModeAutoEnabled, delaySeconds: pocketModeDelaySeconds });
  const pocketHint = useHint(
    'camera_pocket_mode',
    'camera',
    hintCalm && canEnterPocketMode && cameraOpens >= 2 && !handsFree.visible,
    pocketText,
  );
  // Last of the camera's hints: brings people to Settings, where the tour is.
  const pocketHintSeen = useHintsStore(s => Boolean(s.seen.camera_pocket_mode));
  const settingsHint = useHint(
    'camera_settings',
    'camera',
    hintCalm && canLeave && cameraOpens >= 3 && pocketHintSeen && !handsFree.visible && !pocketHint.visible,
    CAMERA_SETTINGS_HINT,
  );
  // Hides the regular controls from TalkBack while an overlay covers them
  // (iOS gets the same via the overlay's accessibilityViewIsModal).
  const controlsA11y =
    pocketMode.isActive || showAutoStopped
      ? ({ importantForAccessibility: 'no-hide-descendants', accessibilityElementsHidden: true } as const)
      : {};

  return (
    <View
      style={styles.container}
      testID="camera-screen"
      onTouchStart={handleTouchStart}
    >
      <Preview style={StyleSheet.absoluteFill} isActive />
      <View
        style={StyleSheet.absoluteFill}
        {...pinchHandlers}
        testID="pinch-zoom-overlay"
      />

      <SafeAreaView
        edges={['top']}
        style={styles.topArea}
        pointerEvents="box-none"
        {...controlsA11y}
      >
        <View style={styles.topBar} pointerEvents="box-none">
          <BufferIndicator
            phase={phase}
            bufferSeconds={bufferSeconds}
            bufferFull={bufferFull}
            health={bufferHealth}
            voice={voiceStatus}
            paused={screenIdle}
          />
          <View style={styles.topBarActions} pointerEvents="box-none">
            {canEnterPocketMode && (
              <ScrimIconButton
                onPress={() => {
                  markHintUsed('camera_pocket_mode');
                  pocketMode.enter();
                }}
                accessibilityLabel="Ativar modo bolso (tela preta, continua gravando)"
                testID="enter-pocket-mode"
              >
                <PocketModeIcon />
              </ScrimIconButton>
            )}
            {canLeave ? (
              <ScrimIconButton
                onPress={() => {
                  markHintUsed('camera_settings');
                  navigation.navigate('Settings');
                }}
                accessibilityLabel="Abrir configurações"
                testID="open-settings"
              >
                <SettingsGearIcon />
              </ScrimIconButton>
            ) : (
              <View style={styles.settingsSpace} />
            )}
          </View>
        </View>

        {/* In the flow, so they sit below the badge however tall it is. */}
        {errorMessage && (
          <View style={styles.errorBanner} testID="error-banner" accessibilityLiveRegion="assertive">
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Pressable
              onPress={clearError}
              accessibilityRole="button"
              accessibilityLabel="Fechar aviso de erro"
              hitSlop={12}
            >
              <Text style={styles.errorDismiss}>Fechar</Text>
            </Pressable>
          </View>
        )}

        {autoStopWarning && !errorMessage && !voiceStartedNotice && (
          <Pressable
            onPress={markAutoStopActivity}
            style={styles.noticeBanner}
            testID="auto-stop-warning"
            accessibilityRole="button"
          >
            <Text style={styles.errorText}>{AUTO_STOP_WARNING_TEXT}</Text>
          </Pressable>
        )}

        {noticeMessage && !errorMessage && !voiceStartedNotice && !autoStopWarning && (
          <Pressable
            onPress={clearNotice}
            style={styles.noticeBanner}
            testID="notice-banner"
            accessibilityRole="button"
            accessibilityLiveRegion="polite"
            accessibilityHint="Toque para fechar"
          >
            <Text style={styles.errorText}>{noticeMessage}</Text>
          </Pressable>
        )}

        {voiceStartedNotice && !errorMessage && (
          <View style={styles.noticeBanner} testID="voice-recording-banner" accessibilityLiveRegion="polite">
            <Text style={styles.errorText}>Gravando por voz</Text>
            <Pressable
              onPress={handleDiscardVoiceRecording}
              testID="voice-recording-discard"
              accessibilityRole="button"
              accessibilityLabel="Parar e descartar gravação"
              hitSlop={8}
            >
              <Text style={styles.voiceDiscard}>Descartar</Text>
            </Pressable>
          </View>
        )}

        {pocketHint.visible && (
          <HintBubble
            text={pocketText}
            onDismiss={pocketHint.dismiss}
            arrow="up-end"
            arrowInset={HINT_POCKET_ARROW_INSET}
            testID="hint-pocket-mode"
          />
        )}

        {settingsHint.visible && (
          <HintBubble
            text={CAMERA_SETTINGS_HINT}
            onDismiss={settingsHint.dismiss}
            arrow="up-end"
            arrowInset={HINT_SETTINGS_ARROW_INSET}
            testID="hint-camera-settings"
          />
        )}
      </SafeAreaView>

      <SafeAreaView
        edges={['bottom']}
        style={styles.bottomArea}
        pointerEvents="box-none"
        {...controlsA11y}
      >
        <PescaCertaConviteCard
          visible={convite.visible}
          onAccept={convite.accept}
          onDismiss={convite.dismiss}
        />
        {handsFree.visible && (
          <HintBubble text={handsFreeText} onDismiss={handsFree.dismiss} arrow="down-center" testID="hint-hands-free" />
        )}
        <ZoomControl
          levels={pillLevels}
          zoomFactor={zoomFactor}
          onSelect={setZoom}
        />
        <View style={styles.bottomBar}>
          {canLeave ? (
            <GalleryButton
              lastClip={clips[0] ?? null}
              onPress={() => navigation.navigate('Gallery')}
            />
          ) : (
            <View style={styles.gallerySpace} />
          )}
          <RecordButton
            phase={phase}
            onPress={toggleRecording}
            paused={screenIdle}
            savedCount={savedCount}
          />
          <TorchButton available={torchAvailable} on={torchOn} busy={torchBusy} onPress={handleTorchPress} />
        </View>
      </SafeAreaView>

      {showAutoStopped && (
        <AutoStoppedOverlay minutes={autoStopMinutes} onResume={handleResume} />
      )}

      {pocketMode.isActive && (
        <PocketModeOverlay
          phase={phase}
          health={bufferHealth}
          voice={voiceStatus}
          torchOn={torchOn}
          onExit={pocketMode.exit}
        />
      )}
    </View>
  );
}
