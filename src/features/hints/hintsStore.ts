import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The contextual hints: one short balloon each, shown once, where the feature
 * lives, when it's relevant. Replaces a first-run tour (see DECISIONS.md
 * "Contextual hints"): a tour comes when the user only wants the camera, and
 * the features people miss live on screens a new user doesn't have yet.
 * The one exception is Settings, a calm screen the user opened on purpose:
 * there a short step-by-step tour (settings_tour) walks its main groups, and
 * camera_settings points at the gear to bring people there.
 */
export type HintId =
  | 'camera_hands_free'
  | 'camera_pocket_mode'
  | 'camera_settings'
  | 'settings_tour'
  | 'gallery_multiselect'
  | 'preview_tag'
  | 'preview_export';

/** A screen shows at most one hint per app session. */
export type HintScreen = 'camera' | 'gallery' | 'preview' | 'settings';

interface HintsState {
  /** When each hint was dismissed (ISO). Persisted. */
  seen: Partial<Record<HintId, string>>;
  /** Times the camera screen was opened, across sessions. Persisted. */
  cameraOpens: number;
  /** Whether the saved state was read back. Until then nothing shows or counts. Not persisted. */
  hydrated: boolean;
  /** Which hint each screen showed this session. Not persisted. */
  sessionScreens: Partial<Record<HintScreen, HintId>>;
  markSeen: (id: HintId) => void;
  claimScreen: (screen: HintScreen, id: HintId) => void;
  noteCameraOpen: () => void;
  /** "Rever dicas": every hint can show again. */
  reset: () => void;
}

export const useHintsStore = create<HintsState>()(
  persist(
    set => ({
      seen: {},
      cameraOpens: 0,
      hydrated: false,
      sessionScreens: {},
      markSeen: id => set(s => ({ seen: { ...s.seen, [id]: new Date().toISOString() } })),
      claimScreen: (screen, id) => set(s => ({ sessionScreens: { ...s.sessionScreens, [screen]: id } })),
      noteCameraOpen: () => set(s => ({ cameraOpens: s.cameraOpens + 1 })),
      reset: () => set({ seen: {}, sessionScreens: {} }),
    }),
    {
      name: 'peguei:hints',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: s => ({ seen: s.seen, cameraOpens: s.cameraOpens }),
      // A camera open counted before this would be overwritten by the saved
      // count (it never reached 2 on a fast-launching iPhone), and a hint
      // already dismissed could flash: both wait for it (useHint, CameraScreen).
      onRehydrateStorage: () => () => useHintsStore.setState({ hydrated: true }),
      // Saved state is trusted only in shape: a bad value starts the hints over
      // instead of crashing the screens that read it.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as { seen?: unknown; cameraOpens?: unknown };
        const seen = p.seen && typeof p.seen === 'object' && !Array.isArray(p.seen) ? (p.seen as HintsState['seen']) : {};
        const cameraOpens = typeof p.cameraOpens === 'number' && Number.isFinite(p.cameraOpens) ? p.cameraOpens : 0;
        return { ...current, seen, cameraOpens };
      },
    },
  ),
);
