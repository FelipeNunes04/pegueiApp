import Purchases, {
  LOG_LEVEL,
  PURCHASES_ERROR_CODE,
  type CustomerInfo,
  type PurchasesPackage,
} from 'react-native-purchases';
import { Linking, Platform } from 'react-native';
import { recordError, setUserProperties, track } from '../../analytics';
import { isBillingConfigured, PRO_ENTITLEMENT_ID, revenueCatApiKey } from './config';
import {
  currentPlan,
  isProSnapshot,
  planFromProductId,
  useEntitlementsStore,
  type EntitlementSnapshot,
  type Plano,
} from './entitlementsStore';

/**
 * The only file that talks to RevenueCat. It keeps entitlementsStore in
 * step with the store account and wraps purchase and restore with their
 * analytics. Nothing here throws to the caller: a billing failure must
 * never get in the way of recording.
 */

let configured = false;

/**
 * A CustomerInfo older than this did not come from the server just now: it is
 * RevenueCat's offline cache. See applyCustomerInfo.
 */
const STALE_INFO_MS = 5 * 60 * 1000;

export function snapshotFromCustomerInfo(info: CustomerInfo, now: number = Date.now()): EntitlementSnapshot {
  const entitlement = info.entitlements.active[PRO_ENTITLEMENT_ID];
  // Play reports the subscription id and the base plan apart; joined as
  // "<subscription>:<base plan>" so the plan name (mensal/anual) is known.
  const productId = entitlement
    ? entitlement.productPlanIdentifier
      ? `${entitlement.productIdentifier}:${entitlement.productPlanIdentifier}`
      : entitlement.productIdentifier
    : null;
  return {
    active: entitlement?.isActive === true,
    productId,
    expiresAt: entitlement?.expirationDateMillis ?? null,
    willRenew: entitlement?.willRenew ?? false,
    managementUrl: info.managementURL,
    syncedAt: now,
  };
}

function isStale(info: CustomerInfo, now: number): boolean {
  const requested = Date.parse(info.requestDate);
  return Number.isFinite(requested) && now - requested > STALE_INFO_MS;
}

export function applyCustomerInfo(info: CustomerInfo, now: number = Date.now()): void {
  const snapshot = snapshotFromCustomerInfo(info, now);
  const previous = useEntitlementsStore.getState().snapshot;
  // Offline, RevenueCat answers from its cache and already counts the
  // subscription as expired at the renewal date. Our own 3-day grace
  // (isProSnapshot) must still apply then, so an old answer never takes
  // the Pro away from someone who was Pro. A fresh server answer always wins.
  if (!snapshot.active && isStale(info, now) && isProSnapshot(previous, now)) return;
  useEntitlementsStore.getState().setSnapshot(snapshot);
  setUserProperties({ plano: currentPlan(snapshot) });
}

/** Call once at launch, in the background. No-op while the RevenueCat keys are empty. */
export async function initBilling(): Promise<void> {
  if (configured || !isBillingConfigured()) return;
  try {
    if (__DEV__) Purchases.setLogLevel(LOG_LEVEL.WARN).catch(() => undefined);
    Purchases.configure({ apiKey: revenueCatApiKey() });
    configured = true;
    Purchases.addCustomerInfoUpdateListener(applyCustomerInfo);
    applyCustomerInfo(await Purchases.getCustomerInfo());
  } catch (error) {
    // Offline launch or store unavailable: the persisted snapshot stands.
    recordError(error, 'billing_init');
  }
}

export interface PaywallPackages {
  monthly: PurchasesPackage | null;
  annual: PurchasesPackage | null;
  /**
   * Product ids whose free trial this user may still take. On iOS the store
   * lists the trial even to someone who already used it, so it is checked;
   * on Android Play only offers the free phase to eligible users.
   */
  trialEligible: string[];
}

async function trialEligibleIds(packages: PurchasesPackage[]): Promise<string[]> {
  const ids = packages.map(pkg => pkg.product.identifier);
  if (Platform.OS !== 'ios') return ids;
  try {
    const result = await Purchases.checkTrialOrIntroductoryPriceEligibility(ids);
    return ids.filter(
      id => result[id]?.status === Purchases.INTRO_ELIGIBILITY_STATUS.INTRO_ELIGIBILITY_STATUS_ELIGIBLE,
    );
  } catch {
    // Unknown: show the regular price rather than promise a trial.
    return [];
  }
}

/** The current offering's monthly and annual packages, with store prices. Null when unavailable. */
export async function loadPaywallPackages(): Promise<PaywallPackages | null> {
  if (!configured) return null;
  try {
    const offering = (await Purchases.getOfferings()).current;
    if (!offering || (!offering.monthly && !offering.annual)) return null;
    const found = [offering.monthly, offering.annual].filter((pkg): pkg is PurchasesPackage => pkg !== null);
    return {
      monthly: offering.monthly,
      annual: offering.annual,
      trialEligible: await trialEligibleIds(found),
    };
  } catch (error) {
    recordError(error, 'billing_offerings');
    return null;
  }
}

export function planOfPackage(pkg: PurchasesPackage): Plano {
  if (pkg.packageType === 'ANNUAL') return 'pro_anual';
  if (pkg.packageType === 'MONTHLY') return 'pro_mensal';
  return planFromProductId(pkg.product.identifier);
}

/**
 * 'unconfirmed': the store finished the purchase but the `pro` entitlement
 * is not there yet. The user was probably charged, so this is not 'error'.
 */
export type PurchaseOutcome = 'success' | 'cancelled' | 'pending' | 'unconfirmed' | 'error';

function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'desconhecido';
}

export async function purchasePackage(pkg: PurchasesPackage): Promise<PurchaseOutcome> {
  const plano = planOfPackage(pkg);
  track('purchase_started', { plano });
  try {
    const { customerInfo } = await Purchases.purchasePackage(pkg);
    applyCustomerInfo(customerInfo);
    if (!customerInfo.entitlements.active[PRO_ENTITLEMENT_ID]) {
      track('purchase_failed', { plano, motivo: 'sem_entitlement' });
      return 'unconfirmed';
    }
    track('purchase_success', { plano });
    return 'success';
  } catch (error) {
    const code = errorCode(error);
    if (code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) {
      track('purchase_failed', { plano, motivo: 'cancelado' });
      return 'cancelled';
    }
    if (code === PURCHASES_ERROR_CODE.PAYMENT_PENDING_ERROR) {
      track('purchase_failed', { plano, motivo: 'pendente' });
      return 'pending';
    }
    track('purchase_failed', { plano, motivo: code });
    recordError(error, 'billing_purchase');
    return 'error';
  }
}

export type RestoreOutcome = 'restored' | 'none' | 'error';

export async function restorePurchases(): Promise<RestoreOutcome> {
  if (!configured) {
    track('restore', { resultado: 'erro' });
    return 'error';
  }
  try {
    const info = await Purchases.restorePurchases();
    applyCustomerInfo(info);
    const restored = Boolean(info.entitlements.active[PRO_ENTITLEMENT_ID]);
    track('restore', { resultado: restored ? 'restaurado' : 'nada' });
    return restored ? 'restored' : 'none';
  } catch (error) {
    track('restore', { resultado: 'erro' });
    recordError(error, 'billing_restore');
    return 'error';
  }
}

/** Opens the store's own subscription page (cancel, change plan). */
export async function openManageSubscription(): Promise<void> {
  const url = useEntitlementsStore.getState().snapshot?.managementUrl;
  try {
    if (configured) {
      await Purchases.showManageSubscriptions();
      return;
    }
  } catch {
    // Falls through to the URL.
  }
  if (url) Linking.openURL(url).catch(() => undefined);
}

/** Tests only. */
export function resetBillingForTests(): void {
  configured = false;
}
