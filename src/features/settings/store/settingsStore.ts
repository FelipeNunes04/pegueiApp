import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  BUFFER_SECONDS_MAX,
  BUFFER_SECONDS_MIN,
  type AppSettings,
  type AutoStopMinutes,
  type BeepVolume,
  type VideoFps,
  type VideoQuality,
  type VoiceSensitivity,
} from '../../../shared/types';
import { clamp } from '../utils/validation';

const DEFAULT_SETTINGS: AppSettings = {
  bufferSeconds: 30,
  videoQuality: '1080p',
  fps: 30,
  pocketModeAutoEnabled: true,
  pocketModeDelaySeconds: 20,
  hardwareTriggersEnabled: true,
  // "Nunca": nothing turns the camera off on its own unless the user asks for
  // it. A missed catch costs more than battery (the bite comes after a long,
  // untouched wait). When chosen, a warning comes 5 min before (CameraScreen).
  autoStopMinutes: 0,
  // Opt-in for the same reason (Android): stopping background buffering can
  // lose the moment right before the user unlocks the phone.
  backgroundSaverEnabled: false,
  // Opt-in: it keeps a speech model running on the mic while buffering.
  voiceCommandEnabled: false,
  voiceSensitivity: 'medium',
  beepVolume: 'normal',
};

// Bounds for the pocket-mode delay -- below ~5 s it would kick in while the
// user is still framing a shot; the UI only offers POCKET_MODE_DELAY_OPTIONS
// anyway, this just guards against a bad persisted value.
const POCKET_DELAY_MIN = 5;
const POCKET_DELAY_MAX = 300;

interface SettingsState extends AppSettings {
  setBufferSeconds: (seconds: number) => void;
  setVideoQuality: (quality: VideoQuality) => void;
  setFps: (fps: VideoFps) => void;
  setPocketModeAutoEnabled: (enabled: boolean) => void;
  setPocketModeDelaySeconds: (seconds: number) => void;
  setHardwareTriggersEnabled: (enabled: boolean) => void;
  setAutoStopMinutes: (minutes: AutoStopMinutes) => void;
  setBackgroundSaverEnabled: (enabled: boolean) => void;
  setVoiceCommandEnabled: (enabled: boolean) => void;
  setVoiceSensitivity: (sensitivity: VoiceSensitivity) => void;
  setBeepVolume: (volume: BeepVolume) => void;
  reset: () => void;
}

// Persisted so a user's chosen buffer/quality/fps survive an app restart --
// previously this was a plain in-memory store, so every cold launch silently
// reset back to these defaults regardless of what was last configured.
export const useSettingsStore = create<SettingsState>()(
  persist(
    set => ({
      ...DEFAULT_SETTINGS,
      setBufferSeconds: seconds =>
        set({ bufferSeconds: clamp(seconds, BUFFER_SECONDS_MIN, BUFFER_SECONDS_MAX) }),
      setVideoQuality: quality => set({ videoQuality: quality }),
      setFps: fps => set({ fps }),
      setPocketModeAutoEnabled: enabled => set({ pocketModeAutoEnabled: enabled }),
      setPocketModeDelaySeconds: seconds =>
        set({ pocketModeDelaySeconds: clamp(seconds, POCKET_DELAY_MIN, POCKET_DELAY_MAX) }),
      setHardwareTriggersEnabled: enabled => set({ hardwareTriggersEnabled: enabled }),
      setAutoStopMinutes: minutes => set({ autoStopMinutes: minutes }),
      setBackgroundSaverEnabled: enabled => set({ backgroundSaverEnabled: enabled }),
      setVoiceCommandEnabled: enabled => set({ voiceCommandEnabled: enabled }),
      setVoiceSensitivity: sensitivity => set({ voiceSensitivity: sensitivity }),
      setBeepVolume: volume => set({ beepVolume: volume }),
      reset: () => set(DEFAULT_SETTINGS),
    }),
    {
      name: 'peguei-settings',
      storage: createJSONStorage(() => AsyncStorage),
      // No version/migrate needed for the pocket-mode/hardware-trigger/
      // auto-stop fields added 2026-10-21: persist()'s default merge is
      // { ...currentState, ...persistedState }, so a payload saved by an
      // older build simply lacks those keys and they keep DEFAULT_SETTINGS'
      // values (covered by settingsStore.test.ts).
    },
  ),
);

export { DEFAULT_SETTINGS };
