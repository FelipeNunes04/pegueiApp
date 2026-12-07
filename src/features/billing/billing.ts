import Purchases, {
  LOG_LEVEL,
  PURCHASES_ERROR_CODE,
  type CustomerInfo,
  type PurchasesPackage,
} from 'react-native-purchases';
import { Linking } from 'react-native';
import { recordError, setUserProperties, track } from '../../analytics';
import { isBillingConfigured, PRO_ENTITLEMENT_ID, revenueCatApiKey } from './config';
import {
  currentPlan,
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

export function snapshotFromCustomerInfo(info: CustomerInfo, now: number = Date.now()): EntitlementSnapshot {
  const entitlement = info.entitlements.active[PRO_ENTITLEMENT_ID];
  return {
    active: entitlement?.isActive === true,
    productId: entitlement?.productIdentifier ?? null,
    expiresAt: entitlement?.expirationDateMillis ?? null,
    willRenew: entitlement?.willRenew ?? false,
    managementUrl: info.managementURL,
    syncedAt: now,
  };
}

function applyCustomerInfo(info: CustomerInfo): void {
  const snapshot = snapshotFromCustomerInfo(info);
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
}

/** The current offering's monthly and annual packages, with store prices. Null when unavailable. */
export async function loadPaywallPackages(): Promise<PaywallPackages | null> {
  if (!configured) return null;
  try {
    const offering = (await Purchases.getOfferings()).current;
    if (!offering || (!offering.monthly && !offering.annual)) return null;
    return { monthly: offering.monthly, annual: offering.annual };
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

export type PurchaseOutcome = 'success' | 'cancelled' | 'pending' | 'error';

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
      return 'error';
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
