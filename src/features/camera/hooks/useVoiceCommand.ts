import { useEffect, useRef, useState } from 'react';
import {
  CircularBufferModule,
  circularBufferEvents,
  type CircularBufferVoiceErrorEvent,
  type CircularBufferVoiceTriggerEvent,
  type VoiceCommandStatus,
} from '../native/CircularBufferModule';
import { getFlag } from '../../../config/remoteConfig';
import { track } from '../../../analytics';
import type { VoiceSensitivity } from '../../../shared/types';

/**
 * Whether the "Peguei!" voice command can be offered at all: the build has
 * the openWakeWord model files (native status) and the remote
 * kill switch is on. `null` while the native status is still loading.
 */
export function useVoiceCommandAvailability(): VoiceCommandStatus | null {
  const [status, setStatus] = useState<VoiceCommandStatus | null>(null);
  useEffect(() => {
    let cancelled = false;
    CircularBufferModule.getVoiceCommandStatus()
      .catch((): VoiceCommandStatus => ({ available: false, reason: 'not_linked', keywords: [] }))
      .then(result => {
        if (cancelled) return;
        setStatus(
          result.available && !getFlag('voice_command_enabled')
            ? { ...result, available: false, reason: 'remote_disabled' }
            : result,
        );
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return status;
}

/** 'listening' only once native confirms the engine is running; 'error' lasts until it restarts. */
export type VoiceStatus = 'off' | 'listening' | 'error';

/**
 * Runs the native wake word while `enabled` and forwards detections to
 * onTrigger (native already drops a second fire of the same utterance).
 * Mirrors useHardwareTrigger: the callbacks are read through refs, so they
 * see the caller's latest phase without restarting the engine on every
 * render. Changing `sensitivity` restarts it (the threshold is fixed at start).
 *
 * The listener is attached before the engine starts so the first detection
 * can't be missed. Engine failures (a model that won't load, inference
 * errors) are tracked and reported once per start via onError; the caller decides
 * what to tell the user. Returns the engine's state for the camera badge.
 */
export function useVoiceCommand(
  enabled: boolean,
  sensitivity: VoiceSensitivity,
  onTrigger: (event: CircularBufferVoiceTriggerEvent) => void,
  onError?: (event: CircularBufferVoiceErrorEvent) => void,
): VoiceStatus {
  const [status, setStatus] = useState<VoiceStatus>('off');
  const onTriggerRef = useRef(onTrigger);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onTriggerRef.current = onTrigger;
    onErrorRef.current = onError;
  }, [onTrigger, onError]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    let reportedError = false;
    let cancelled = false;
    const triggerSubscription = circularBufferEvents?.addListener(
      'CircularBufferVoiceTrigger',
      (event: CircularBufferVoiceTriggerEvent) => onTriggerRef.current(event),
    );
    const errorSubscription = circularBufferEvents?.addListener(
      'CircularBufferVoiceError',
      (event: CircularBufferVoiceErrorEvent) => {
        if (reportedError) return;
        reportedError = true;
        setStatus('error');
        track('voice_command_error', { motivo: event.reason });
        onErrorRef.current?.(event);
      },
    );
    CircularBufferModule.setVoiceCommandEnabled(true, sensitivity)
      .catch(() => false)
      .then(running => {
        if (!cancelled && !reportedError) setStatus(running ? 'listening' : 'error');
      });
    return () => {
      cancelled = true;
      setStatus('off');
      triggerSubscription?.remove();
      errorSubscription?.remove();
      CircularBufferModule.setVoiceCommandEnabled(false, sensitivity).catch(() => undefined);
    };
  }, [enabled, sensitivity]);

  return status;
}
