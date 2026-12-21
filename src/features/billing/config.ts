import { Platform } from 'react-native';

/**
 * RevenueCat setup. The public SDK keys are meant to ship inside the app
 * (they can only read offerings and make purchases for the device's own
 * store account), so they live here and not in a secret.
 *
 * While a key is empty, billing stays off: the app behaves as before, no
 * paywall, no Pro gate (see isBillingConfigured).
 */
export const REVENUECAT_API_KEYS = {
  ios: '',
  android: '',
} as const;

/** The one entitlement every Pro product (monthly, annual, later the combo) unlocks. */
export const PRO_ENTITLEMENT_ID = 'pro';

/**
 * A Pro that expired while the phone had no signal keeps working for this
 * long after the last known expiration date, so a subscriber is never cut
 * off on the river because the renewal could not be checked.
 */
export const OFFLINE_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

/** Product ids, for the store consoles and RevenueCat. Prices come from the store, never from here. */
export const PRODUCT_IDS = {
  monthly: 'peguei_pro_mensal',
  annual: 'peguei_pro_anual',
} as const;

export function revenueCatApiKey(): string {
  return Platform.OS === 'ios' ? REVENUECAT_API_KEYS.ios : REVENUECAT_API_KEYS.android;
}

export function isBillingConfigured(): boolean {
  return revenueCatApiKey().trim().length > 0;
}

export const TERMS_URL = 'https://felipenunes04.github.io/pegueiApp/termos.html';
export const PRIVACY_URL = 'https://felipenunes04.github.io/pegueiApp/privacidade.html';
