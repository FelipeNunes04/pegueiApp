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

/** Resolves true when the caller should open the paywall now (and marks it as shown). */
export async function shouldOfferProAfterSaves(): Promise<boolean> {
  try {
    if (!isPaywallEnabled()) return false;
    if (isProSnapshot(useEntitlementsStore.getState().snapshot)) return false;
    const threshold = getConfigNumber('paywall_after_saves');
    if (threshold <= 0) return false;
    if ((await AsyncStorage.getItem(SHOWN_KEY)) === 'true') return false;
    if ((await getSavedVideosCount()) < threshold) return false;
    await AsyncStorage.setItem(SHOWN_KEY, 'true');
    return true;
  } catch {
    return false;
  }
}
