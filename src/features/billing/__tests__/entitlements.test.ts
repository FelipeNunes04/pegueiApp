import AsyncStorage from '@react-native-async-storage/async-storage';
import { OFFLINE_GRACE_MS } from '../config';
import {
  currentPlan,
  hasProCaptureAccess,
  hasProCaptureNow,
  isProSnapshot,
  planFromProductId,
  useEntitlementsStore,
  type EntitlementSnapshot,
} from '../entitlementsStore';
import { effectiveFps, effectiveQuality } from '../planLimits';
import { evaluateCaptureGrandfather, usesProCapture } from '../captureGrandfather';

const mockRemoteConfig = jest.requireMock('@react-native-firebase/remote-config') as {
  __setValues: (values: Record<string, unknown>) => void;
};

let mockBillingConfigured = true;
jest.mock('../config', () => ({
  ...jest.requireActual('../config'),
  isBillingConfigured: () => mockBillingConfigured,
}));

function snapshot(partial: Partial<EntitlementSnapshot> = {}): EntitlementSnapshot {
  return {
    active: true,
    productId: 'peguei_pro_mensal',
    expiresAt: 1_000_000,
    willRenew: true,
    managementUrl: null,
    syncedAt: 0,
    ...partial,
  };
}

describe('plan limits', () => {
  it('caps 4K and 60 fps to 1080p / 30 without Pro access and keeps them with it', () => {
    expect(effectiveQuality('4k', false)).toBe('1080p');
    expect(effectiveQuality('720p', false)).toBe('720p');
    expect(effectiveQuality('4k', true)).toBe('4k');
    expect(effectiveFps(60, false)).toBe(30);
    expect(effectiveFps(24, false)).toBe(24);
    expect(effectiveFps(60, true)).toBe(60);
  });
});

describe('entitlements', () => {
  it('is Pro while active, and for the offline grace after the last known expiration', () => {
    expect(isProSnapshot(null, 0)).toBe(false);
    expect(isProSnapshot(snapshot({ active: false }), 0)).toBe(false);
    expect(isProSnapshot(snapshot(), 1_000_000 + OFFLINE_GRACE_MS - 1)).toBe(true);
    expect(isProSnapshot(snapshot(), 1_000_000 + OFFLINE_GRACE_MS)).toBe(false);
    expect(isProSnapshot(snapshot({ expiresAt: null }), Number.MAX_SAFE_INTEGER)).toBe(true);
  });

  it('keeps the newest snapshot when the disk read lands after RevenueCat answered', async () => {
    const fresh = snapshot({ syncedAt: 2 });
    useEntitlementsStore.setState({ snapshot: fresh, captureGrandfathered: null });
    await new Promise(resolve => setImmediate(resolve));
    const older = snapshot({ active: false, syncedAt: 1 });
    await AsyncStorage.setItem(
      'peguei:entitlements',
      JSON.stringify({ state: { snapshot: older, captureGrandfathered: true }, version: 0 }),
    );
    await useEntitlementsStore.persist.rehydrate();
    expect(useEntitlementsStore.getState().snapshot).toEqual(fresh);
    expect(useEntitlementsStore.getState().captureGrandfathered).toBe(true);
  });

  it('names the plan from App Store and Play product ids', () => {
    expect(planFromProductId(null)).toBe('gratis');
    expect(planFromProductId('peguei_pro_anual')).toBe('pro_anual');
    expect(planFromProductId('peguei_pro:anual')).toBe('pro_anual');
    expect(planFromProductId('peguei_pro_mensal')).toBe('pro_mensal');
    expect(planFromProductId('something_else')).toBe('pro');
    expect(currentPlan(snapshot({ active: false }), 0)).toBe('gratis');
  });

  it('only limits capture when the gate is on and the user is neither Pro nor grandfathered', () => {
    expect(hasProCaptureAccess(false, false, false)).toBe(true);
    expect(hasProCaptureAccess(false, null, true)).toBe(false);
    expect(hasProCaptureAccess(false, false, true)).toBe(false);
    expect(hasProCaptureAccess(true, false, true)).toBe(true);
    expect(hasProCaptureAccess(false, true, true)).toBe(true);
  });

  describe('remote gate', () => {
    beforeEach(() => {
      useEntitlementsStore.setState({ snapshot: null, captureGrandfathered: false });
      mockBillingConfigured = true;
    });
    afterEach(() => mockRemoteConfig.__setValues({}));

    it('is off by default, so nothing is limited before the rollout', () => {
      expect(hasProCaptureNow()).toBe(true);
    });

    it('needs paywall_enabled, pro_gate_capture_enabled and the RevenueCat keys', () => {
      mockRemoteConfig.__setValues({ paywall_enabled: true, pro_gate_capture_enabled: true });
      expect(hasProCaptureNow()).toBe(false);

      mockRemoteConfig.__setValues({ paywall_enabled: false, pro_gate_capture_enabled: true });
      expect(hasProCaptureNow()).toBe(true);

      mockRemoteConfig.__setValues({ paywall_enabled: true, pro_gate_capture_enabled: true });
      mockBillingConfigured = false;
      expect(hasProCaptureNow()).toBe(true);
    });
  });
});

describe('capture grandfathering', () => {
  const settingsJson = (videoQuality: string, fps: number) =>
    JSON.stringify({ state: { videoQuality, fps, bufferSeconds: 30 }, version: 0 });

  beforeEach(async () => {
    await AsyncStorage.clear();
    useEntitlementsStore.setState({ snapshot: null, captureGrandfathered: null });
  });

  it('reads 4K or 60 fps from the settings an older version saved', () => {
    expect(usesProCapture(null)).toBe(false);
    expect(usesProCapture('not json')).toBe(false);
    expect(usesProCapture(settingsJson('1080p', 30))).toBe(false);
    expect(usesProCapture(settingsJson('4k', 30))).toBe(true);
    expect(usesProCapture(settingsJson('720p', 60))).toBe(true);
  });

  it('keeps 4K free for an existing user who already used it', async () => {
    await AsyncStorage.setItem('peguei:onboardingCompleted', 'true');
    await AsyncStorage.setItem('peguei-settings', settingsJson('4k', 30));
    expect(await evaluateCaptureGrandfather()).toBe(true);
    expect(useEntitlementsStore.getState().captureGrandfathered).toBe(true);
  });

  it('does not grandfather a fresh install or a 1080p/30 user', async () => {
    await AsyncStorage.setItem('peguei-settings', settingsJson('4k', 60));
    expect(await evaluateCaptureGrandfather()).toBe(false);

    useEntitlementsStore.setState({ captureGrandfathered: null });
    await AsyncStorage.setItem('peguei:onboardingCompleted', 'true');
    await AsyncStorage.setItem('peguei-settings', settingsJson('1080p', 30));
    expect(await evaluateCaptureGrandfather()).toBe(false);
  });

  it('decides only once', async () => {
    useEntitlementsStore.setState({ captureGrandfathered: false });
    await AsyncStorage.setItem('peguei:onboardingCompleted', 'true');
    await AsyncStorage.setItem('peguei-settings', settingsJson('4k', 60));
    expect(await evaluateCaptureGrandfather()).toBe(false);
  });
});
