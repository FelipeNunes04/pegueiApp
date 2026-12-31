import { StyleSheet } from 'react-native';
import { colors } from '../../../shared/theme/colors';
import { typography } from '../../../shared/theme/typography';

export const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minHeight: 48,
    backgroundColor: colors.scrim,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.scrimBorder,
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 10 },
  square: { borderRadius: 2 },
  triangle: {
    width: 0,
    height: 0,
    borderLeftWidth: 6,
    borderRightWidth: 6,
    borderBottomWidth: 10,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    marginRight: 10,
  },
  label: { ...typography.bodyStrong, fontSize: 18, lineHeight: 24, color: colors.textDark },
  // Fixed-width digits, so the badge doesn't change size every second.
  clock: { fontSize: 20, fontVariant: ['tabular-nums'] },
  subLabel: {
    ...typography.caption,
    fontSize: 13,
    lineHeight: 17,
    color: colors.accentAlt,
  },
  line: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  voiceError: { ...typography.bodyStrong, color: colors.accentAlt },
});
