import { Vibration } from 'react-native';
import { CircularBufferModule } from '../native/CircularBufferModule';
import { useSettingsStore } from '../../settings/store/settingsStore';

/** Beep at the user's volume. "Sem som" only silences the beep, never the vibration. */
function beep(play: () => void) {
  const volume = useSettingsStore.getState().beepVolume;
  if (volume === 'off') return;
  try {
    // Sent every time instead of on change: native starts at "normal" on each
    // launch, and calls to one module run in order, so the beep below already
    // plays at this level.
    CircularBufferModule.setBeepVolume(volume);
    play();
  } catch {
    // Non-fatal: an unlinked/unavailable native module must not block recording.
  }
}

// Distinct vibration patterns (single short pulse vs. two short pulses) so
// start/stop are also distinguishable by feel, on top of the distinct sounds
// (one tone vs. two descending ones, synthesized natively).
export function playStartFeedback() {
  Vibration.vibrate(40);
  beep(() => CircularBufferModule.playRecordingStartSound());
}

export function playStopFeedback() {
  Vibration.vibrate([0, 40, 80, 40]);
  beep(() => CircularBufferModule.playRecordingStopSound());
}
