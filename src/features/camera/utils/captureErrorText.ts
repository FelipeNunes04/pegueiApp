import { Platform } from 'react-native';

type Stage = 'buffer_start' | 'record_start' | 'record_stop' | 'native';

const CAMERA_OFF = 'Não foi possível ligar a câmera. Feche e abra o Peguei de novo.';

function settingsPath(permission: 'Câmera' | 'Microfone', os: string): string {
  return os === 'android'
    ? `Configurações > Apps > Peguei > Permissões > ${permission}`
    : `Ajustes > Peguei > ${permission}`;
}

/**
 * What the camera screen shows when the native side fails. The native message
 * (sometimes technical, sometimes in English on Android) stays in the logs and
 * analytics (captureErrorLabel); the screen gets a sentence that says what to do.
 */
export function captureErrorText(stage: Stage, err: unknown, os: string = Platform.OS): string {
  const code = err && typeof err === 'object' && 'code' in err ? (err as { code?: unknown }).code : undefined;
  switch (code) {
    case 'E_STORAGE_FULL':
      return 'O celular está sem espaço. Libere espaço e tente de novo.';
    case 'E_CAMERA_BUSY':
      return 'A câmera está ocupada. Feche outros apps que usam a câmera e tente de novo.';
    case 'E_CAMERA_PERMISSION':
      return `O Peguei não tem acesso à câmera. Ative em ${settingsPath('Câmera', os)}.`;
    case 'E_MICROPHONE_PERMISSION':
      return `O Peguei não tem acesso ao microfone. Ative em ${settingsPath('Microfone', os)}.`;
    case 'E_ENCODER_INIT_FAILED':
      return CAMERA_OFF;
    case 'E_NOT_BUFFERING':
      return 'A câmera está desligada. Feche e abra o Peguei para voltar a gravar.';
    case 'E_SAVE_FAILED':
      return 'Não foi possível salvar o vídeo. Espere uns segundos e tente de novo.';
    default:
      break;
  }
  if (stage === 'record_start') return 'Não foi possível começar a gravar. Tente de novo.';
  if (stage === 'record_stop') return 'Não foi possível salvar o vídeo. Tente de novo.';
  return CAMERA_OFF;
}
