import { describeBuffer, HEALTH_LABEL, PHASE_LABEL, visibleHealthLabel } from '../utils/bufferStatus';

describe('bufferStatus', () => {
  it('has a PT-BR label for every phase and every non-healthy state', () => {
    expect(PHASE_LABEL.buffering).toBe('Guardando');
    expect(HEALTH_LABEL.healthy).toBeNull();
    expect(HEALTH_LABEL.recovering).toBe('Recuperando…');
    expect(HEALTH_LABEL.interrupted).toBe('Interrompido');
    expect(HEALTH_LABEL.throttled).toBe('Celular quente');
  });

  it('only surfaces health while the pipeline is supposed to be running', () => {
    expect(visibleHealthLabel('buffering', 'throttled')).toBe('Celular quente');
    expect(visibleHealthLabel('recording', 'recovering')).toBe('Recuperando…');
    expect(visibleHealthLabel('saving', 'interrupted')).toBe('Interrompido');
    expect(visibleHealthLabel('idle', 'interrupted')).toBeNull();
    expect(visibleHealthLabel('error', 'recovering')).toBeNull();
    expect(visibleHealthLabel('buffering', 'healthy')).toBeNull();
  });

  it('describes ready with configured seconds and filling as "Guardando"', () => {
    expect(
      describeBuffer({ phase: 'buffering', health: 'healthy', bufferSeconds: 60, bufferFull: true, elapsedMs: 0 }),
    ).toEqual({
      mark: 'ready',
      title: 'Pronto · 60 s',
      detail: null,
      spoken: 'Guardando os últimos 60 segundos',
    });

    expect(
      describeBuffer({ phase: 'buffering', health: 'healthy', bufferSeconds: 60, bufferFull: false, elapsedMs: 0 }),
    ).toEqual({
      mark: 'filling',
      title: 'Guardando',
      detail: null,
      spoken: 'Já pode gravar. Os últimos 60 segundos ainda não estão completos',
    });
  });

  it('includes the pre-roll seconds while recording and keeps spoken text coherent', () => {
    expect(
      describeBuffer({ phase: 'recording', health: 'healthy', bufferSeconds: 60, bufferFull: true, elapsedMs: 6000 }),
    ).toEqual({
      mark: 'recording',
      title: '0:06',
      detail: '+60 s antes do toque',
      spoken: 'Gravando, com 60 segundos antes do toque',
    });

    expect(
      describeBuffer({ phase: 'recording', health: 'throttled', bufferSeconds: 30, bufferFull: true, elapsedMs: 12000 }),
    ).toEqual({
      mark: 'recording',
      title: '0:12',
      detail: '+30 s antes do toque · Celular quente',
      spoken: 'Gravando, com 30 segundos antes do toque. Celular quente',
    });
  });

  it('does not promise the pre-roll seconds when the buffer was not full at the tap', () => {
    expect(
      describeBuffer({ phase: 'recording', health: 'healthy', bufferSeconds: 60, bufferFull: false, elapsedMs: 3000 }),
    ).toEqual({ mark: 'recording', title: '0:03', detail: null, spoken: 'Gravando' });
    expect(
      describeBuffer({ phase: 'recording', health: 'throttled', bufferSeconds: 60, bufferFull: null, elapsedMs: 3000 }),
    ).toEqual({ mark: 'recording', title: '0:03', detail: 'Celular quente', spoken: 'Gravando. Celular quente' });
  });
});
