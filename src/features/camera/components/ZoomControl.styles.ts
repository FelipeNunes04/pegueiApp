import { StyleSheet } from 'react-native';
import { colors } from '../../../shared/theme/colors';
import { typography } from '../../../shared/theme/typography';

export const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignSelf: 'center',
    backgroundColor: colors.scrim,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.scrimBorder,
    borderRadius: 26,
    padding: 4,
    marginBottom: 16,
  },
  pill: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  pillActive: { backgroundColor: colors.accent },
  label: { ...typography.caption, color: colors.textDark, fontWeight: '600' },
  labelActive: { color: colors.textLight, fontWeight: '700' },
});
