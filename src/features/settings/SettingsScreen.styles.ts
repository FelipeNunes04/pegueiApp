import { StyleSheet } from 'react-native';
import { colors } from '../../shared/theme/colors';
import { typography } from '../../shared/theme/typography';

export const styles = StyleSheet.create({
  headerBackButton: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerBackButtonIOS: {
    width: 36,
    height: 36,
  },
  headerBackIcon: {
    // BackArrowIcon's path spans x 8..15 inside a 24x24 viewBox (midpoint 11.5);
    // shift 0.5 right so the chevron sits geometrically centered.
    transform: [{ translateX: 0.5 }],
  },
  container: {
    flex: 1,
    backgroundColor: colors.backgroundDark,
  },
  content: {
    paddingHorizontal: 16,
    paddingBottom: 48,
  },
  groupTitle: {
    ...typography.title,
    fontSize: 17,
    fontWeight: '700',
    color: colors.textDark,
    marginTop: 28,
    marginBottom: 10,
  },
  groupCard: {
    backgroundColor: colors.surfaceDark,
    borderRadius: 14,
    overflow: 'hidden',
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(242,245,245,0.12)',
    marginHorizontal: 16,
  },
  row: {
    padding: 16,
    minHeight: 56,
    justifyContent: 'center',
  },
  rowDisabled: {
    opacity: 0.5,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  rowHeaderStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 4,
  },
  rowHeaderTitle: {
    flex: 1,
  },
  rowTitle: {
    ...typography.body,
    fontSize: 16,
    fontWeight: '600',
    color: colors.textDark,
  },
  rowHelper: {
    fontSize: 13,
    lineHeight: 18,
    color: 'rgba(242,245,245,0.72)',
    marginTop: 4,
  },
  rowTextColumn: {
    flex: 1,
    marginRight: 12,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    minHeight: 56,
  },
  sliderValue: {
    ...typography.bodyStrong,
    fontSize: 16,
    fontWeight: '700',
    color: colors.accent,
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  slider: {
    marginTop: 10,
  },
  segmentedTrack: {
    flexDirection: 'row',
    backgroundColor: colors.backgroundDark,
    borderRadius: 12,
    padding: 4,
    marginTop: 12,
    gap: 4,
  },
  tourBubble: { marginHorizontal: 0, marginTop: 16, marginBottom: -4 },
  segment: {
    flex: 1,
    minHeight: 48,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 2,
  },
  segmentActive: {
    backgroundColor: colors.accent,
  },
  segmentDisabled: {
    opacity: 0.35,
  },
  segmentLabel: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textDark,
    textAlign: 'center',
  },
  segmentLabelActive: {
    color: colors.textLight,
  },
  inlineHint: {
    fontSize: 13,
    lineHeight: 18,
    color: 'rgba(242,245,245,0.72)',
    marginTop: 10,
  },
  testButton: {
    minHeight: 36,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  testButtonDisabled: {
    opacity: 0.35,
  },
  testButtonLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.accent,
  },
  batteryWrapper: {
    marginTop: 12,
  },
  fallbackBox: {
    backgroundColor: colors.backgroundDark,
    borderRadius: 12,
    padding: 14,
    marginHorizontal: 16,
    marginBottom: 16,
  },
  fallbackText: {
    fontSize: 13,
    lineHeight: 18,
    color: 'rgba(242,245,245,0.72)',
  },
  fallbackEmail: {
    ...typography.bodyStrong,
    color: colors.textDark,
    letterSpacing: 0.3,
    marginTop: 4,
  },
  fallbackButton: {
    minHeight: 48,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.accent,
    paddingHorizontal: 18,
    marginTop: 12,
  },
  fallbackButtonLabel: {
    ...typography.bodyStrong,
    color: colors.accent,
  },
  pixDescription: {
    fontSize: 13,
    lineHeight: 18,
    color: 'rgba(242,245,245,0.72)',
  },
  pixCopyRow: {
    padding: 16,
    minHeight: 56,
  },
  pixLabel: {
    fontSize: 13,
    lineHeight: 18,
    color: 'rgba(242,245,245,0.72)',
    marginBottom: 4,
  },
  pixKey: {
    ...typography.bodyStrong,
    fontSize: 16,
    color: colors.textDark,
    letterSpacing: 0.3,
  },
  pixCopyHint: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
    color: colors.accent,
    marginTop: 6,
  },
  versionLabel: {
    ...typography.caption,
    color: 'rgba(242,245,245,0.5)',
    textAlign: 'center',
    marginTop: 28,
    marginBottom: 24,
  },
});
