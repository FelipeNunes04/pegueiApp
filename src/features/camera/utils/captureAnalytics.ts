import { recordError, track, type Lente } from '../../../analytics';
import { Platform } from 'react-native';
import { useSettingsStore } from '../../settings/store/settingsStore';
import { useCameraStore } from '../store/cameraStore';
import { hasProCaptureNow } from '../../billing/entitlementsStore';
import { effectiveFps, effectiveQuality } from '../../billing/planLimits';
import type { VideoFps, VideoQuality } from '../../../shared/types';

/** Below 1x the ultra-wide (0.5x) lens is the one capturing. */
export function lensForZoom(zoomFactor: number): Lente {
  return zoomFactor < 1 ? '0.5x' : '1x';
}

export interface CaptureContext {
  buffer_s: number;
  resolucao: VideoQuality;
  fps: VideoFps;
  lente: Lente;
}

/**
 * The settings in effect right now, read from the stores (no render needed).
 * Quality and fps are what the camera really records: a free user with 4K
 * or 60 fps saved records 1080p/30 (see billing/planLimits.ts).
 */
export function currentCaptureContext(): CaptureContext {
  const settings = useSettingsStore.getState();
  const hasProCapture = hasProCaptureNow();
  return {
    buffer_s: settings.bufferSeconds,
    resolucao: effectiveQuality(settings.videoQuality, hasProCapture),
    fps: effectiveFps(settings.fps, hasProCapture),
    lente: lensForZoom(useCameraStore.getState().zoomFactor),
  };
}

/**
 * Short, stable text for capture_failed: the stage plus the native error
 * code when there is one (E_SAVE_FAILED, E_NOT_BUFFERING...), otherwise the
 * start of the message. Never includes file paths.
 */
export function captureErrorLabel(stage: 'buffer_start' | 'record_start' | 'record_stop' | 'native' | 'finalized', err: unknown): string {
  let detail = 'unknown';
  if (err && typeof err === 'object') {
    const { code, message } = err as { code?: unknown; message?: unknown };
    if (typeof code === 'string' && code) detail = code;
    else if (typeof message === 'string' && message) detail = message;
  } else if (typeof err === 'string' && err) {
    detail = err;
  }
  return `${stage}:${detail.replace(/\/\S+/g, '<path>')}`.slice(0, 100);
}

/** Minutes with one decimal, for buffer_stopped. */
export function minutesSince(startedAt: number, now: number = Date.now()): number {
  return Math.round(((now - startedAt) / 60000) * 10) / 10;
}

type CaptureStage = 'buffer_start' | 'record_start' | 'record_stop' | 'native' | 'finalized';

/**
 * What kind of capture_failed this is. Only `falha` (and a busy camera) is the app failing;
 * the rest are a permission the user denied, a trigger with the buffer off or a second
 * recording, or a full phone. Before this split they all counted as one failure rate.
 */
export type CaptureFailureKind = 'falha' | 'camera_ocupada' | 'permissao' | 'uso' | 'armazenamento';

export function captureFailureKind(label: string): CaptureFailureKind {
  if (/E_(CAMERA|MICROPHONE)_PERMISSION/.test(label)) return 'permissao';
  if (/E_NOT_BUFFERING|E_ALREADY_BUFFERING|Já existe uma gravação/.test(label)) return 'uso';
  if (/E_STORAGE_FULL/.test(label)) return 'armazenamento';
  if (/E_CAMERA_BUSY/.test(label)) return 'camera_ocupada';
  return 'falha';
}

/**
 * One place for capture_failed: the analytics event gets the kind and the capture settings
 * (does 4K or 60 fps fail more?), and real failures also go to Crashlytics as non-fatals with
 * the device, so they can be diagnosed.
 */
export function trackCaptureFailure(stage: CaptureStage, err: unknown): void {
  const erro = captureErrorLabel(stage, err);
  const tipo = captureFailureKind(erro);
  const ctx = currentCaptureContext();
  track('capture_failed', {
    erro,
    tipo,
    resolucao: ctx.resolucao,
    fps: ctx.fps,
    lente: ctx.lente,
    plataforma: Platform.OS === 'ios' ? 'ios' : 'android',
  });
  if (tipo === 'falha' || tipo === 'camera_ocupada') {
    recordError(new Error(`capture_failed ${erro} (${ctx.resolucao}/${ctx.fps}fps/${ctx.lente})`), 'capture');
  }
}
