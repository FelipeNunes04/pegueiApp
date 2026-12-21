import { captureFailureKind } from '../captureAnalytics';

describe('captureFailureKind', () => {
  it('separates real failures from denied permissions, user actions and a full phone', () => {
    expect(captureFailureKind('buffer_start:E_CAMERA_PERMISSION')).toBe('permissao');
    expect(captureFailureKind('native:E_MICROPHONE_PERMISSION')).toBe('permissao');
    expect(captureFailureKind('record_start:E_NOT_BUFFERING')).toBe('uso');
    expect(captureFailureKind('record_start:Já existe uma gravação em andamento.')).toBe('uso');
    expect(captureFailureKind('record_start:E_STORAGE_FULL')).toBe('armazenamento');
    expect(captureFailureKind('native:E_CAMERA_BUSY')).toBe('camera_ocupada');
    expect(captureFailureKind('record_stop:E_SAVE_FAILED')).toBe('falha');
    expect(captureFailureKind('finalized:unknown')).toBe('falha');
  });
});
