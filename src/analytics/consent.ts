import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';

/**
 * Local analytics opt-out (LGPD). Stored only on the phone. While the saved
 * choice is still being read at startup, track() holds events in memory and
 * sends or drops them once it is known.
 */
const STORAGE_KEY = 'peguei:analyticsOptOut';

interface ConsentState {
  hydrated: boolean;
  enabled: boolean;
}

export const useAnalyticsConsent = create<ConsentState>(() => ({
  hydrated: false,
  enabled: true,
}));

export async function loadAnalyticsConsent(): Promise<boolean> {
  let enabled = true;
  try {
    enabled = (await AsyncStorage.getItem(STORAGE_KEY)) !== 'true';
  } catch {
    enabled = true;
  }
  useAnalyticsConsent.setState({ hydrated: true, enabled });
  return enabled;
}

export function saveAnalyticsConsent(enabled: boolean): void {
  useAnalyticsConsent.setState({ hydrated: true, enabled });
  const write = enabled ? AsyncStorage.removeItem(STORAGE_KEY) : AsyncStorage.setItem(STORAGE_KEY, 'true');
  write.catch(() => undefined);
}

/**
 * Separate consent for fishing data (species and bait tagged on a clip, sent
 * with the state picked in onboarding). On by default like usage data, and
 * it only sends while usage data is also on. Stored only on the phone.
 */
const FISHING_DATA_KEY = 'peguei:fishingDataOptOut';

export const useFishingDataConsent = create<ConsentState>(() => ({
  hydrated: false,
  enabled: true,
}));

export async function loadFishingDataConsent(): Promise<boolean> {
  let enabled = true;
  try {
    enabled = (await AsyncStorage.getItem(FISHING_DATA_KEY)) !== 'true';
  } catch {
    enabled = true;
  }
  useFishingDataConsent.setState({ hydrated: true, enabled });
  return enabled;
}

export function saveFishingDataConsent(enabled: boolean): void {
  useFishingDataConsent.setState({ hydrated: true, enabled });
  const write = enabled ? AsyncStorage.removeItem(FISHING_DATA_KEY) : AsyncStorage.setItem(FISHING_DATA_KEY, 'true');
  write.catch(() => undefined);
}

/**
 * Both switches read from the phone and on. Either one off, or not read yet
 * at startup, blocks the tag event: a saved opt-out is never skipped.
 */
export function canSendFishingData(): boolean {
  const usage = useAnalyticsConsent.getState();
  const fishing = useFishingDataConsent.getState();
  return usage.hydrated && usage.enabled && fishing.hydrated && fishing.enabled;
}
