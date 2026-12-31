import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Frequency cap for the post-video Pesca Certa invite:
 * - Never on the 1st saved video (show from the 2nd save on).
 * - At most once every 7 days.
 * - Never again after tapping "Ver a nota" twice in total, or after Pesca Certa
 *   was detected as installed (deep link opened).
 */
const STORAGE_KEY = 'peguei:pescaCertaConvite';

export const CONVITE_MIN_SAVED_VIDEOS = 2;
export const CONVITE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
export const CONVITE_MAX_CLICKS = 2;

export interface PescaCertaConviteState {
  savedVideos: number;
  lastShownAt: number | null;
  verNotaClicks: number;
  pescaCertaInstalled: boolean;
}

export const INITIAL_CONVITE_STATE: PescaCertaConviteState = {
  savedVideos: 0,
  lastShownAt: null,
  verNotaClicks: 0,
  pescaCertaInstalled: false,
};

/** Pure eligibility check; exported for unit tests. */
export function shouldShowPescaCertaConvite(state: PescaCertaConviteState, now: number): boolean {
  if (state.pescaCertaInstalled) return false;
  if (state.verNotaClicks >= CONVITE_MAX_CLICKS) return false;
  if (state.savedVideos < CONVITE_MIN_SAVED_VIDEOS) return false;
  if (state.lastShownAt !== null && now - state.lastShownAt < CONVITE_COOLDOWN_MS) return false;
  return true;
}

/** Parses persisted JSON safely, returning defaults for any invalid shape. */
export function parseConviteState(raw: string | null): PescaCertaConviteState {
  if (!raw) return INITIAL_CONVITE_STATE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return INITIAL_CONVITE_STATE;
    const p = parsed as Partial<PescaCertaConviteState>;
    return {
      savedVideos:
        typeof p.savedVideos === 'number' && Number.isFinite(p.savedVideos) && p.savedVideos >= 0
          ? Math.floor(p.savedVideos)
          : 0,
      lastShownAt: typeof p.lastShownAt === 'number' && Number.isFinite(p.lastShownAt) ? p.lastShownAt : null,
      verNotaClicks:
        typeof p.verNotaClicks === 'number' && Number.isFinite(p.verNotaClicks) && p.verNotaClicks >= 0
          ? Math.floor(p.verNotaClicks)
          : 0,
      pescaCertaInstalled: typeof p.pescaCertaInstalled === 'boolean' ? p.pescaCertaInstalled : false,
    };
  } catch {
    return INITIAL_CONVITE_STATE;
  }
}

async function load(): Promise<PescaCertaConviteState> {
  try {
    return parseConviteState(await AsyncStorage.getItem(STORAGE_KEY));
  } catch {
    return INITIAL_CONVITE_STATE;
  }
}

async function save(state: PescaCertaConviteState): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage failures never crash the camera or block saving videos.
  }
}

// Serializes read-modify-write so quick consecutive saves or taps stay consistent.
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = chain.then(task, task);
  chain = next.catch(() => undefined);
  return next;
}

/** Reads the persisted frequency-cap state without mutating it. */
export function getConviteState(): Promise<PescaCertaConviteState> {
  return serial(() => load());
}

/** Increments the total saved videos count. Safe to fire-and-forget. */
export function recordConviteVideoSaved(): Promise<PescaCertaConviteState> {
  return serial(async () => {
    const state = await load();
    const next: PescaCertaConviteState = { ...state, savedVideos: state.savedVideos + 1 };
    await save(next);
    return next;
  });
}

/**
 * Atomically checks eligibility and marks `lastShownAt` inside a single
 * serialized read-modify-write (same pattern as reviewPrompt.maybePromptReview).
 * `canStillShow` aborts before persisting if the screen stopped being calm while loading.
 */
export function claimConviteIfDue(
  now: number = Date.now(),
  canStillShow: () => boolean = () => true,
): Promise<{ claimed: boolean; state: PescaCertaConviteState }> {
  return serial(async () => {
    const state = await load();
    if (!shouldShowPescaCertaConvite(state, now) || !canStillShow()) {
      return { claimed: false, state };
    }
    const next: PescaCertaConviteState = { ...state, lastShownAt: now };
    await save(next);
    return { claimed: true, state: next };
  });
}

/** Records a successful "Ver a nota" action (`app` or `loja`) and whether the app deep link opened. */
export function recordConviteClicked(installed: boolean): Promise<PescaCertaConviteState> {
  return serial(async () => {
    const state = await load();
    const next: PescaCertaConviteState = {
      ...state,
      verNotaClicks: state.verNotaClicks + 1,
      pescaCertaInstalled: state.pescaCertaInstalled || installed,
    };
    await save(next);
    return next;
  });
}
