import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { CircularBufferPreview } from './native/CircularBufferModule';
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
import { useDemoBufferStatus, useDemoCircularBuffer, useDemoZoom } from '../../demo/useDemoCircularBuffer';
import { DemoCameraPreview } from '../../demo/DemoCameraPreview';

// Picked once at module load. DEMO_MODE is a constant false outside debug
// builds launched with -pegueiDemo, so normal builds always get the real
// native buffer, zoom and preview (see src/demo/demoMode.ts).
const useBuffer = DEMO_MODE ? useDemoCircularBuffer : useCircularBuffer;
const useCameraStatus = DEMO_MODE ? useDemoBufferStatus : useBufferStatus;
const useCameraZoom = DEMO_MODE ? useDemoZoom : useZoom;
const Preview = DEMO_MODE ? DemoCameraPreview : CircularBufferPreview;

type Props = NativeStackScreenProps<RootStackParamList, 'Camera'>;

const NOTICE_DURATION_MS = 6000;
const VOICE_NOTICE_DURATION_MS = 8000;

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
  const voiceCommandEnabled = useSettingsStore(s => s.voiceCommandEnabled);
  const voiceSensitivity = useSettingsStore(s => s.voiceSensitivity);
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

  const { bufferFull, torchAvailable, torchOn, torchBusy, setTorch } = useCameraStatus(phase, bufferSeconds, {
    isFocused,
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

  // Held back while pocket mode's black overlay covers the banner, so the
  // message is still there to read when the user comes back to the screen.
  useEffect(() => {
    if (!noticeMessage || pocketMode.isActive) {
      return undefined;
    }
    const timer = setTimeout(clearNotice, NOTICE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [noticeMessage, pocketMode.isActive, clearNotice]);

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
  const markAutoStopActivity = useIdleTimer(
    autoStopMinutes > 0 && phase === 'buffering' && isFocused,
    autoStopMinutes * 60_000,
    handleAutoStop,
  );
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
  const handleHardwareTrigger = useCallback(() => {
    markAutoStopActivity();
    toggleRecording();
  }, [markAutoStopActivity, toggleRecording]);
  useHardwareTrigger(
    hardwareTriggersEnabled && isFocused && !showAutoStopped,
    handleHardwareTrigger,
  );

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
            paused={pocketMode.isActive}
          />
          <View style={styles.topBarActions} pointerEvents="box-none">
            {canEnterPocketMode && (
              <ScrimIconButton
                onPress={pocketMode.enter}
                accessibilityLabel="Ativar modo bolso (tela preta, continua gravando)"
                testID="enter-pocket-mode"
              >
                <PocketModeIcon />
              </ScrimIconButton>
            )}
            {canLeave ? (
              <ScrimIconButton
                onPress={() => navigation.navigate('Settings')}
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
          <View style={styles.errorBanner} testID="error-banner">
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Pressable onPress={clearError}>
              <Text style={styles.errorDismiss}>Fechar</Text>
            </Pressable>
          </View>
        )}

        {noticeMessage && !errorMessage && !voiceStartedNotice && (
          <Pressable
            onPress={clearNotice}
            style={styles.noticeBanner}
            testID="notice-banner"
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
      </SafeAreaView>

      <SafeAreaView
        edges={['bottom']}
        style={styles.bottomArea}
        pointerEvents="box-none"
        {...controlsA11y}
      >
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
            paused={pocketMode.isActive}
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
