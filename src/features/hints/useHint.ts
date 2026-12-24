import { useCallback, useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';
import { getFlag } from '../../config/remoteConfig';
import { track } from '../../analytics';
import { DEMO_MODE } from '../../demo/demoMode';
import { useHintsStore, type HintId, type HintScreen } from './hintsStore';

/**
 * Whether hint `id` shows now, and how to dismiss it. It shows when `eligible`
 * (the caller's moment: right screen state, nothing more urgent on screen),
 * it was never dismissed, no other hint used `screen` this session, and the
 * `hints_enabled` Remote Config flag is on. Losing eligibility hides it
 * without counting it as seen.
 */
export function useHint(id: HintId, screen: HintScreen, eligible: boolean, text: string) {
  const seen = useHintsStore(s => Boolean(s.seen[id]));
  const screenTakenBy = useHintsStore(s => s.sessionScreens[screen]);
  const claimScreen = useHintsStore(s => s.claimScreen);
  const markSeen = useHintsStore(s => s.markSeen);

  const hydrated = useHintsStore(s => s.hydrated);
  // Never in demo mode: store screenshots show the screen, not a first-run balloon.
  const visible =
    !DEMO_MODE && hydrated && eligible && !seen && (screenTakenBy === undefined || screenTakenBy === id) && getFlag('hints_enabled');

  // Once per showing: hiding for a banner or a recording and coming back is
  // the same showing. Only "Rever dicas" (seen going back to false) re-arms
  // it, so a screen that stayed mounted claims and announces it again.
  const announcedRef = useRef(false);
  const wasSeenRef = useRef(seen);
  if (wasSeenRef.current && !seen) {
    announcedRef.current = false;
  }
  wasSeenRef.current = seen;
  useEffect(() => {
    if (!visible || announcedRef.current) return undefined;
    announcedRef.current = true;
    claimScreen(screen, id);
    track('hint_shown', { hint_id: id });
    // A little late, so the screen's own announcement doesn't cut it off.
    const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(`Dica: ${text}`), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [visible, claimScreen, screen, id, text]);

  const dismiss = useCallback(
    (via: 'entendi' | 'pular' = 'entendi') => {
      markSeen(id);
      track('hint_dismissed', { hint_id: id, via });
    },
    [markSeen, id],
  );

  return { visible, dismiss };
}

const ANNOUNCE_DELAY_MS = 600;

/**
 * The user just used what hint `id` teaches, so it's no longer needed, shown
 * or not. Counted as dismissed "by use" only if it was on screen this session.
 */
export function markHintUsed(id: HintId) {
  const state = useHintsStore.getState();
  if (state.seen[id]) return;
  state.markSeen(id);
  if (Object.values(state.sessionScreens).includes(id)) {
    track('hint_dismissed', { hint_id: id, via: 'uso' });
  }
}
