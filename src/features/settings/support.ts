import { Linking, Platform } from 'react-native';
import { getDeviceConstants } from '../../analytics/nativeAnalytics';

/** The contact already published in the Terms and the Privacy Policy. */
export const SUPPORT_EMAIL = 'felipennunes04@icloud.com';

export function problemReportUrl(): string {
  const { appVersion, buildNumber, deviceModel, osVersion } = getDeviceConstants();
  const system = Platform.OS === 'ios' ? 'iOS' : 'Android';
  const body = [
    'O que aconteceu?',
    '',
    '',
    'O que você estava fazendo na hora?',
    '',
    '',
    '---',
    `Peguei ${appVersion} (${buildNumber})`,
    `${deviceModel}, ${system} ${osVersion}`,
  ].join('\n');
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Problema no Peguei')}&body=${encodeURIComponent(body)}`;
}

/** Opens the user's email app with a draft. Resolves false when there is none. */
export function openProblemReport(): Promise<boolean> {
  return Linking.openURL(problemReportUrl()).then(
    () => true,
    () => false,
  );
}
