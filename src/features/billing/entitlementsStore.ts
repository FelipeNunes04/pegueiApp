import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Plano } from '../../analytics';
import { getFlag } from '../../config/remoteConfig';
import { isBillingConfigured, OFFLINE_GRACE_MS, PRODUCT_IDS } from './config';

/**
 * The single answer to "is this user Pro?". Screens read this store (or the
 * hooks below), never the store SDK: billing.ts is the only file that talks
 * to RevenueCat and writes here.
 *
 * Persisted so the answer is known at launch with no network (fishing spots
 * often have none). RevenueCat also caches its CustomerInfo, this copy just
 * makes the first render right before the SDK answers.
 */

export type { Plano };

export interface EntitlementSnapshot {
  /** Whether the `pro` entitlement was active the last time the store answered. */
  active: boolean;
  productId: string | null;
  /** Ms since epoch; null for a non-expiring purchase. */
  expiresAt: number | null;
  willRenew: boolean;
  /** Store page where the user cancels or changes the plan. */
  managementUrl: string | null;
  syncedAt: number;
}

interface EntitlementsState {
  snapshot: EntitlementSnapshot | null;
  /**
   * Users who already recorded in 4K or 60 fps before the Pro existed keep
   * that access for free (decided once, on the first launch of 1.5.0; see
   * captureGrandfather.ts). null until decided.
   */
  captureGrandfathered: boolean | null;
  setSnapshot: (snapshot: EntitlementSnapshot) => void;
  setCaptureGrandfathered: (value: boolean) => void;
}

export const useEntitlementsStore = create<EntitlementsState>()(
  persist(
    set => ({
      snapshot: null,
      captureGrandfathered: null,
      setSnapshot: snapshot => set({ snapshot }),
      setCaptureGrandfathered: value => set({ captureGrandfathered: value }),
    }),
    {
      name: 'peguei:entitlements',
      storage: createJSONStorage(() => AsyncStorage),
      // RevenueCat can answer before the disk read finishes. The default
      // merge would then put the older persisted snapshot over the fresh
      // one, so the newest sync wins, and a grandfather decision already
      // made in memory is kept.
      merge: (persisted, current) => {
        const stored = (persisted ?? {}) as Partial<EntitlementsState>;
        const mine = current.snapshot;
        const theirs = stored.snapshot ?? null;
        return {
          ...current,
          snapshot: !mine ? theirs : !theirs ? mine : theirs.syncedAt > mine.syncedAt ? theirs : mine,
          captureGrandfathered: current.captureGrandfathered ?? stored.captureGrandfathered ?? null,
        };
      },
    },
  ),
);

/** Pro now, counting the offline grace after the last known expiration. */
export function isProSnapshot(snapshot: EntitlementSnapshot | null, now: number = Date.now()): boolean {
  if (!snapshot || !snapshot.active) return false;
  return snapshot.expiresAt === null || now < snapshot.expiresAt + OFFLINE_GRACE_MS;
}

/** The analytics/UI name of the plan behind a store product id. */
export function planFromProductId(productId: string | null): Plano {
  if (!productId) return 'gratis';
  // Play product ids come as "<subscription>:<base plan>".
  const id = productId.toLowerCase();
  if (id.includes(PRODUCT_IDS.annual) || id.includes('anual') || id.includes('annual')) return 'pro_anual';
  if (id.includes(PRODUCT_IDS.monthly) || id.includes('mensal') || id.includes('monthly')) return 'pro_mensal';
  return 'pro';
}

export function currentPlan(snapshot: EntitlementSnapshot | null, now: number = Date.now()): Plano {
  return isProSnapshot(snapshot, now) ? planFromProductId(snapshot?.productId ?? null) : 'gratis';
}

export function useIsPro(): boolean {
  return useEntitlementsStore(s => isProSnapshot(s.snapshot));
}

/**
 * The Pro gate is on only when billing is set up and both remote flags are
 * on. With the gate off nobody is limited, so a bad rollout is undone from
 * the Firebase console without an app update.
 */
export function isPaywallEnabled(): boolean {
  return isBillingConfigured() && getFlag('paywall_enabled');
}

export function isCaptureGateEnabled(): boolean {
  return isPaywallEnabled() && getFlag('pro_gate_capture_enabled');
}

/** Pure form of useProCapture, for tests and non-React callers. */
export function hasProCaptureAccess(
  isPro: boolean,
  grandfathered: boolean | null,
  gateEnabled: boolean,
): boolean {
  return !gateEnabled || isPro || grandfathered === true;
}

/** Whether the camera may record in 4K / 60 fps for this user. */
export function useProCapture(): boolean {
  const isPro = useIsPro();
  const grandfathered = useEntitlementsStore(s => s.captureGrandfathered);
  return hasProCaptureAccess(isPro, grandfathered, isCaptureGateEnabled());
}

/** useProCapture outside React (analytics context, store callbacks). */
export function hasProCaptureNow(): boolean {
  const { snapshot, captureGrandfathered } = useEntitlementsStore.getState();
  return hasProCaptureAccess(isProSnapshot(snapshot), captureGrandfathered, isCaptureGateEnabled());
}
