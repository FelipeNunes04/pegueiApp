import AsyncStorage from '@react-native-async-storage/async-storage';
import Purchases from 'react-native-purchases';
import { setUserProperties, track } from '../../../analytics';
import {
  applyCustomerInfo,
  initBilling,
  loadPaywallPackages,
  purchasePackage,
  resetBillingForTests,
  restorePurchases,
  snapshotFromCustomerInfo,
} from '../billing';
import { useEntitlementsStore } from '../entitlementsStore';
import {
  markProOfferShown,
  noteAppLaunch,
  resetLaunchForTests,
  shouldOfferProAfterSaves,
} from '../paywallTrigger';
import { recordVideoSaved } from '../../review/reviewPrompt';

const mockRemoteConfig = jest.requireMock('@react-native-firebase/remote-config') as {
  __setValues: (values: Record<string, unknown>) => void;
};

let mockBillingConfigured = true;
jest.mock('../config', () => ({
  ...jest.requireActual('../config'),
  isBillingConfigured: () => mockBillingConfigured,
  revenueCatApiKey: () => 'test_key',
}));

const FAR_FUTURE = Date.UTC(2100, 0, 1);
const purchases = Purchases as jest.Mocked<typeof Purchases>;
const mockedTrack = track as jest.Mock;

const proInfo = {
  entitlements: {
    active: {
      pro: {
        isActive: true,
        productIdentifier: 'peguei_pro_anual',
        expirationDateMillis: FAR_FUTURE,
        willRenew: true,
      },
    },
  },
  managementURL: 'https://apps.apple.com/account/subscriptions',
  requestDate: new Date().toISOString(),
} as never;
const freeInfo = { entitlements: { active: {} }, managementURL: null, requestDate: new Date().toISOString() } as never;

const annualPkg = {
  identifier: '$rc_annual',
  packageType: 'ANNUAL',
  product: { identifier: 'peguei_pro_anual', priceString: 'R$ 59,90' },
} as never;

describe('billing', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    resetBillingForTests();
    mockBillingConfigured = true;
    useEntitlementsStore.setState({ snapshot: null, captureGrandfathered: null });
    purchases.getCustomerInfo.mockResolvedValue(freeInfo);
    await AsyncStorage.clear();
  });

  it('maps CustomerInfo to a snapshot', () => {
    expect(snapshotFromCustomerInfo(proInfo, 5)).toEqual({
      active: true,
      productId: 'peguei_pro_anual',
      expiresAt: FAR_FUTURE,
      willRenew: true,
      managementUrl: 'https://apps.apple.com/account/subscriptions',
      syncedAt: 5,
    });
    expect(snapshotFromCustomerInfo(freeInfo, 5).active).toBe(false);
  });

  it('names the Play base plan, which comes apart from the subscription id', () => {
    const play = {
      entitlements: {
        active: {
          pro: { isActive: true, productIdentifier: 'peguei_pro', productPlanIdentifier: 'mensal', expirationDateMillis: FAR_FUTURE, willRenew: true },
        },
      },
      managementURL: null,
    } as never;
    expect(snapshotFromCustomerInfo(play).productId).toBe('peguei_pro:mensal');
  });

  it('keeps the offline grace when RevenueCat answers from an old cache', () => {
    const now = Date.UTC(2027, 0, 10);
    const expiredYesterday = now - 24 * 60 * 60 * 1000;
    const wasPro = { ...snapshotFromCustomerInfo(proInfo, 0), expiresAt: expiredYesterday };
    useEntitlementsStore.setState({ snapshot: wasPro });

    const cached = { entitlements: { active: {} }, managementURL: null, requestDate: new Date(expiredYesterday - 1000).toISOString() } as never;
    applyCustomerInfo(cached, now);
    expect(useEntitlementsStore.getState().snapshot).toEqual(wasPro);

    const fresh = { entitlements: { active: {} }, managementURL: null, requestDate: new Date(now).toISOString() } as never;
    applyCustomerInfo(fresh, now);
    expect(useEntitlementsStore.getState().snapshot?.active).toBe(false);
  });

  it('does nothing while the RevenueCat keys are empty', async () => {
    mockBillingConfigured = false;
    await initBilling();
    expect(purchases.configure).not.toHaveBeenCalled();
    expect(await loadPaywallPackages()).toBeNull();
  });

  it('configures once, listens for changes and stores the current plan', async () => {
    purchases.getCustomerInfo.mockResolvedValue(proInfo);
    await initBilling();
    await initBilling();
    expect(purchases.configure).toHaveBeenCalledTimes(1);
    expect(purchases.addCustomerInfoUpdateListener).toHaveBeenCalledTimes(1);
    expect(useEntitlementsStore.getState().snapshot?.active).toBe(true);
    expect(setUserProperties).toHaveBeenCalledWith({ plano: 'pro_anual' });
  });

  it('keeps the persisted snapshot when the store cannot be reached', async () => {
    const stored = snapshotFromCustomerInfo(proInfo, 1);
    useEntitlementsStore.setState({ snapshot: stored });
    purchases.getCustomerInfo.mockRejectedValue(new Error('offline'));
    await initBilling();
    expect(useEntitlementsStore.getState().snapshot).toEqual(stored);
  });

  it('returns the monthly and annual packages of the current offering', async () => {
    await initBilling();
    purchases.getOfferings.mockResolvedValue({ current: { monthly: null, annual: annualPkg } } as never);
    purchases.checkTrialOrIntroductoryPriceEligibility.mockResolvedValueOnce({
      peguei_pro_anual: { status: 2, description: '' },
    } as never);
    expect(await loadPaywallPackages()).toEqual({ monthly: null, annual: annualPkg, trialEligible: ['peguei_pro_anual'] });
    // Already used the trial (or unknown): no trial is promised.
    purchases.checkTrialOrIntroductoryPriceEligibility.mockResolvedValueOnce({
      peguei_pro_anual: { status: 1, description: '' },
    } as never);
    expect((await loadPaywallPackages())?.trialEligible).toEqual([]);
    purchases.getOfferings.mockResolvedValue({ current: null } as never);
    expect(await loadPaywallPackages()).toBeNull();
  });

  it('tracks a successful purchase and unlocks Pro right away', async () => {
    await initBilling();
    purchases.purchasePackage.mockResolvedValue({ customerInfo: proInfo } as never);
    expect(await purchasePackage(annualPkg)).toBe('success');
    expect(mockedTrack).toHaveBeenCalledWith('purchase_started', { plano: 'pro_anual' });
    expect(mockedTrack).toHaveBeenCalledWith('purchase_success', { plano: 'pro_anual' });
    expect(useEntitlementsStore.getState().snapshot?.active).toBe(true);
  });

  it('says the purchase is unconfirmed, not failed, when the store finished without Pro', async () => {
    await initBilling();
    purchases.purchasePackage.mockResolvedValue({ customerInfo: freeInfo } as never);
    expect(await purchasePackage(annualPkg)).toBe('unconfirmed');
    expect(mockedTrack).toHaveBeenCalledWith('purchase_failed', { plano: 'pro_anual', motivo: 'sem_entitlement' });
  });

  it('tells a cancel, a pending payment and an error apart', async () => {
    await initBilling();
    purchases.purchasePackage.mockRejectedValueOnce({ code: '1' });
    expect(await purchasePackage(annualPkg)).toBe('cancelled');
    purchases.purchasePackage.mockRejectedValueOnce({ code: '20' });
    expect(await purchasePackage(annualPkg)).toBe('pending');
    purchases.purchasePackage.mockRejectedValueOnce({ code: '2' });
    expect(await purchasePackage(annualPkg)).toBe('error');
    expect(mockedTrack).toHaveBeenCalledWith('purchase_failed', { plano: 'pro_anual', motivo: 'cancelado' });
    expect(mockedTrack).toHaveBeenCalledWith('purchase_failed', { plano: 'pro_anual', motivo: 'pendente' });
    expect(mockedTrack).toHaveBeenCalledWith('purchase_failed', { plano: 'pro_anual', motivo: '2' });
  });

  it('restores, and says when there was nothing to restore', async () => {
    await initBilling();
    purchases.restorePurchases.mockResolvedValueOnce(proInfo);
    expect(await restorePurchases()).toBe('restored');
    purchases.restorePurchases.mockResolvedValueOnce(freeInfo);
    expect(await restorePurchases()).toBe('none');
    purchases.restorePurchases.mockRejectedValueOnce(new Error('offline'));
    expect(await restorePurchases()).toBe('error');
    expect(mockedTrack).toHaveBeenCalledWith('restore', { resultado: 'restaurado' });
    expect(mockedTrack).toHaveBeenCalledWith('restore', { resultado: 'nada' });
    expect(mockedTrack).toHaveBeenCalledWith('restore', { resultado: 'erro' });
  });
});

describe('Pro offer after saves', () => {
  beforeEach(async () => {
    resetLaunchForTests();
    await AsyncStorage.clear();
    mockBillingConfigured = true;
    useEntitlementsStore.setState({ snapshot: null });
    mockRemoteConfig.__setValues({ paywall_enabled: true });
  });
  afterEach(() => mockRemoteConfig.__setValues({}));

  it('offers from the 2nd saved video, and only until it is really shown', async () => {
    await recordVideoSaved();
    expect(await shouldOfferProAfterSaves()).toBe(false);
    await recordVideoSaved();
    expect(await shouldOfferProAfterSaves()).toBe(true);
    // The user left the gallery before it opened: the offer is not used up.
    expect(await shouldOfferProAfterSaves()).toBe(true);
    await markProOfferShown();
    expect(await shouldOfferProAfterSaves()).toBe(false);
  });

  it('never offers on the first launch, and does on the next one', async () => {
    await recordVideoSaved();
    await recordVideoSaved();
    expect(await noteAppLaunch()).toBe(true);
    expect(await shouldOfferProAfterSaves()).toBe(false);
    resetLaunchForTests();
    expect(await noteAppLaunch()).toBe(false);
    expect(await shouldOfferProAfterSaves()).toBe(true);
  });

  it('never offers while the paywall is off, to a Pro user, or with the threshold at 0', async () => {
    await recordVideoSaved();
    await recordVideoSaved();
    mockRemoteConfig.__setValues({ paywall_enabled: false });
    expect(await shouldOfferProAfterSaves()).toBe(false);

    mockRemoteConfig.__setValues({ paywall_enabled: true, paywall_after_saves: 0 });
    expect(await shouldOfferProAfterSaves()).toBe(false);

    mockRemoteConfig.__setValues({ paywall_enabled: true });
    useEntitlementsStore.setState({ snapshot: snapshotFromCustomerInfo(proInfo, Date.now()) });
    expect(await shouldOfferProAfterSaves()).toBe(false);
  });
});
