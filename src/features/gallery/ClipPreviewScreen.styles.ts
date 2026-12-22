import { StyleSheet } from 'react-native';

export const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: 'black' },
  centerPlayButton: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  topActions: { flexDirection: 'row', gap: 8 },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingBottom: 12,
  },
  controlsRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16 },
  playPauseButton: { marginRight: 8 },
  slider: { flex: 1, marginHorizontal: 8 },
  time: { color: 'white', fontSize: 12, minWidth: 36, textAlign: 'center' },
  /** Below the top bar (its height plus the safe area), over the video. */
  hintTop: { position: 'absolute', top: 56, left: 0, right: 0 },
});
