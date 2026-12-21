jest.mock('react-native-permissions', () => require('react-native-permissions/mock'));

jest.mock('react-native-share', () => ({
  open: jest.fn().mockResolvedValue({}),
  shareSingle: jest.fn().mockResolvedValue({}),
}));

jest.mock('@react-native-clipboard/clipboard', () => ({
  setString: jest.fn(),
  getString: jest.fn().mockResolvedValue(''),
}));

// RevenueCat: tests drive it through these mocks (see billing tests).
jest.mock('react-native-purchases', () => ({
  __esModule: true,
  LOG_LEVEL: { WARN: 'WARN' },
  PURCHASES_ERROR_CODE: { PURCHASE_CANCELLED_ERROR: '1', PAYMENT_PENDING_ERROR: '20' },
  default: {
    configure: jest.fn(),
    setLogLevel: jest.fn().mockResolvedValue(undefined),
    addCustomerInfoUpdateListener: jest.fn(),
    getCustomerInfo: jest.fn().mockResolvedValue({ entitlements: { active: {} }, managementURL: null }),
    getOfferings: jest.fn().mockResolvedValue({ current: null }),
    purchasePackage: jest.fn(),
    restorePurchases: jest.fn().mockResolvedValue({ entitlements: { active: {} }, managementURL: null }),
    showManageSubscriptions: jest.fn().mockResolvedValue(undefined),
    checkTrialOrIntroductoryPriceEligibility: jest.fn().mockResolvedValue({}),
    INTRO_ELIGIBILITY_STATUS: {
      INTRO_ELIGIBILITY_STATUS_UNKNOWN: 0,
      INTRO_ELIGIBILITY_STATUS_INELIGIBLE: 1,
      INTRO_ELIGIBILITY_STATUS_ELIGIBLE: 2,
      INTRO_ELIGIBILITY_STATUS_NO_INTRO_OFFER_EXISTS: 3,
    },
  },
}));

jest.mock('@react-native-firebase/analytics', () => ({
  __esModule: true,
  getAnalytics: jest.fn(() => ({})),
  logEvent: jest.fn().mockResolvedValue(undefined),
  logScreenView: jest.fn().mockResolvedValue(undefined),
  setAnalyticsCollectionEnabled: jest.fn().mockResolvedValue(undefined),
  setUserId: jest.fn().mockResolvedValue(undefined),
  setUserProperties: jest.fn().mockResolvedValue(undefined),
}));

// Screens are tested against track()/screen() calls, not a provider. The
// analytics layer itself is tested with the real module (jest.unmock).
jest.mock('./src/analytics/track', () => {
  const actual = jest.requireActual('./src/analytics/track');
  return {
    ...actual,
    track: jest.fn(),
    screen: jest.fn(),
    identify: jest.fn(),
    setUserProperties: jest.fn(),
    initAnalytics: jest.fn().mockResolvedValue(undefined),
  };
});

// Fishing sessions run timers (5-min samples, 10-min grace) that would keep
// screen tests alive; screens are tested against these calls. The module is
// tested for real in src/analytics/__tests__/fishingSession.test.ts.
jest.mock('./src/analytics/fishingSession', () => {
  const actual = jest.requireActual('./src/analytics/fishingSession');
  return {
    ...actual,
    initFishingSessions: jest.fn().mockResolvedValue(undefined),
    noteBufferStarted: jest.fn(),
    noteBufferStopped: jest.fn(),
    noteCaptureSaved: jest.fn(),
  };
});

jest.mock('@react-native-firebase/app', () => ({}));

jest.mock('@react-native-firebase/crashlytics', () => ({
  __esModule: true,
  getCrashlytics: jest.fn(() => ({})),
  log: jest.fn(),
  recordError: jest.fn(),
  setAttributes: jest.fn().mockResolvedValue(null),
  setCrashlyticsCollectionEnabled: jest.fn().mockResolvedValue(null),
}));

jest.mock('@react-native-firebase/perf', () => {
  const perf = { dataCollectionEnabled: false, instrumentationEnabled: false };
  return {
    __esModule: true,
    getPerformance: jest.fn(() => perf),
    trace: jest.fn(() => ({
      start: jest.fn().mockResolvedValue(null),
      stop: jest.fn().mockResolvedValue(null),
      putAttribute: jest.fn(),
      putMetric: jest.fn(),
    })),
  };
});

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest'),
);

jest.mock('react-native-create-thumbnail', () => ({
  createThumbnail: jest.fn().mockResolvedValue({ path: '/mock/thumb.jpg', size: 0, mime: 'image/jpeg', width: 100, height: 100 }),
}));

jest.mock('react-native-video', () => {
  const React = require('react');
  const { forwardRef } = React;
  const MockVideo = forwardRef((props, ref) => {
    React.useImperativeHandle(ref, () => ({
      seek: jest.fn(),
      resume: jest.fn(),
      pause: jest.fn(),
      presentFullscreenPlayer: jest.fn(),
      dismissFullscreenPlayer: jest.fn(),
      restoreUserInterfaceForPictureInPictureStopCompleted: jest.fn(),
      save: jest.fn(),
      setVolume: jest.fn(),
      getCurrentPosition: jest.fn().mockResolvedValue(0),
      setFullScreen: jest.fn(),
      setSource: jest.fn(),
      enterPictureInPicture: jest.fn(),
      exitPictureInPicture: jest.fn(),
    }));
    return React.createElement('Video', props);
  });
  return { __esModule: true, default: MockVideo };
});

jest.mock('react-native-fs', () => ({
  DocumentDirectoryPath: '/mock/documents',
  CachesDirectoryPath: '/mock/caches',
  readDir: jest.fn().mockResolvedValue([]),
  unlink: jest.fn().mockResolvedValue(undefined),
  exists: jest.fn().mockResolvedValue(true),
  mkdir: jest.fn().mockResolvedValue(undefined),
  moveFile: jest.fn().mockResolvedValue(undefined),
  stat: jest.fn().mockResolvedValue({ size: 0 }),
  downloadFile: jest.fn(() => ({ jobId: 1, promise: Promise.resolve({ statusCode: 200, bytesWritten: 10 }) })),
}));

jest.mock('react-native-in-app-review', () => ({
  __esModule: true,
  default: {
    isAvailable: jest.fn(() => true),
    RequestInAppReview: jest.fn().mockResolvedValue(true),
  },
}));

jest.mock('@react-native-firebase/remote-config', () => {
  const values = {};
  const rc = { defaultConfig: {}, settings: {} };
  return {
    __esModule: true,
    __setValues: next => {
      Object.keys(values).forEach(key => delete values[key]);
      Object.assign(values, next);
    },
    getRemoteConfig: jest.fn(() => rc),
    fetchAndActivate: jest.fn().mockResolvedValue(true),
    getBoolean: jest.fn((_rc, key) => {
      const value = key in values ? values[key] : rc.defaultConfig[key];
      return value === true || value === 'true';
    }),
    getString: jest.fn((_rc, key) => String(key in values ? values[key] : rc.defaultConfig[key] ?? '')),
    getValue: jest.fn((_rc, key) => {
      const has = key in values || key in rc.defaultConfig;
      const raw = key in values ? values[key] : rc.defaultConfig[key];
      return {
        getSource: () => (key in values ? 'remote' : has ? 'default' : 'static'),
        asBoolean: () => raw === true || raw === 'true',
        asNumber: () => Number(raw),
        asString: () => String(raw ?? ''),
      };
    }),
  };
});
