import { StyleSheet } from 'react-native';
import { colors } from '../../shared/theme/colors';
import { typography } from '../../shared/theme/typography';

const MUTED = 'rgba(242,245,245,0.6)';

export const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.backgroundDark },
  content: { padding: 24, paddingBottom: 48 },
  kicker: { ...typography.caption, color: colors.accent, letterSpacing: 1.5, marginBottom: 8 },
  title: { ...typography.display, color: colors.textDark, marginBottom: 8 },
  body: { ...typography.body, color: 'rgba(242,245,245,0.8)', marginBottom: 16 },
  benefits: { marginBottom: 8 },
  benefit: { ...typography.body, color: colors.textDark, marginBottom: 6 },
  freePromise: { ...typography.caption, color: MUTED, marginBottom: 20 },
  loader: { marginVertical: 32 },
  plan: {
    backgroundColor: colors.surfaceDark,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: 'transparent',
    padding: 16,
    marginBottom: 12,
  },
  planSelected: { borderColor: colors.accent },
  planHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  planTitle: { ...typography.bodyStrong, color: colors.textDark },
  planBadge: {
    ...typography.caption,
    color: colors.textLight,
    backgroundColor: colors.accent,
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  planPrice: { ...typography.title, color: colors.textDark, marginTop: 6 },
  planDetail: { ...typography.caption, color: MUTED, marginTop: 2 },
  planTrial: { ...typography.caption, color: colors.success, marginTop: 6 },
  cta: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  ctaDisabled: { opacity: 0.5 },
  ctaText: { ...typography.bodyStrong, color: colors.textLight },
  legal: { ...typography.caption, color: MUTED, marginTop: 12 },
  message: { ...typography.body, color: colors.textDark, marginTop: 16 },
  proBox: { backgroundColor: colors.surfaceDark, borderRadius: 12, padding: 16 },
  proBoxText: { ...typography.body, color: colors.textDark },
  secondary: { alignItems: 'center', paddingVertical: 14, marginTop: 8 },
  secondaryText: { ...typography.body, color: colors.accent },
  links: { flexDirection: 'row', justifyContent: 'center', gap: 24, marginTop: 4 },
  link: { ...typography.caption, color: MUTED, textDecorationLine: 'underline' },
  close: { alignItems: 'center', paddingVertical: 14, marginTop: 8 },
  closeText: { ...typography.body, color: MUTED },
});
