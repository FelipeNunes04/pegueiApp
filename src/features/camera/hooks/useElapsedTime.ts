import { useEffect, useRef, useState } from 'react';

const TICK_MS = 1000;
/** Lands a little after the boundary, so the floor() in the readout has already moved. */
const TICK_SLACK_MS = 15;

/**
 * Milliseconds since `running` became true. `paused` (pocket mode) only stops
 * the ticking, never resets the start, so the readout is right again the
 * moment it resumes.
 */
export function useElapsedTime(running: boolean, paused: boolean): number {
  const [elapsedMs, setElapsedMs] = useState(0);
  const startedAtRef = useRef<number | null>(null);

  useEffect(() => {
    startedAtRef.current = running ? Date.now() : null;
    setElapsedMs(0);
  }, [running]);

  // The readout shows whole seconds, so one update per second, timed to land
  // just after each second boundary, is all it needs (it used to tick every
  // 250 ms: four renders a second for one visible change).
  useEffect(() => {
    if (!running || paused) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const elapsed = Date.now() - (startedAtRef.current ?? Date.now());
      setElapsedMs(elapsed);
      timer = setTimeout(tick, TICK_MS - (elapsed % TICK_MS) + TICK_SLACK_MS);
    };
    tick();
    return () => clearTimeout(timer);
  }, [running, paused]);

  return elapsedMs;
}
