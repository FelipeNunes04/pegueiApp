import { useCallback, useEffect, useRef, useState } from 'react';
import { track } from '../../analytics';
import { isPescaCertaConviteEnabled, openPescaCertaForecast } from './pescaCerta';
import {
  claimConviteIfDue,
  getConviteState,
  recordConviteClicked,
  shouldShowPescaCertaConvite,
  type PescaCertaConviteState,
} from './pescaCertaConvite';

/** Slightly longer than RecordButton's 700 ms "Vídeo salvo" flash so the card appears right after it. */
export const CONVITE_POST_SAVE_DELAY_MS = 750;
/** Drop a pending post-save invite if the screen stays busy (e.g. pocket mode) for longer than 30 s. */
export const CONVITE_PENDING_TTL_MS = 30_000;

interface Options {
  savedCount: number;
  canShow: boolean;
  isRecordingOrSaving: boolean;
}

/**
 * Coordinates when the post-video Pesca Certa invite card appears on CameraScreen.
 * Waits until the save confirmation flash finishes and the screen is calm, claims
 * the persisted frequency cap atomically, and logs view/click/dismiss events.
 * Exposes `active` (true while an actually-due invite is pending or visible) so
 * contextual hints do not flash for 750 ms and disappear right when the card opens.
 */
export function usePescaCertaConvite({ savedCount, canShow, isRecordingOrSaving }: Options) {
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [knownState, setKnownState] = useState<PescaCertaConviteState | null>(null);

  const mountedRef = useRef(true);
  const canShowRef = useRef(canShow);
  canShowRef.current = canShow;
  const isRecordingOrSavingRef = useRef(isRecordingOrSaving);
  isRecordingOrSavingRef.current = isRecordingOrSaving;
  const knownStateRef = useRef<PescaCertaConviteState | null>(knownState);
  knownStateRef.current = knownState;

  const prevSavedCountRef = useRef(savedCount);
  const prevRecordingOrSavingRef = useRef(isRecordingOrSaving);
  const recordingEpochRef = useRef(0);
  const pendingRef = useRef(false);
  const readyAtRef = useRef(0);
  const expiresAtRef = useRef(0);
  const checkingRef = useRef(false);
  // Synchronous guard against double-tapping "Ver a nota" / "Agora não" before unmount.
  const actedRef = useRef(true);
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const clearPending = useCallback(() => {
    pendingRef.current = false;
    clearTimeout(showTimerRef.current);
    clearTimeout(expiryTimerRef.current);
    setPending(false);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (isPescaCertaConviteEnabled()) {
      getConviteState()
        .then(state => {
          if (mountedRef.current) setKnownState(state);
        })
        .catch(() => undefined);
    }
    return () => {
      mountedRef.current = false;
      clearTimeout(showTimerRef.current);
      clearTimeout(expiryTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const entered = isRecordingOrSaving && !prevRecordingOrSavingRef.current;
    prevRecordingOrSavingRef.current = isRecordingOrSaving;
    if (isRecordingOrSaving) {
      actedRef.current = true;
      setVisible(false);
    }
    if (entered) {
      recordingEpochRef.current += 1;
      clearPending();
    }
  }, [isRecordingOrSaving, clearPending]);

  useEffect(() => {
    if (!canShow && visible) {
      actedRef.current = true;
      setVisible(false);
    }
  }, [canShow, visible]);

  useEffect(() => {
    const delta = savedCount - prevSavedCountRef.current;
    prevSavedCountRef.current = savedCount;
    if (delta <= 0 || !isPescaCertaConviteEnabled()) return;

    const now = Date.now();
    const readyAt = now + CONVITE_POST_SAVE_DELAY_MS;
    const expiresAt = now + CONVITE_PENDING_TTL_MS;

    // Arm `pending` synchronously only when cached state says an invite is due,
    // so hints never flash on a due save and never stall on a non-due save (1st save / cooldown).
    const cached = knownStateRef.current;
    if (
      cached &&
      shouldShowPescaCertaConvite({ ...cached, savedVideos: cached.savedVideos + delta }, now)
    ) {
      pendingRef.current = true;
      readyAtRef.current = readyAt;
      expiresAtRef.current = expiresAt;
      setPending(true);
    }

    const epoch = recordingEpochRef.current;
    let cancelled = false;
    getConviteState()
      .then(state => {
        if (cancelled || !mountedRef.current) return;
        setKnownState(state);
        if (
          recordingEpochRef.current !== epoch ||
          !isPescaCertaConviteEnabled() ||
          Date.now() >= expiresAt ||
          !shouldShowPescaCertaConvite(state, Date.now())
        ) {
          clearPending();
          return;
        }
        pendingRef.current = true;
        readyAtRef.current = readyAt;
        expiresAtRef.current = expiresAt;
        setPending(true);
      })
      .catch(() => {
        if (!cancelled && mountedRef.current) clearPending();
      });

    return () => {
      cancelled = true;
    };
  }, [savedCount, clearPending]);

  useEffect(() => {
    if (!pending || isRecordingOrSaving || visible) {
      clearTimeout(showTimerRef.current);
      clearTimeout(expiryTimerRef.current);
      return undefined;
    }
    if (!isPescaCertaConviteEnabled()) {
      clearPending();
      return undefined;
    }

    const now = Date.now();
    const remainingTtl = expiresAtRef.current - now;
    if (remainingTtl <= 0) {
      clearPending();
      return undefined;
    }

    clearTimeout(expiryTimerRef.current);
    expiryTimerRef.current = setTimeout(() => {
      if (mountedRef.current && pendingRef.current) {
        clearPending();
      }
    }, remainingTtl);

    if (!canShow) {
      clearTimeout(showTimerRef.current);
      return () => {
        clearTimeout(expiryTimerRef.current);
      };
    }

    const delay = Math.max(0, readyAtRef.current - now);
    clearTimeout(showTimerRef.current);
    showTimerRef.current = setTimeout(async () => {
      if (!mountedRef.current || !canShowRef.current || !pendingRef.current || checkingRef.current) {
        return;
      }
      if (Date.now() >= expiresAtRef.current) {
        clearPending();
        return;
      }
      checkingRef.current = true;
      try {
        const { claimed, state } = await claimConviteIfDue(
          Date.now(),
          () =>
            mountedRef.current &&
            canShowRef.current &&
            !isRecordingOrSavingRef.current &&
            pendingRef.current &&
            Date.now() < expiresAtRef.current &&
            isPescaCertaConviteEnabled(),
        );
        if (!mountedRef.current) return;
        setKnownState(state);
        clearPending();
        if (!claimed) return;
        actedRef.current = false;
        setVisible(true);
        track('pesca_certa_convite_visto');
      } finally {
        checkingRef.current = false;
      }
    }, delay);

    return () => {
      clearTimeout(showTimerRef.current);
      clearTimeout(expiryTimerRef.current);
    };
  }, [pending, canShow, isRecordingOrSaving, visible, clearPending]);

  const accept = useCallback(() => {
    if (actedRef.current) return;
    actedRef.current = true;
    setVisible(false);
    openPescaCertaForecast()
      .then(async outcome => {
        // Only count a click when the app or store landing actually opened ('falhou' must not burn a click).
        if (outcome === 'app' || outcome === 'loja') {
          const updated = await recordConviteClicked(outcome === 'app');
          if (mountedRef.current) setKnownState(updated);
        }
      })
      .catch(() => undefined);
  }, []);

  const dismiss = useCallback(() => {
    if (actedRef.current) return;
    actedRef.current = true;
    setVisible(false);
    track('pesca_certa_convite_dispensado');
  }, []);

  const saveDelta = savedCount - prevSavedCountRef.current;
  const likelyDueNow =
    saveDelta > 0 &&
    isPescaCertaConviteEnabled() &&
    knownState !== null &&
    shouldShowPescaCertaConvite(
      { ...knownState, savedVideos: knownState.savedVideos + saveDelta },
      Date.now(),
    );

  const active = visible || pending || likelyDueNow;

  return { visible, active, accept, dismiss };
}
