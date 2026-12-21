import React from 'react';
import { Pressable, Text } from 'react-native';
import type { BufferHealth, RecordingPhase } from '../../../shared/types';
import type { VoiceStatus } from '../hooks/useVoiceCommand';
import { PHASE_LABEL, visibleHealthLabel } from '../utils/bufferStatus';
import { styles } from './PocketModeOverlay.styles';

interface Props {
  phase: RecordingPhase;
  health: BufferHealth;
  voice?: VoiceStatus;
  torchOn?: boolean;
  onExit: () => void;
}

/**
 * Full-screen pure-black cover for pocket mode (see usePocketMode). Pure
 * black so OLED panels switch those pixels off entirely; the only content
 * is one very dim, static status line -- no animation, no ticking timer --
 * so the user glancing at the pocket can still tell the buffer is alive
 * without the overlay itself costing re-renders. A single tap anywhere
 * exits.
 */
export function PocketModeOverlay({ phase, health, voice = 'off', torchOn = false, onExit }: Props) {
  const healthLabel = visibleHealthLabel(phase, health);
  const status = [
    PHASE_LABEL[phase],
    healthLabel,
    voice === 'listening' && 'Voz ligada',
    voice === 'error' && 'Voz indisponível',
    torchOn && 'Lanterna ligada',
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Pressable
      style={styles.overlay}
      onPress={onExit}
      accessibilityRole="button"
      accessibilityLabel={`Modo bolso ativo, ${status}. Toque para sair.`}
      accessibilityViewIsModal
      testID="pocket-mode-overlay"
    >
      <Text style={styles.status} testID="pocket-mode-status">
        {status}
      </Text>
      <Text style={styles.hint}>Toque para sair</Text>
    </Pressable>
  );
}
