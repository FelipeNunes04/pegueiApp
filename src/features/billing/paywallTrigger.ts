import AsyncStorage from '@react-native-async-storage/async-storage';
import { getConfigNumber } from '../../config/remoteConfig';
import { getSavedVideosCount } from '../review/reviewPrompt';
import { isPaywallEnabled, isProSnapshot, useEntitlementsStore } from './entitlementsStore';

/**
 * The Pro offer at the moment of value: once, when the gallery opens after
 * the user has saved `paywall_after_saves` videos (2 by default). Never on
 * the first launch, never over the camera (a dialog there could cost the
 * next catch). Opening the paywall from a Pro option in Settings is separate
 * and always allowed.
 */
const SHOWN_KEY = 'peguei:paywallAfterSavesShown';
const LAUNCHED_KEY = 'peguei:launchedBefore';

let firstLaunch: Promise<boolean> | null = null;

/**
 * Call once at boot. The launch that first sees this key missing counts as
 * the first one, and that includes the first launch after updating from a
 * version without it: an updated user is not met with the paywall either.
 */
export function noteAppLaunch(): Promise<boolean> {
  firstLaunch ??= AsyncStorage.getItem(LAUNCHED_KEY)
    .then(async seen => {
      if (seen === 'true') return false;
      await AsyncStorage.setItem(LAUNCHED_KEY, 'true');
      return true;
    })
    .catch(() => false);
  return firstLaunch;
}

/**
 * Whether the caller should open the paywall now. It does not mark the offer
 * as used: call markProOfferShown when the paywall really opens, so leaving
 * the gallery before this resolves does not waste the only offer.
 */
export async function shouldOfferProAfterSaves(): Promise<boolean> {
  try {
    if (!isPaywallEnabled()) return false;
    if (firstLaunch && (await firstLaunch)) return false;
    if (isProSnapshot(useEntitlementsStore.getState().snapshot)) return false;
    const threshold = getConfigNumber('paywall_after_saves');
    if (threshold <= 0) return false;
    if ((await AsyncStorage.getItem(SHOWN_KEY)) === 'true') return false;
    return (await getSavedVideosCount()) >= threshold;
  } catch {
    return false;
  }
}

export async function markProOfferShown(): Promise<void> {
  await AsyncStorage.setItem(SHOWN_KEY, 'true').catch(() => undefined);
}

/** Tests only. */
export function resetLaunchForTests(): void {
  firstLaunch = null;
}
