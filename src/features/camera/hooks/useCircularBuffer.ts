import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import RNFS from 'react-native-fs';
import { requestNotifications } from 'react-native-permissions';
import {
  CircularBufferModule,
  circularBufferEvents,
  type CircularBufferErrorEvent,
  type CircularBufferHealthEvent,
  type CircularBufferRecordingFinalizedEvent,
} from '../native/CircularBufferModule';
import { getFlag } from '../../../config/remoteConfig';
import { useCameraStore } from '../store/cameraStore';
import { useRecordingStore } from '../../../shared/store/recordingStore';
import { useSettingsStore } from '../../settings/store/settingsStore';
import { deleteClip, encodeClipFilename } from '../../../shared/utils/files';
import { setUserProperties, startTrace, track, type TraceHandle } from '../../../analytics';
import { noteBufferStarted, noteBufferStopped, noteCaptureSaved } from '../../../analytics/fishingSession';
import { recordVideoSaved } from '../../review/reviewPrompt';
import { captureErrorLabel, currentCaptureContext, lensForZoom, minutesSince, trackCaptureFailure } from '../utils/captureAnalytics';
import {
  announceRecordingStarted,
  announceRecordingStopped,
  playErrorFeedback,
  playStartFeedback,
  playStopFeedback,
} from '../utils/recordingFeedback';
import { resolveSupportedFps, resolveSupportedQuality } from '../../../shared/utils/captureCapabilities';
import { VIDEO_QUALITY_PRESETS, type RecordingPhase, type SavedClip } from '../../../shared/types';
import { captureErrorText } from '../utils/captureErrorText';

type BackgroundStopReason = 'idle' | 'bateria_baixa';

const BACKGROUND_STOP_NOTICE: Record<BackgroundStopReason, string> = {
  idle: 'O Peguei ficou fora da tela por um tempo sem gravar e pausou para poupar bateria. Já voltou a gravar.',
  bateria_baixa: 'Bateria baixa: o Peguei pausou fora da tela. Já voltou a gravar; carregue quando puder.',
};

function backgroundStopReason(reason: unknown): BackgroundStopReason | null {
  return reason === 'idle' || reason === 'bateria_baixa' ? reason : null;
}

/**
 * Owns the lifecycle of the native circular buffer: start on mount (once
 * permissions are granted), stop on unmount, and exposes imperative
 * startRecording()/stopRecording() that the manual record button calls --
 * start begins a manual recording (its length is however long the user
 * keeps recording, not a fixed post-roll), stop finalizes it into a saved
 * clip that concatenates the pre-roll buffer with the manually recorded
 * segment. See DECISIONS.md.
 *
 * start/stop are useCallbacks keyed on bufferSeconds/videoQuality/fps, so
 * their identity changes whenever a setting changes -- CameraScreen's effect
 * depends on [start, stop], not [], specifically so a settings change while
 * the buffer is already running tears it down and reopens it with the new
 * config instead of silently continuing with whatever was configured at the
 * very first mount.
 */
// Asked once per app session: start() also runs for every automatic restart
// (settings change, foreground return, retried setup), none of which should
// re-prompt the user.
let notificationPermissionRequested = false;

/** How long the first start() waits for the notification prompt's answer. */
const NOTIFICATION_PROMPT_WAIT_MS = 10_000;

export function resetNotificationPermissionRequestForTests() {
  notificationPermissionRequested = false;
}

// Rename to embed the real duration in the filename so a cold directory
// listing (listSavedClips, used by GalleryScreen and after app restarts) can
// recover it without decoding the video -- see the comment on
// encodeClipFilename in utils/files.ts.
async function renameClipWithDuration(path: string, createdAt: number, durationSeconds: number): Promise<string> {
  const dir = path.slice(0, path.lastIndexOf('/'));
  const renamedPath = `${dir}/${encodeClipFilename(createdAt, durationSeconds * 1000)}`;
  try {
    await RNFS.moveFile(path, renamedPath);
    return renamedPath;
  } catch {
    // Non-fatal: keep the clip under its original path/name if the rename
    // fails -- it's still saved and playable, it just won't show its real
    // duration on a cold directory re-listing. Not worth failing the whole
    // save over a rename.
    return path;
  }
}

// Finalized events already turned into a clip (or an error). Every mounted copy
// of this hook gets the same event object, and only one may handle it: the
// first moves the file, so a second one would add a clip whose file is gone,
// which crashed the thumbnail extractor on Android (Crashlytics, 1.4.0/1.4.1).
const handledFinalizedEvents = new WeakSet<CircularBufferRecordingFinalizedEvent>();

const FINALIZED_REASON_TEXT: Record<CircularBufferRecordingFinalizedEvent['reason'], string> = {
  stopped: 'a câmera foi desligada',
  recovery: 'a câmera foi reiniciada',
  memoryLimit: 'a memória do celular encheu',
};

function finalizedMessage(reason: CircularBufferRecordingFinalizedEvent['reason'], outcome: string): string {
  const why = FINALIZED_REASON_TEXT[reason];
  return why ? `Gravação encerrada: ${why}. ${outcome}` : `Gravação encerrada. ${outcome}`;
}

// Only moves out of an in-progress recording: a restart may already have put
// the phase back on 'buffering' by the time this arrives, and forcing 'idle'
// over that would strand a live buffer showing "Parado".
function phaseAfterFinalized(
  current: RecordingPhase,
  reason: CircularBufferRecordingFinalizedEvent['reason'],
): RecordingPhase {
  if (current !== 'recording' && current !== 'saving') {
    return current;
  }
  return reason === 'stopped' ? 'idle' : 'buffering';
}

// Native rejects stopManualRecording() with this message (code E_SAVE_FAILED,
// shared with real save failures, so the code alone can't tell them apart)
// when it already ended the recording on its own.
function isNoRecordingInProgress(err: unknown): boolean {
  return err instanceof Error && /nenhuma gravação em andamento|no recording in progress/i.test(err.message);
}

function logVideoSaved(durationSeconds: number) {
  const { resolucao, fps, lente } = currentCaptureContext();
  track('video_saved', { duracao_s: Math.round(durationSeconds), resolucao, fps, lente });
  noteCaptureSaved();
  recordVideoSaved().catch(() => undefined);
}

// camera_cold_start: from the JS bundle starting to the first running
// buffer, only when the app opens straight on the camera (App.tsx calls
// markCameraColdStartEligible). Otherwise the trace is never stopped, so it
// is never sent.
let coldStartTrace: TraceHandle | null = null;
let coldStartEligible = false;
let coldStartDone = false;

/** Starts camera_cold_start. Call at app start (App.tsx module scope). */
export function markAppStartForCameraTrace(): void {
  if (!coldStartTrace && !coldStartDone) coldStartTrace = startTrace('camera_cold_start');
}

/** The first screen is the camera: the first buffer start ends camera_cold_start. */
export function markCameraColdStartEligible(): void {
  coldStartEligible = true;
}

function finishColdStart(): void {
  if (coldStartDone) return;
  coldStartDone = true;
  if (coldStartEligible) coldStartTrace?.stop();
  coldStartTrace = null;
}

/** Tests only. */
export function resetCameraColdStartForTests(): void {
  coldStartTrace = null;
  coldStartEligible = false;
  coldStartDone = false;
}

// How long to keep "Salvando..." for a recording native ended on its own,
// in case its finalized event never comes.
const FINALIZED_WAIT_MS = 20000;
// The preview reopens the camera by itself when this screen comes back, and
// starting it from here at the same time would open it twice.
const REFOCUS_CHECK_MS = 2000;

// The id listSavedClips() gives the same file, so refreshing the list doesn't
// swap the id under an open clip.
function clipIdFor(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** `isFocused`: the camera is the screen in front, not just mounted under another one. */
export function useCircularBuffer(isFocused = true) {
  const bufferSeconds = useSettingsStore(s => s.bufferSeconds);
  const videoQuality = useSettingsStore(s => s.videoQuality);
  const fps = useSettingsStore(s => s.fps);
  const setVideoQuality = useSettingsStore(s => s.setVideoQuality);
  const setFps = useSettingsStore(s => s.setFps);
  const loadCaptureCapabilities = useCameraStore(s => s.loadCaptureCapabilities);
  const phase = useRecordingStore(s => s.phase);
  const setPhase = useRecordingStore(s => s.setPhase);
  const setError = useRecordingStore(s => s.setError);
  const addClip = useRecordingStore(s => s.addClip);
  const setBufferHealth = useRecordingStore(s => s.setBufferHealth);
  const setNotice = useRecordingStore(s => s.setNotice);

  const isMountedRef = useRef(true);
  // The FINALIZED_WAIT_MS fallback of stopRecording(). Cancelled by whatever
  // settles that recording, or it could end the "Salvando..." of a later one.
  const finalizedWaitRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    isMountedRef.current = false;
    clearTimeout(finalizedWaitRef.current);
  }, []);

  // Bumped by every start()/stop(): only the latest call may touch the phase.
  // CameraScreen's effect runs stop() then start() back to back on a config
  // change, and start() reaches setPhase('buffering') long before stop()'s
  // native round-trip resolves -- without this, stop() would then overwrite
  // it with 'idle' while the new buffer is running.
  const lifecycleGenerationRef = useRef(0);
  // True from a successful startManualRecording() until that recording is
  // accounted for by stopRecording() or CircularBufferRecordingFinalized.
  const recordingActiveRef = useRef(false);
  // The clip the finalized event already handled, in case an in-flight
  // stopManualRecording() also resolves with it.
  const finalizedPathRef = useRef<string | null>(null);
  // When the running buffer started, for buffer_stopped's duration. Null while stopped.
  const bufferStartedAtRef = useRef<number | null>(null);
  // The buffer_start trace of the start() in flight.
  const startTraceRef = useRef<TraceHandle | null>(null);
  const logBufferStopped = useCallback(() => {
    if (bufferStartedAtRef.current === null) return;
    track('buffer_stopped', { duracao_min: minutesSince(bufferStartedAtRef.current) });
    bufferStartedAtRef.current = null;
    noteBufferStopped();
  }, []);

  // Errors that happen after startBuffering()'s promise already resolved
  // (camera becomes busy, session disconnected mid-buffer) have no pending
  // Promise to reject on the native side, so they arrive as a device event
  // instead. Without this, a mid-session camera failure would leave the UI
  // silently stuck on "buffering" forever with no error banner. See DECISIONS.md.
  useEffect(() => {
    if (!circularBufferEvents) {
      return undefined;
    }
    const subscription = circularBufferEvents.addListener(
      'CircularBufferError',
      (event: CircularBufferErrorEvent) => {
        trackCaptureFailure('native', event);
        if (isMountedRef.current) {
          setError(captureErrorText('native', event));
          playErrorFeedback();
        }
      },
    );
    return () => subscription.remove();
  }, [setError]);

  // Android only: fired by CircularBufferForegroundService when the user taps
  // "Parar" on the persistent background-recording notification -- that stops
  // CameraEncoderController directly (no JS round-trip), so without this the
  // UI would stay stuck showing 'buffering'/'recording' even though the
  // native buffer already stopped, especially if the app was still
  // backgrounded when the notification action fired. Must stay gated to
  // Android: the iOS native module never declares this in supportedEvents(),
  // so subscribing to it there throws (RCTEventEmitter enforces the
  // supported-events list at addListener time).
  useEffect(() => {
    if (!circularBufferEvents || Platform.OS !== 'android') {
      return undefined;
    }
    const subscription = circularBufferEvents.addListener(
      'CircularBufferStoppedExternally',
      (event?: { reason?: string } | null) => {
        logBufferStopped();
        // The background guard (CircularBufferForegroundService) ended an idle
        // background buffer to save battery. Returning to the app restarts it;
        // the notice says why it was off.
        const reason = backgroundStopReason(event?.reason);
        if (reason) {
          track('buffer_background_stopped', { motivo: reason });
          setNotice(BACKGROUND_STOP_NOTICE[reason]);
        }
        if (isMountedRef.current) {
          setPhase('idle');
        }
      },
    );
    return () => subscription.remove();
  }, [setPhase, logBufferStopped, setNotice]);

  // Native watchdog/thermal/interruption state (see the bridge contract in
  // docs/plans/2026-10-21-reliability-battery-triggers.md). Emitted only on
  // transitions, so the store keeps the last one until start()/stop()
  // resets it -- a fresh pipeline is healthy until told otherwise. Both
  // platforms declare this event (iOS lists it in supportedEvents()), so
  // unlike CircularBufferStoppedExternally it isn't platform-gated.
  useEffect(() => {
    if (!circularBufferEvents) {
      return undefined;
    }
    const subscription = circularBufferEvents.addListener(
      'CircularBufferHealth',
      (event: CircularBufferHealthEvent) => {
        if (isMountedRef.current) {
          setBufferHealth(event.state);
        }
      },
    );
    return () => subscription.remove();
  }, [setBufferHealth]);

  // Native ended the recording on its own (buffer stopped, pipeline recovery,
  // memory cap) and already saved or failed the clip, so this finishes what
  // stopRecording() would have: feedback, gallery entry, phase.
  useEffect(() => {
    if (!circularBufferEvents) {
      return undefined;
    }
    const handleFinalized = async (event: CircularBufferRecordingFinalizedEvent) => {
      if (!recordingActiveRef.current && useRecordingStore.getState().phase !== 'recording') {
        return;
      }
      recordingActiveRef.current = false;
      clearTimeout(finalizedWaitRef.current);
      // Before the duplicate check: the copy whose stopManualRecording() is in
      // flight may not be the one that handles the event.
      finalizedPathRef.current = event.path ?? null;
      if (handledFinalizedEvents.has(event)) {
        return;
      }
      handledFinalizedEvents.add(event);

      if (event.error || !event.path) {
        trackCaptureFailure('finalized', event.error ?? event.reason);
        track('capture_discarded', { motivo: 'encerrada_sem_salvar' });
        const current = useRecordingStore.getState().phase;
        setError(finalizedMessage(event.reason, 'Não foi possível salvar o vídeo.'));
        setPhase(phaseAfterFinalized(current, event.reason));
        if (isMountedRef.current) {
          playErrorFeedback();
        }
        return;
      }
      playStopFeedback();

      const createdAt = Date.now();
      const durationSeconds = event.durationSeconds ?? 0;
      const finalPath =
        event.durationSeconds === undefined
          ? event.path
          : await renameClipWithDuration(event.path, createdAt, durationSeconds);
      if (isMountedRef.current) {
        addClip({ id: clipIdFor(finalPath), path: finalPath, createdAt, durationSeconds, triggeredBy: 'manual' });
        setNotice(finalizedMessage(event.reason, 'O vídeo foi salvo.'));
        setPhase(phaseAfterFinalized(useRecordingStore.getState().phase, event.reason));
      }
      logVideoSaved(durationSeconds);
    };
    // An older iOS binary doesn't declare this event, and subscribing to an
    // undeclared one can throw (see the Android-only listener above). This
    // listener is optional, so that must not take the screen down.
    try {
      const subscription = circularBufferEvents.addListener('CircularBufferRecordingFinalized', handleFinalized);
      return () => subscription.remove();
    } catch {
      return undefined;
    }
  }, [setError, setPhase, addClip, setNotice]);

  const start = useCallback(async () => {
    const generation = ++lifecycleGenerationRef.current;
    try {
      // Best-effort/fire-and-forget: lets the Android background-recording
      // notification (see CircularBufferForegroundService) actually show up.
      // Not gating start() on this -- a denied/unavailable notification
      // permission must not block recording, it only means the foreground
      // service runs invisibly (still functionally protected). iOS has no
      // equivalent background-recording feature, so this is skipped there.
      if (Platform.OS === 'android' && !notificationPermissionRequested) {
        notificationPermissionRequested = true;
        // Wait for the answer (capped) before the foreground service starts:
        // Android drops a service notification posted before the grant, so
        // on the very first launch "Peguei está gravando" only showed after
        // a restart. Granted, denied or no answer, recording starts anyway.
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          requestNotifications([]).catch(() => undefined),
          new Promise<void>(resolve => {
            timer = setTimeout(resolve, NOTIFICATION_PROMPT_WAIT_MS);
          }),
        ]);
        clearTimeout(timer);
        if (generation !== lifecycleGenerationRef.current) {
          return;
        }
      }
      // Guards against a persisted quality/fps the device can't actually
      // deliver (e.g. settings restored from a more capable phone's
      // backup) -- resolves to the nearest supported option instead of
      // asking the native buffer for something it will fail or silently
      // downgrade. When this actually corrects something, updating
      // settingsStore changes this callback's own identity again (see its
      // deps below), which re-triggers CameraScreen's effect for one extra
      // harmless start/stop cycle -- the buffer already started correctly
      // with the resolved values on *this* call either way.
      const capabilities = await loadCaptureCapabilities();
      if (generation !== lifecycleGenerationRef.current) {
        return;
      }
      const resolvedQuality = resolveSupportedQuality(capabilities, videoQuality);
      const resolvedFps = resolveSupportedFps(capabilities, resolvedQuality, fps);
      if (resolvedQuality !== videoQuality) setVideoQuality(resolvedQuality);
      if (resolvedFps !== fps) setFps(resolvedFps);

      const preset = VIDEO_QUALITY_PRESETS[resolvedQuality];
      const bufferTrace = startTrace('buffer_start');
      bufferTrace.putAttribute('resolucao', resolvedQuality);
      bufferTrace.putAttribute('buffer_s', String(bufferSeconds));
      startTraceRef.current = bufferTrace;
      // Set *before* the native call: startBuffering() resolves as soon as
      // the session is armed, and a setup failure (e.g. no back camera,
      // camera busy) arrives separately as a CircularBufferError event on
      // another thread -- often before this promise's resolution reaches JS.
      // Setting 'buffering' after the await let that resolution overwrite
      // the 'error' phase, leaving "Sempre gravando" (and its pulse) on
      // screen with nothing recording.
      if (isMountedRef.current) {
        setBufferHealth('healthy');
        setPhase('buffering');
      }
      await CircularBufferModule.startBuffering({
        bufferSeconds,
        width: preset.width,
        height: preset.height,
        fps: resolvedFps,
        ultraWide: getFlag('ultra_wide_enabled'),
      });
      startTraceRef.current?.stop();
      startTraceRef.current = null;
      finishColdStart();
      if (generation === lifecycleGenerationRef.current) {
        // A fresh native start opens at 1x: makes useZoom apply the chosen
        // level again, or the 0,5x pill would stay lit over a 1x image.
        useCameraStore.getState().invalidateZoomRange();
        logBufferStopped();
        bufferStartedAtRef.current = Date.now();
        const lente = lensForZoom(useCameraStore.getState().zoomFactor);
        track('buffer_started', { buffer_s: bufferSeconds, lente });
        setUserProperties({ buffer_s_preferido: String(bufferSeconds), lente_preferida: lente });
        noteBufferStarted({ buffer_s: bufferSeconds, lente, resolucao: resolvedQuality, fps: resolvedFps });
      }
    } catch (err) {
      // A failed start is not timed: the trace is dropped, not sent.
      startTraceRef.current = null;
      trackCaptureFailure('buffer_start', err);
      track('camera_init_failed', {
        erro: captureErrorLabel('buffer_start', err),
        lente: lensForZoom(useCameraStore.getState().zoomFactor),
      });
      if (isMountedRef.current && generation === lifecycleGenerationRef.current) {
        setError(captureErrorText('buffer_start', err));
        playErrorFeedback();
      }
    }
  }, [bufferSeconds, videoQuality, fps, setVideoQuality, setFps, loadCaptureCapabilities, setPhase, setError, setBufferHealth, logBufferStopped]);

  // Neither platform can keep the actual Camera2/AVCaptureSession alive once
  // the OS backgrounds the app (Android: revoked outright without a
  // foreground service, see FeatureFlags.BACKGROUND_RECORDING_ENABLED; iOS:
  // always suspended, see DECISIONS.md "Background recording"), and unlike
  // in-app navigation to Settings/Gallery, backgrounding never
  // detaches/reattaches the native preview view -- so nothing else re-triggers
  // a restart. Without this, returning to the app after backgrounding it
  // would leave the buffer silently dead until the user happened to navigate
  // elsewhere and back. isBuffering() is checked first so this never
  // interrupts a buffer that's still actually alive (e.g. Android with the
  // background-recording flag on).
  //
  // Only a real trip through 'background' counts: on iOS, Control Center or
  // an incoming call alert go active -> inactive -> active without the app
  // ever leaving the screen, and restarting then would undo the inactivity
  // auto-stop. A flag rather than the previous state, so a return that passes
  // through 'inactive' on its way back still counts.
  //
  // Under Gallery or Settings the camera is off anyway, so the restart waits
  // until this screen is back in front.
  const isFocusedRef = useRef(isFocused);
  const restartOnFocusRef = useRef(false);
  const restartIfStopped = useCallback(() => {
    CircularBufferModule.isBuffering()
      .then(stillBuffering => {
        if (!stillBuffering && isMountedRef.current) {
          start();
        }
      })
      .catch(() => undefined);
  }, [start]);
  useEffect(() => {
    isFocusedRef.current = isFocused;
    if (!isFocused || !restartOnFocusRef.current) return undefined;
    const timer = setTimeout(() => {
      restartOnFocusRef.current = false;
      restartIfStopped();
    }, REFOCUS_CHECK_MS);
    return () => clearTimeout(timer);
  }, [isFocused, restartIfStopped]);
  useEffect(() => {
    let wasBackgrounded = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'background') {
        wasBackgrounded = true;
        return;
      }
      if (nextState !== 'active' || !wasBackgrounded) return;
      wasBackgrounded = false;
      if (isFocusedRef.current) {
        restartIfStopped();
      } else {
        restartOnFocusRef.current = true;
      }
    });
    return () => subscription.remove();
  }, [restartIfStopped]);

  const stop = useCallback(async () => {
    const generation = ++lifecycleGenerationRef.current;
    logBufferStopped();
    try {
      await CircularBufferModule.stopBuffering();
    } finally {
      if (isMountedRef.current && generation === lifecycleGenerationRef.current) {
        setBufferHealth('healthy');
        setPhase('idle');
      }
    }
  }, [setPhase, setBufferHealth, logBufferStopped]);

  const startRecording = useCallback(async () => {
    try {
      await CircularBufferModule.startManualRecording();
      recordingActiveRef.current = true;
      track('capture_triggered', { buffer_s: useSettingsStore.getState().bufferSeconds });
      if (isMountedRef.current) {
        setPhase('recording');
        playStartFeedback();
        announceRecordingStarted();
      }
    } catch (err) {
      // Returning to this screen (e.g. from Gallery) detaches/reattaches
      // the native preview, which reopens the camera+mic asynchronously --
      // tapping record before that finishes surfaces E_NOT_BUFFERING even
      // though the buffer is about to be ready again. How long the reopen
      // takes varies (it now also sets up the mic), so poll isBuffering()
      // for a few seconds instead of guessing a single fixed delay, and
      // only retry the actual start once it reports ready.
      const code = err && typeof err === 'object' && 'code' in err ? (err as { code?: unknown }).code : undefined;
      if (code === 'E_NOT_BUFFERING') {
        for (let attempt = 0; attempt < 10; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 300));
          if (!isMountedRef.current) {
            return;
          }
          const isBuffering = await CircularBufferModule.isBuffering().catch(() => false);
          if (!isBuffering) {
            continue;
          }
          try {
            await CircularBufferModule.startManualRecording();
            recordingActiveRef.current = true;
            track('capture_triggered', { buffer_s: useSettingsStore.getState().bufferSeconds });
            if (isMountedRef.current) {
              setPhase('recording');
              playStartFeedback();
              announceRecordingStarted();
            }
          } catch (retryErr) {
            trackCaptureFailure('record_start', retryErr);
            if (isMountedRef.current) {
              setError(captureErrorText('record_start', retryErr));
              playErrorFeedback();
            }
          }
          return;
        }
      }
      trackCaptureFailure('record_start', err);
      if (isMountedRef.current) {
        setError(captureErrorText('record_start', err));
        playErrorFeedback();
      }
    }
  }, [setPhase, setError]);

  /** `discard`: throws the recording away. Nothing is announced or counted as saved. */
  const stopRecording = useCallback(async ({ discard = false } = {}): Promise<SavedClip | null> => {
    const tappedAt = Date.now();
    const saveTrace = startTrace('capture_save');
    setPhase('saving');
    try {
      const result = await CircularBufferModule.stopManualRecording();
      recordingActiveRef.current = false;
      if (result.path === finalizedPathRef.current) {
        return null;
      }
      if (isMountedRef.current) {
        playStopFeedback();
        if (!discard) {
          announceRecordingStopped();
        }
      }
      if (discard) {
        // Still on 'saving': leaving it refreshes the clip list, which must not find the file.
        await deleteClip(result.path).catch(() => undefined);
        if (isMountedRef.current) setPhase('buffering');
        return null;
      }
      const createdAt = Date.now();
      const finalPath = await renameClipWithDuration(result.path, createdAt, result.durationSeconds);

      const clip: SavedClip = {
        id: clipIdFor(finalPath),
        path: finalPath,
        createdAt,
        durationSeconds: result.durationSeconds,
        triggeredBy: 'manual',
      };
      if (isMountedRef.current) {
        addClip(clip);
        setPhase('buffering');
      }
      const { buffer_s, resolucao } = currentCaptureContext();
      saveTrace.putAttribute('resolucao', resolucao);
      saveTrace.putAttribute('buffer_s', String(buffer_s));
      saveTrace.stop();
      track('capture_latency_measured', { toque_ate_salvo_ms: Date.now() - tappedAt, buffer_s, resolucao });
      logVideoSaved(result.durationSeconds);
      return clip;
    } catch (err) {
      // Native already ended this recording on its own: not a failed save.
      // The finalized event (which may still be on its way, so
      // recordingActiveRef stays set for it) reports the outcome; all that's
      // left here is not staying stuck on 'saving'.
      if (isNoRecordingInProgress(err)) {
        const settle = async () => {
          const stillBuffering = await CircularBufferModule.isBuffering().catch(() => true);
          if (isMountedRef.current && useRecordingStore.getState().phase === 'saving') {
            setPhase(stillBuffering ? 'buffering' : 'idle');
          }
        };
        if (recordingActiveRef.current) {
          // Still being written: stay on 'saving' until the event. Going back to
          // 'buffering' would let a new recording start, and the event of this
          // one would then end it on screen while native kept recording.
          clearTimeout(finalizedWaitRef.current);
          finalizedWaitRef.current = setTimeout(async () => {
            // Cleared last: an event arriving meanwhile is still this recording's.
            await settle();
            recordingActiveRef.current = false;
          }, FINALIZED_WAIT_MS);
        } else {
          await settle();
        }
        return null;
      }
      recordingActiveRef.current = false;
      trackCaptureFailure('record_stop', err);
      track('capture_discarded', { motivo: 'erro_salvar' });
      if (isMountedRef.current) {
        setError(captureErrorText('record_stop', err));
        playErrorFeedback();
        // The native buffer normally keeps running when one save fails, and
        // staying on 'error' would read as if it had stopped.
        if (await CircularBufferModule.isBuffering().catch(() => true)) {
          setPhase('buffering');
        }
      }
      return null;
    }
  }, [setPhase, setError, addClip]);

  return { phase, start, stop, startRecording, stopRecording };
}
