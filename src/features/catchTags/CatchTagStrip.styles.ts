import { StyleSheet } from 'react-native';
import { colors } from '../../shared/theme/colors';

export const styles = StyleSheet.create({
  container: { paddingHorizontal: 16, paddingBottom: 8 },
  question: {
    color: colors.textDark,
    fontSize: 14,
    fontWeight: '700',
    alignSelf: 'center',
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 1 },
  },
  questionOwnLine: { alignSelf: 'flex-start', marginBottom: 8 },
  chips: { gap: 8, paddingRight: 16, alignItems: 'center' },
  chip: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  chipMuted: { borderColor: 'transparent' },
  chipText: { color: colors.textDark, fontSize: 14 },
  summary: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
  summaryText: { color: colors.textDark, fontSize: 14, fontWeight: '600' },
  summaryEdit: { color: colors.accentAlt, fontSize: 14, fontWeight: '600' },
});
