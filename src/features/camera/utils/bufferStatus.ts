import type { BufferHealth, RecordingPhase } from '../../../shared/types';

/** Shared by BufferIndicator and PocketModeOverlay so both describe the buffer with the same words. */
export const PHASE_LABEL: Record<RecordingPhase, string> = {
  idle: 'Parado',
  buffering: 'Guardando',
  recording: 'Gravando',
  saving: 'Salvando…',
  error: 'Sem gravar',
};

/** null = healthy, nothing worth saying. */
export const HEALTH_LABEL: Record<BufferHealth, string | null> = {
  healthy: null,
  recovering: 'Recuperando…',
  interrupted: 'Interrompido',
  throttled: 'Celular quente',
};

/**
 * Health only means something while the native pipeline is supposed to be
 * running -- a stale 'interrupted' from before a stop() shouldn't decorate
 * the "Parado"/"Erro" states.
 */
export function visibleHealthLabel(phase: RecordingPhase, health: BufferHealth): string | null {
  if (phase !== 'buffering' && phase !== 'recording' && phase !== 'saving') {
    return null;
  }
  return HEALTH_LABEL[health];
}

/**
 * The ring buffer drops frames older than the window, so it settles a frame or
 * so below it and never reads exactly full.
 */
export function isBufferFull(bufferedSeconds: number, bufferSeconds: number): boolean {
  return bufferedSeconds >= bufferSeconds - 0.5;
}

export function formatElapsed(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** Shape as well as colour, so the state never depends on colour alone. */
export type BadgeMark = 'filling' | 'ready' | 'recording' | 'busy' | 'warning' | 'problem' | 'stopped';

export interface BadgeContent {
  mark: BadgeMark;
  /** null = just the mark. */
  title: string | null;
  detail: string | null;
  /** What a screen reader says. */
  spoken: string;
}

interface BadgeInput {
  phase: RecordingPhase;
  health: BufferHealth;
  bufferSeconds: number;
  /** Whether native holds the whole window; null = unknown. */
  bufferFull: boolean | null;
  elapsedMs: number;
}

/**
 * Everything the camera badge says, in one place. One line, readable in a
 * glance; `detail` is only for a problem that doesn't stop the recording.
 * `spoken` keeps the full sentence for screen readers.
 */
export function describeBuffer({ phase, health, bufferSeconds, bufferFull, elapsedMs }: BadgeInput): BadgeContent {
  const healthLabel = visibleHealthLabel(phase, health);
  if (healthLabel && health === 'recovering') {
    return { mark: 'warning', title: healthLabel, detail: null, spoken: 'Recuperando a câmera, aguarde' };
  }
  if (healthLabel && health === 'interrupted') {
    return { mark: 'problem', title: 'Sem gravar', detail: null, spoken: 'Interrompido, sem gravar agora' };
  }

  // Only 'throttled' is left: still recording, just slower.
  const spokenHeat = healthLabel ? `. ${healthLabel}` : '';
  switch (phase) {
    case 'recording': {
      // bufferFull keeps its value from before the tap: only claim the whole
      // window when it was actually held. The elapsed time stays out of the
      // spoken label so a screen reader doesn't repeat it every second.
      const preRoll = bufferFull ? `+${bufferSeconds} s antes do toque` : null;
      const detail = [preRoll, healthLabel].filter(Boolean).join(' · ') || null;
      return {
        mark: 'recording',
        title: formatElapsed(elapsedMs),
        detail,
        spoken: preRoll
          ? `Gravando, com ${bufferSeconds} segundos antes do toque${spokenHeat}`
          : `Gravando${spokenHeat}`,
      };
    }
    case 'saving':
      return { mark: 'busy', title: 'Salvando…', detail: null, spoken: 'Salvando o vídeo' };
    case 'error':
      return { mark: 'problem', title: 'Sem gravar', detail: null, spoken: 'Erro, sem gravar agora' };
    case 'idle':
      return { mark: 'stopped', title: 'Parado', detail: null, spoken: 'Parado, sem gravar agora' };
    case 'buffering':
      if (bufferFull === null) {
        return {
          mark: 'ready',
          title: PHASE_LABEL.buffering,
          detail: healthLabel,
          spoken: `Guardando os últimos ${bufferSeconds} segundos${spokenHeat}`,
        };
      }
      if (bufferFull) {
        return {
          mark: 'ready',
          title: `Pronto · ${bufferSeconds} s`,
          detail: healthLabel,
          spoken: `Guardando os últimos ${bufferSeconds} segundos${spokenHeat}`,
        };
      }
      return {
        mark: 'filling',
        title: PHASE_LABEL.buffering,
        detail: healthLabel,
        spoken: `Já pode gravar. Os últimos ${bufferSeconds} segundos ainda não estão completos${spokenHeat}`,
      };
  }
}
