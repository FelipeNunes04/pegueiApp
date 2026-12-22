import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/**
 * Whether the app is in front (anything but AppState 'background': 'inactive'
 * is a passing state, e.g. Control Center, and the initial state can be unknown). Screen-only work -- badge
 * polling, pulses, clocks -- stops when this is false: on Android the buffer
 * keeps recording in the background, and nothing on screen needs updating
 * while nobody can see it.
 */
export function useAppActive(): boolean {
  const [active, setActive] = useState(AppState.currentState !== 'background');

  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setActive(state !== 'background'));
    return () => sub.remove();
  }, []);

  return active;
}
