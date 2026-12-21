import { useEffect, useRef, useState } from 'react';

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

  useEffect(() => {
    if (!running || paused) return undefined;
    const tick = () => setElapsedMs(Date.now() - (startedAtRef.current ?? Date.now()));
    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [running, paused]);

  return elapsedMs;
}
