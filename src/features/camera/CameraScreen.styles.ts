import { StyleSheet } from 'react-native';
import { colors } from '../../shared/theme/colors';
import { typography } from '../../shared/theme/typography';

export const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'black' },
  topArea: { position: 'absolute', top: 0, left: 0, right: 0 },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  topBarActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  settingsSpace: { width: 40, height: 40 },
  gallerySpace: { width: 56, height: 56 },
  bottomArea: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingBottom: 16,
  },
  errorBanner: {
    marginTop: 12,
    marginHorizontal: 16,
    backgroundColor: colors.error,
    borderRadius: 8,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  noticeBanner: {
    marginTop: 12,
    marginHorizontal: 16,
    backgroundColor: colors.surfaceDark,
    borderRadius: 8,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  errorText: { ...typography.body, color: 'white', flex: 1 },
  errorDismiss: { ...typography.bodyStrong, color: 'white', marginLeft: 12 },
  voiceDiscard: { ...typography.bodyStrong, color: colors.accent, marginLeft: 12 },
});
