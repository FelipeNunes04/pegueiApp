import React from 'react';
import { Pressable, View } from 'react-native';
import { TorchIcon } from '../../../shared/components/icons';
import { colors } from '../../../shared/theme/colors';
import { styles } from './TorchButton.styles';

interface Props {
  /** False on phones without a flash (or before the camera reports one): keeps the space, so the record button stays centred. */
  available: boolean;
  on: boolean;
  busy: boolean;
  onPress: () => void;
}

/** Bottom-right torch switch. Shows what the hardware reports, not what was asked for. */
export function TorchButton({ available, on, busy, onPress }: Props) {
  if (!available) {
    return <View style={styles.placeholder} />;
  }
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel="Lanterna"
      accessibilityHint="Toque para ligar ou desligar"
      accessibilityState={{ checked: on, disabled: busy }}
      testID="torch-button"
      disabled={busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, on && styles.on, (pressed || busy) && styles.pressed]}
    >
      <TorchIcon color={on ? colors.textLight : 'white'} lit={on} />
    </Pressable>
  );
}
