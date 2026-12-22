export { track, screen, identify, setUserProperties, initAnalytics, setAnalyticsEnabled } from './track';
export {
  useAnalyticsConsent,
  useFishingDataConsent,
  loadFishingDataConsent,
  saveFishingDataConsent,
  canSendFishingData,
} from './consent';
export { isInternalUser, toggleInternalUser } from './internalUser';
export { setAnalyticsUf, setAnalyticsRegion } from './context';
export { startTrace, recordError, setCrashKeys, breadcrumb } from './observability';
export type { TraceHandle, TraceName } from './observability';
export type {
  AnalyticsEvent,
  AnalyticsEventMap,
  AnalyticsEventName,
  CanalApoio,
  Connection,
  EspecieMarcada,
  EspeciePescaCerta,
  Estado,
  Formato,
  IscaMarcada,
  Lente,
  MotivoFim,
  OrigemApoio,
  PermissionName,
  Plataforma,
  ProdutoApoio,
  ShareDestino,
  SponsorPosicao,
  StorageBucket,
  ThermalState,
  TipoPesca,
  UF,
  UserProperties,
} from './events';
export { UFS } from './events';
