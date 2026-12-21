import { StyleSheet } from 'react-native';
import { colors } from '../../../shared/theme/colors';

const SIZE = 56;

export const styles = StyleSheet.create({
  placeholder: { width: SIZE, height: SIZE },
  button: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(10,20,20,0.80)',
  },
  on: { backgroundColor: colors.accent },
  pressed: { opacity: 0.7 },
});
