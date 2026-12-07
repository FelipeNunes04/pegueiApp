import AsyncStorage from '@react-native-async-storage/async-storage';
import Purchases from 'react-native-purchases';
import { setUserProperties, track } from '../../../analytics';
import {
  initBilling,
  loadPaywallPackages,
  purchasePackage,
  resetBillingForTests,
  restorePurchases,
  snapshotFromCustomerInfo,
} from '../billing';
import { useEntitlementsStore } from '../entitlementsStore';
import { shouldOfferProAfterSaves } from '../paywallTrigger';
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
} as never;
const freeInfo = { entitlements: { active: {} }, managementURL: null } as never;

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
    expect(await loadPaywallPackages()).toEqual({ monthly: null, annual: annualPkg });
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
    await AsyncStorage.clear();
    mockBillingConfigured = true;
    useEntitlementsStore.setState({ snapshot: null });
    mockRemoteConfig.__setValues({ paywall_enabled: true });
  });
  afterEach(() => mockRemoteConfig.__setValues({}));

  it('offers once, from the 2nd saved video', async () => {
    await recordVideoSaved();
    expect(await shouldOfferProAfterSaves()).toBe(false);
    await recordVideoSaved();
    expect(await shouldOfferProAfterSaves()).toBe(true);
    expect(await shouldOfferProAfterSaves()).toBe(false);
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
