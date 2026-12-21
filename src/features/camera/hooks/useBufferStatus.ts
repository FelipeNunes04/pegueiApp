import { useCallback, useEffect, useRef, useState } from 'react';
import { CircularBufferModule } from '../native/CircularBufferModule';
import { isBufferFull } from '../utils/bufferStatus';
import type { RecordingPhase } from '../../../shared/types';

const FILLING_POLL_MS = 1000;
const STEADY_POLL_MS = 5000;

/**
 * Asks native how much footage it really holds and whether the torch is really
 * lit, while the camera is in front. Both change behind JS's back (the ring
 * buffer restarts after a save, a recovery or a trip to Gallery; the system
 * turns the torch off when the phone overheats), so nothing here is
 * simulated with a timer.
 *
 * Polls every second only while the buffer fills, then every 5 s. In pocket
 * mode (`paused`) every 5 s is enough: nobody is looking at the badge.
 */
export function useBufferStatus(
  phase: RecordingPhase,
  bufferSeconds: number,
  { isFocused, paused }: { isFocused: boolean; paused: boolean },
) {
  /** Whether the whole configured window is held, or null while unknown (old binary, stopped buffer). */
  const [bufferFull, setBufferFull] = useState<boolean | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [torchBusy, setTorchBusy] = useState(false);
  // Bumped by every toggle: a poll answered with the state from before the
  // tap must not flip the button back.
  const torchSeqRef = useRef(0);

  const active = phase === 'buffering' || phase === 'recording' || phase === 'saving';
  const running = isFocused && active;
  const filling = phase === 'buffering' && !paused;

  useEffect(() => {
    if (!running) {
      setBufferFull(null);
      setTorchOn(false);
      // Kept while another screen is in front, so the button is there on return.
      if (!active) setTorchAvailable(false);
      return undefined;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const seq = torchSeqRef.current;
      const status = await CircularBufferModule.getBufferStatus().catch(() => null);
      if (cancelled) return;
      if (status) {
        if (phase === 'buffering') setBufferFull(isBufferFull(status.bufferedSeconds, bufferSeconds));
        if (seq === torchSeqRef.current) {
          setTorchAvailable(status.torchAvailable);
          setTorchOn(status.torchOn);
        }
      }
      const steady = !filling || (status !== null && isBufferFull(status.bufferedSeconds, bufferSeconds));
      timer = setTimeout(poll, steady ? STEADY_POLL_MS : FILLING_POLL_MS);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [running, active, phase, filling, bufferSeconds]);

  /** Resolves false when the phone refused (too hot, no flash, buffer stopped). */
  const setTorch = useCallback(async (on: boolean): Promise<boolean> => {
    torchSeqRef.current += 1;
    setTorchBusy(true);
    try {
      setTorchOn(await CircularBufferModule.setTorch(on));
      return true;
    } catch {
      return false;
    } finally {
      torchSeqRef.current += 1;
      setTorchBusy(false);
    }
  }, []);

  return { bufferFull, torchAvailable, torchOn, torchBusy, setTorch };
}
