import { StyleSheet } from 'react-native';
import { colors } from '../../../shared/theme/colors';
import { typography } from '../../../shared/theme/typography';

export const styles = StyleSheet.create({
  wrapper: {
    marginHorizontal: 16,
    marginBottom: 10,
    maxWidth: 440,
    alignSelf: 'center',
    width: '92%',
  },
  wrapperCompact: {
    marginBottom: 6,
  },
  card: {
    backgroundColor: colors.surfaceDark,
    borderColor: 'rgba(242,245,245,0.18)',
    borderWidth: 1,
    borderRadius: 16,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 6,
  },
  cardContent: {
    padding: 16,
  },
  cardContentCompact: {
    padding: 12,
  },
  title: {
    ...typography.title,
    fontSize: 18,
    color: colors.textDark,
    marginBottom: 6,
  },
  titleCompact: {
    fontSize: 16,
    marginBottom: 4,
  },
  body: {
    ...typography.body,
    color: 'rgba(242,245,245,0.85)',
    marginBottom: 14,
  },
  bodyCompact: {
    marginBottom: 10,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
  },
  actionsStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  secondaryButton: {
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryLabel: {
    ...typography.bodyStrong,
    color: colors.textDark,
  },
  primaryButton: {
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryLabel: {
    ...typography.bodyStrong,
    color: colors.textLight,
  },
  pressed: {
    opacity: 0.8,
  },
});
