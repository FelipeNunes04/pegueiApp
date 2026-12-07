import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, Vibration } from 'react-native';
import RNFS from 'react-native-fs';
import { requestNotifications } from 'react-native-permissions';
import {
  CircularBufferModule,
  circularBufferEvents,
  type CircularBufferErrorEvent,
  type CircularBufferHealthEvent,
  type CircularBufferRecordingFinalizedEvent,
} from '../native/CircularBufferModule';
import { useCameraStore } from '../store/cameraStore';
import { useRecordingStore } from '../../../shared/store/recordingStore';
import { useSettingsStore } from '../../settings/store/settingsStore';
import { encodeClipFilename } from '../../../shared/utils/files';
import { setUserProperties, startTrace, track, type TraceHandle } from '../../../analytics';
import { noteBufferStarted, noteBufferStopped, noteCaptureSaved } from '../../../analytics/fishingSession';
import { recordVideoSaved } from '../../review/reviewPrompt';
import { captureErrorLabel, currentCaptureContext, lensForZoom, minutesSince } from '../utils/captureAnalytics';
import { resolveSupportedFps, resolveSupportedQuality } from '../../../shared/utils/captureCapabilities';
import { useProCapture } from '../../billing/entitlementsStore';
import { effectiveFps, effectiveQuality, isFpsPro, isQualityPro } from '../../billing/planLimits';
import { VIDEO_QUALITY_PRESETS, type RecordingPhase, type SavedClip } from '../../../shared/types';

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
// Distinct vibration patterns (single short pulse vs. two short pulses) so
// start/stop are also distinguishable by feel, on top of the distinct start/
// stop sounds (see CircularBufferModule.playRecordingStartSound/StopSound --
// Android plays a MediaActionSound, iOS a synthesized AVAudioPlayer tone).
function playStartFeedback() {
  Vibration.vibrate(40);
  try {
    CircularBufferModule.playRecordingStartSound();
  } catch {
    // Non-fatal: an unlinked/unavailable native module must not block recording.
  }
}

function playStopFeedback() {
  Vibration.vibrate([0, 40, 80, 40]);
  try {
    CircularBufferModule.playRecordingStopSound();
  } catch {
    // Non-fatal: see playStartFeedback.
  }
}

// Asked once per app session: start() also runs for every automatic restart
// (settings change, foreground return, retried setup), none of which should
// re-prompt the user.
let notificationPermissionRequested = false;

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

const FINALIZED_REASON_TEXT: Record<CircularBufferRecordingFinalizedEvent['reason'], string> = {
  stopped: 'o buffer foi desligado',
  recovery: 'a câmera foi reiniciada',
  memoryLimit: 'limite de memória atingido',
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

export function useCircularBuffer() {
  const bufferSeconds = useSettingsStore(s => s.bufferSeconds);
  const videoQuality = useSettingsStore(s => s.videoQuality);
  const fps = useSettingsStore(s => s.fps);
  const setVideoQuality = useSettingsStore(s => s.setVideoQuality);
  const setFps = useSettingsStore(s => s.setFps);
  const loadCaptureCapabilities = useCameraStore(s => s.loadCaptureCapabilities);
  const phase = useRecordingStore(s => s.phase);
  // 4K / 60 fps need Pro (when the remote gate is on). Only what is recorded
  // is capped; the saved choice stays, so it comes back when the user is Pro.
  // A plan change (purchase, renewal, expiry) can arrive from the store at
  // any time and restarts the buffer (see start's deps), so while a clip is
  // being recorded or saved the last value is held: a plan change must never
  // cut a catch short. It also only matters for a Pro quality/fps, so for
  // other choices the value is fixed and 1080p/30 users never see a restart.
  const liveProCapture = useProCapture();
  const isCapturing = phase === 'recording' || phase === 'saving';
  const [heldProCapture, setHeldProCapture] = useState(liveProCapture);
  if (!isCapturing && heldProCapture !== liveProCapture) {
    setHeldProCapture(liveProCapture);
  }
  const hasProCapture = isQualityPro(videoQuality) || isFpsPro(fps) ? heldProCapture : true;
  const setPhase = useRecordingStore(s => s.setPhase);
  const setError = useRecordingStore(s => s.setError);
  const addClip = useRecordingStore(s => s.addClip);
  const setBufferHealth = useRecordingStore(s => s.setBufferHealth);
  const setNotice = useRecordingStore(s => s.setNotice);

  const isMountedRef = useRef(true);
  useEffect(() => () => {
    isMountedRef.current = false;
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
        track('capture_failed', { erro: captureErrorLabel('native', event) });
        if (isMountedRef.current) {
          setError(event.message);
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
      () => {
        logBufferStopped();
        if (isMountedRef.current) {
          setPhase('idle');
        }
      },
    );
    return () => subscription.remove();
  }, [setPhase, logBufferStopped]);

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
      playStopFeedback();

      if (event.error || !event.path) {
        track('capture_failed', { erro: captureErrorLabel('finalized', event.error ?? event.reason) });
        track('capture_discarded', { motivo: 'encerrada_sem_salvar' });
        const current = useRecordingStore.getState().phase;
        setError(finalizedMessage(event.reason, 'Não foi possível salvar o vídeo.'));
        setPhase(phaseAfterFinalized(current, event.reason));
        return;
      }

      finalizedPathRef.current = event.path;
      const createdAt = Date.now();
      const durationSeconds = event.durationSeconds ?? 0;
      const finalPath =
        event.durationSeconds === undefined
          ? event.path
          : await renameClipWithDuration(event.path, createdAt, durationSeconds);
      if (isMountedRef.current) {
        addClip({ id: `${createdAt}`, path: finalPath, createdAt, durationSeconds, triggeredBy: 'manual' });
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
        requestNotifications([]).catch(() => undefined);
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
      const supportedQuality = resolveSupportedQuality(capabilities, videoQuality);
      const supportedFps = resolveSupportedFps(capabilities, supportedQuality, fps);
      if (supportedQuality !== videoQuality) setVideoQuality(supportedQuality);
      if (supportedFps !== fps) setFps(supportedFps);
      const resolvedQuality = effectiveQuality(supportedQuality, hasProCapture);
      const resolvedFps = resolveSupportedFps(
        capabilities,
        resolvedQuality,
        effectiveFps(supportedFps, hasProCapture),
      );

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
      });
      startTraceRef.current?.stop();
      startTraceRef.current = null;
      finishColdStart();
      if (generation === lifecycleGenerationRef.current) {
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
      track('capture_failed', { erro: captureErrorLabel('buffer_start', err) });
      track('camera_init_failed', {
        erro: captureErrorLabel('buffer_start', err),
        lente: lensForZoom(useCameraStore.getState().zoomFactor),
      });
      if (isMountedRef.current && generation === lifecycleGenerationRef.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível iniciar o buffer de vídeo.');
      }
    }
  }, [bufferSeconds, videoQuality, fps, hasProCapture, setVideoQuality, setFps, loadCaptureCapabilities, setPhase, setError, setBufferHealth, logBufferStopped]);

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
  useEffect(() => {
    let wasBackgrounded = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'background') {
        wasBackgrounded = true;
        return;
      }
      if (nextState !== 'active' || !wasBackgrounded) return;
      wasBackgrounded = false;
      CircularBufferModule.isBuffering()
        .then(stillBuffering => {
          if (!stillBuffering && isMountedRef.current) {
            start();
          }
        })
        .catch(() => undefined);
    });
    return () => subscription.remove();
  }, [start]);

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
            }
          } catch (retryErr) {
            track('capture_failed', { erro: captureErrorLabel('record_start', retryErr) });
            if (isMountedRef.current) {
              setError(retryErr instanceof Error ? retryErr.message : 'Não foi possível iniciar a gravação.');
            }
          }
          return;
        }
      }
      track('capture_failed', { erro: captureErrorLabel('record_start', err) });
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível iniciar a gravação.');
      }
    }
  }, [setPhase, setError]);

  const stopRecording = useCallback(async (): Promise<SavedClip | null> => {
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
      }
      const createdAt = Date.now();
      const finalPath = await renameClipWithDuration(result.path, createdAt, result.durationSeconds);

      const clip: SavedClip = {
        id: `${createdAt}`,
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
        const stillBuffering = await CircularBufferModule.isBuffering().catch(() => true);
        if (isMountedRef.current && useRecordingStore.getState().phase === 'saving') {
          setPhase(stillBuffering ? 'buffering' : 'idle');
        }
        return null;
      }
      recordingActiveRef.current = false;
      track('capture_failed', { erro: captureErrorLabel('record_stop', err) });
      track('capture_discarded', { motivo: 'erro_salvar' });
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível salvar o clipe.');
        // The native buffer keeps running regardless of whether this one
        // save failed -- leaving phase stuck at 'saving' would read as
        // "the buffer stopped working" even though it's still buffering.
        setPhase('buffering');
      }
      return null;
    }
  }, [setPhase, setError, addClip]);

  return { phase, start, stop, startRecording, stopRecording };
}
