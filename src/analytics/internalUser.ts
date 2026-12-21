/**
 * Marks the developer's own devices in analytics (user property `usuario_interno`), so the
 * store numbers are not mixed with test use. Development builds are always internal; on a
 * store or TestFlight build, tap the app version 7 times in Ajustes to switch it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { setUserProperties } from './track';

const KEY = '@peguei_usuario_interno';

declare const __DEV__: boolean;

function isDevBuild(): boolean {
  return typeof __DEV__ !== 'undefined' && __DEV__;
}

export async function isInternalUser(): Promise<boolean> {
  if (isDevBuild()) return true;
  try {
    return (await AsyncStorage.getItem(KEY)) === '1';
  } catch {
    return false;
  }
}

/** Sends the property once per app start. */
export async function applyInternalUser(): Promise<void> {
  const internal = await isInternalUser();
  setUserProperties({ usuario_interno: internal ? 'sim' : 'nao' });
}

/** Switches the flag on this device and returns the new value. */
export async function toggleInternalUser(): Promise<boolean> {
  const next = !(await isInternalUser());
  try {
    await AsyncStorage.setItem(KEY, next ? '1' : '0');
  } catch {
    // Best effort: the property below still goes out for this session.
  }
  setUserProperties({ usuario_interno: next ? 'sim' : 'nao' });
  return next;
}
