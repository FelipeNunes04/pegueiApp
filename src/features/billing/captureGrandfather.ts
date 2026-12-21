import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEntitlementsStore } from './entitlementsStore';

/**
 * 4K and 60 fps were free up to 1.4.0. Taking them away from someone who
 * already records that way would be a downgrade on update, so on the first
 * launch of 1.5.0 an existing user whose saved settings use either keeps
 * them for free. Fresh installs, and existing users on 1080p/30, get the
 * Pro rule.
 *
 * Reads the raw AsyncStorage keys (not the stores) so it sees what the
 * previous version saved, before anything in this launch rewrites it.
 * Decided once and kept in the entitlements store.
 */
const ONBOARDING_KEY = 'peguei:onboardingCompleted';
const SETTINGS_KEY = 'peguei-settings';

export function usesProCapture(settingsJson: string | null): boolean {
  if (!settingsJson) return false;
  try {
    const parsed: unknown = JSON.parse(settingsJson);
    const state = (parsed as { state?: { videoQuality?: unknown; fps?: unknown } } | null)?.state;
    return state?.videoQuality === '4k' || state?.fps === 60;
  } catch {
    return false;
  }
}

async function waitForEntitlementsHydration(): Promise<void> {
  const api = useEntitlementsStore.persist;
  if (api.hasHydrated()) return;
  await new Promise<void>(resolve => {
    const unsubscribe = api.onFinishHydration(() => {
      unsubscribe();
      resolve();
    });
  });
}

/** Resolves the decision, making it on the first call ever. Never throws. */
export async function evaluateCaptureGrandfather(): Promise<boolean> {
  try {
    await waitForEntitlementsHydration();
    const decided = useEntitlementsStore.getState().captureGrandfathered;
    if (decided !== null) return decided;
    const [onboarding, settings] = await Promise.all([
      AsyncStorage.getItem(ONBOARDING_KEY),
      AsyncStorage.getItem(SETTINGS_KEY),
    ]);
    const grandfathered = onboarding === 'true' && usesProCapture(settings);
    useEntitlementsStore.getState().setCaptureGrandfathered(grandfathered);
    return grandfathered;
  } catch {
    return false;
  }
}
