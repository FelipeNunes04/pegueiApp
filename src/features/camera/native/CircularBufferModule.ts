import { NativeEventEmitter, NativeModules, Platform, requireNativeComponent, type ViewProps } from 'react-native';
import type {
  BeepVolume,
  BufferConfig,
  BufferHealth,
  CaptureCapabilities,
  SaveClipResult,
  VoiceSensitivity,
} from '../../../shared/types';

export interface ZoomInfo {
  minZoom: number;
  maxZoom: number;
  /** True only when the hardware exposes a lens below 1x (e.g. iPhone/high-end Android ultra-wide). */
  hasUltraWide: boolean;
}

interface CircularBufferNativeInterface {
  startBuffering(config: BufferConfig): Promise<void>;
  stopBuffering(): Promise<void>;
  startManualRecording(): Promise<void>;
  stopManualRecording(): Promise<SaveClipResult>;
  /** Fire-and-forget: plays the synthesized record-start beep at the level from setBeepVolume. */
  playRecordingStartSound(): void;
  /** Fire-and-forget: plays the synthesized record-stop beep at the level from setBeepVolume. */
  playRecordingStopSound(): void;
  isBuffering(): Promise<boolean>;
  /** Returns the zoom factor actually applied (clamped to the device's supported range). */
  setZoom(factor: number): Promise<number>;
  getZoomInfo(): Promise<ZoomInfo>;
  getCaptureCapabilities(): Promise<CaptureCapabilities>;
  /**
   * Pocket mode: dims the screen to ~minimum brightness and stops
   * compositing the preview, while capture/encode keeps running untouched.
   */
  setPocketMode(enabled: boolean): Promise<void>;
  /** Android only (a no-op elsewhere): lets the background guard stop an idle or low-battery buffer. */
  setBackgroundSaverEnabled(enabled: boolean): Promise<void>;
  /**
   * Lets volume buttons, Bluetooth shutter remotes (Android) and the
   * iPhone Camera Control / volume buttons via AVCaptureEventInteraction
   * (iOS 17.2+) emit CircularBufferHardwareTrigger instead of their default
   * action.
   */
  setHardwareTriggerEnabled(enabled: boolean): Promise<void>;
  /**
   * Android: the system screen timeout in ms (null if unreadable). iOS: not
   * implemented -- the iOS module keeps the screen awake while buffering.
   */
  getScreenOffTimeout(): Promise<number | null>;
  /**
   * Whether this build can run the "Peguei!" wake word (openWakeWord model
   * files present). Cheap: doesn't load the models.
   */
  getVoiceCommandStatus(): Promise<VoiceCommandStatus>;
  /**
   * Starts/stops the wake word on the camera's own mic audio; resolves
   * whether it's running. Engine start-up failures arrive later as
   * CircularBufferVoiceError. Android keeps listening with the screen off.
   */
  setVoiceCommandEnabled(enabled: boolean, sensitivity: VoiceSensitivity): Promise<boolean>;
  /** Android: PowerManager.isIgnoringBatteryOptimizations. iOS: always true. */
  isIgnoringBatteryOptimizations(): Promise<boolean>;
  /** Real buffered footage and torch state. Null on a binary older than this method. */
  getBufferStatus(): Promise<NativeBufferStatus | null>;
  /** Resolves the applied state; rejects when there is no torch or the phone refuses (too hot). */
  setTorch(enabled: boolean): Promise<boolean>;
  /** Level of the next record start/stop beeps; native builds them right away. */
  setBeepVolume(level: Exclude<BeepVolume, 'off'>): void;
  /** Android: media volume 0..1, which the beep follows (null if unreadable). iOS: not implemented. */
  getMediaVolume(): Promise<number | null>;
  /** Android: one step up on the media volume, showing the system panel; resolves the new 0..1. */
  raiseMediaVolume(): Promise<number | null>;
  /** Android: opens the system battery-optimization list (never the direct REQUEST_ dialog -- Play policy). iOS: no-op. */
  openBatteryOptimizationSettings(): Promise<void>;
}

const LINKING_ERROR =
  `The native module 'CircularBufferModule' is not linked. Make sure: \n\n` +
  Platform.select({ ios: "- You have run 'pod install'\n", default: '' }) +
  '- You rebuilt the app after installing the native module\n' +
  '- You are not running in a simulator/emulator without camera support';

const NativeCircularBuffer = NativeModules.CircularBufferModule as CircularBufferNativeInterface | undefined;

function assertLinked(): CircularBufferNativeInterface {
  if (!NativeCircularBuffer) {
    throw new Error(LINKING_ERROR);
  }
  return NativeCircularBuffer;
}

function callOptional<T>(
  method: keyof CircularBufferNativeInterface,
  call: (module: CircularBufferNativeInterface) => Promise<T>,
  fallback: T,
): Promise<T> {
  if (!NativeCircularBuffer || typeof NativeCircularBuffer[method] !== 'function') {
    return Promise.resolve(fallback);
  }
  return call(NativeCircularBuffer);
}

export const CircularBufferModule: CircularBufferNativeInterface = {
  startBuffering: config => assertLinked().startBuffering(config),
  stopBuffering: () => assertLinked().stopBuffering(),
  startManualRecording: () => assertLinked().startManualRecording(),
  stopManualRecording: () => assertLinked().stopManualRecording(),
  playRecordingStartSound: () => assertLinked().playRecordingStartSound(),
  playRecordingStopSound: () => assertLinked().playRecordingStopSound(),
  isBuffering: () => assertLinked().isBuffering(),
  setZoom: factor => assertLinked().setZoom(factor),
  getZoomInfo: () => assertLinked().getZoomInfo(),
  getCaptureCapabilities: () => assertLinked().getCaptureCapabilities(),
  // The ones below are progressive enhancements, not part of the core
  // capture path -- so unlike the methods above they resolve to a harmless
  // fallback instead of throwing when the module (or just this method, e.g.
  // a native binary older than the JS bundle) is missing. A missing
  // pocket-mode/hardware-trigger/battery hook must never take the camera
  // screen down with it.
  setPocketMode: enabled => callOptional('setPocketMode', m => m.setPocketMode(enabled), undefined),
  setBackgroundSaverEnabled: enabled =>
    callOptional('setBackgroundSaverEnabled', m => m.setBackgroundSaverEnabled(enabled), undefined),
  setHardwareTriggerEnabled: enabled =>
    callOptional('setHardwareTriggerEnabled', m => m.setHardwareTriggerEnabled(enabled), undefined),
  getScreenOffTimeout: () => callOptional('getScreenOffTimeout', m => m.getScreenOffTimeout(), null),
  getVoiceCommandStatus: () =>
    callOptional('getVoiceCommandStatus', m => m.getVoiceCommandStatus(), VOICE_UNAVAILABLE),
  setVoiceCommandEnabled: (enabled, sensitivity) =>
    callOptional('setVoiceCommandEnabled', m => m.setVoiceCommandEnabled(enabled, sensitivity), false),
  // true = "nothing to fix", so an unknown status never shows the battery card.
  isIgnoringBatteryOptimizations: () =>
    callOptional('isIgnoringBatteryOptimizations', m => m.isIgnoringBatteryOptimizations(), true),
  openBatteryOptimizationSettings: () =>
    callOptional('openBatteryOptimizationSettings', m => m.openBatteryOptimizationSettings(), undefined),
  getBufferStatus: () => callOptional('getBufferStatus', m => m.getBufferStatus(), null),
  setTorch: enabled => callOptional('setTorch', m => m.setTorch(enabled), false),
  getMediaVolume: () => callOptional('getMediaVolume', m => m.getMediaVolume(), null),
  raiseMediaVolume: () => callOptional('raiseMediaVolume', m => m.raiseMediaVolume(), null),
  setBeepVolume: level => {
    if (typeof NativeCircularBuffer?.setBeepVolume === 'function') NativeCircularBuffer.setBeepVolume(level);
  },
};

/** Payload of each event the native module emits, for NativeEventEmitter's typing. */
type CircularBufferEventMap = {
  CircularBufferError: [CircularBufferErrorEvent];
  /** Native may send no payload (older binaries): listeners must accept a missing event. */
  CircularBufferStoppedExternally: [{ reason?: string }];
  CircularBufferHealth: [CircularBufferHealthEvent];
  CircularBufferRecordingFinalized: [CircularBufferRecordingFinalizedEvent];
  CircularBufferHardwareTrigger: [CircularBufferHardwareTriggerEvent];
  CircularBufferVoiceTrigger: [CircularBufferVoiceTriggerEvent];
  CircularBufferVoiceError: [CircularBufferVoiceErrorEvent];
};

export const circularBufferEvents = NativeCircularBuffer
  ? new NativeEventEmitter<CircularBufferEventMap>(NativeModules.CircularBufferModule)
  : undefined;

export type NativeBufferStatus = { bufferedSeconds: number; torchAvailable: boolean; torchOn: boolean };

export type CircularBufferErrorEvent = { code: string; message: string };

/** Emitted only on transitions -- see BufferHealth in shared/types. */
export type CircularBufferHealthEvent = { state: BufferHealth; reason?: string };

/**
 * Emitted when native ends an in-flight manual recording on its own. By then
 * native has already saved the clip (`path`) or failed (`error`). Binaries
 * older than this contract simply never emit it.
 */
export type CircularBufferRecordingFinalizedEvent = {
  reason: 'stopped' | 'recovery' | 'memoryLimit';
  path?: string;
  durationSeconds?: number;
  error?: string;
};

export type HardwareTriggerSource = 'volumeUp' | 'volumeDown' | 'camera' | 'media' | 'enter' | 'captureButton';

export type CircularBufferHardwareTriggerEvent = { source: HardwareTriggerSource };

/**
 * `reason` is 'ok' or why the build can't run it: no_keyword (no keyword
 * classifier), no_model (feature models missing), or 'not_linked' for a
 * binary without the method.
 */
export type VoiceCommandStatus = { available: boolean; reason: string; keywords: string[] };

export const VOICE_UNAVAILABLE: VoiceCommandStatus = { available: false, reason: 'not_linked', keywords: [] };

/** `keyword` is the keyword file's label, e.g. "Peguei" for peguei.tflite. */
export type CircularBufferVoiceTriggerEvent = { keyword: string };

/**
 * The engine couldn't start or stopped: init_failed (a model file wouldn't
 * load), process_failed (inference failed mid-session).
 */
export type CircularBufferVoiceErrorEvent = { reason: string; message?: string | null };

/**
 * Native preview surface backed by the platform camera session that also
 * feeds the encoder (Camera2 on Android, AVCaptureSession on iOS). A plain
 * <Camera> component from a third-party lib is intentionally not used here:
 * the buffer must observe the exact same frames the preview shows.
 */
export interface CircularBufferPreviewProps extends ViewProps {
  isActive: boolean;
}

export const CircularBufferPreview = requireNativeComponent<CircularBufferPreviewProps>('CircularBufferPreviewView');
