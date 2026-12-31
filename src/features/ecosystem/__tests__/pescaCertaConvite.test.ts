import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  CONVITE_COOLDOWN_MS,
  INITIAL_CONVITE_STATE,
  claimConviteIfDue,
  getConviteState,
  parseConviteState,
  recordConviteClicked,
  recordConviteVideoSaved,
  shouldShowPescaCertaConvite,
} from '../pescaCertaConvite';

describe('pescaCertaConvite', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.restoreAllMocks();
  });

  describe('shouldShowPescaCertaConvite (pure)', () => {
    it('never shows on 0 or 1 saved videos, and shows from the 2nd save on', () => {
      expect(shouldShowPescaCertaConvite({ ...INITIAL_CONVITE_STATE, savedVideos: 0 }, 1000)).toBe(false);
      expect(shouldShowPescaCertaConvite({ ...INITIAL_CONVITE_STATE, savedVideos: 1 }, 1000)).toBe(false);
      expect(shouldShowPescaCertaConvite({ ...INITIAL_CONVITE_STATE, savedVideos: 2 }, 1000)).toBe(true);
    });

    it('enforces a 7-day cooldown after being shown', () => {
      const t0 = 1_000_000;
      const state = { ...INITIAL_CONVITE_STATE, savedVideos: 3, lastShownAt: t0 };
      expect(shouldShowPescaCertaConvite(state, t0 + CONVITE_COOLDOWN_MS - 1)).toBe(false);
      expect(shouldShowPescaCertaConvite(state, t0 + CONVITE_COOLDOWN_MS)).toBe(true);
    });

    it('stops permanently after two "Ver a nota" clicks', () => {
      expect(
        shouldShowPescaCertaConvite(
          { savedVideos: 5, lastShownAt: 0, verNotaClicks: 1, pescaCertaInstalled: false },
          CONVITE_COOLDOWN_MS,
        ),
      ).toBe(true);
      expect(
        shouldShowPescaCertaConvite(
          { savedVideos: 5, lastShownAt: 0, verNotaClicks: 2, pescaCertaInstalled: false },
          CONVITE_COOLDOWN_MS * 10,
        ),
      ).toBe(false);
    });

    it('stops permanently once Pesca Certa is detected as installed', () => {
      expect(
        shouldShowPescaCertaConvite(
          { savedVideos: 5, lastShownAt: null, verNotaClicks: 1, pescaCertaInstalled: true },
          CONVITE_COOLDOWN_MS * 10,
        ),
      ).toBe(false);
    });
  });

  describe('parseConviteState (pure)', () => {
    it('falls back safely on null, corrupted JSON or bad field types', () => {
      expect(parseConviteState(null)).toEqual(INITIAL_CONVITE_STATE);
      expect(parseConviteState('{broken')).toEqual(INITIAL_CONVITE_STATE);
      expect(parseConviteState('[]')).toEqual(INITIAL_CONVITE_STATE);
      expect(
        parseConviteState(
          JSON.stringify({ savedVideos: -3, lastShownAt: 'nope', verNotaClicks: NaN, pescaCertaInstalled: 1 }),
        ),
      ).toEqual(INITIAL_CONVITE_STATE);
    });
  });

  describe('persisted lifecycle', () => {
    it('skips the 1st save, claims atomically on the 2nd, respects 7 days, and caps at 2 store clicks', async () => {
      await recordConviteVideoSaved();
      expect((await claimConviteIfDue(1000)).claimed).toBe(false);

      await recordConviteVideoSaved();
      expect((await claimConviteIfDue(1000)).claimed).toBe(true);
      await recordConviteClicked(false);

      expect((await claimConviteIfDue(1000 + CONVITE_COOLDOWN_MS - 1)).claimed).toBe(false);
      expect((await claimConviteIfDue(1000 + CONVITE_COOLDOWN_MS)).claimed).toBe(true);
      await recordConviteClicked(false);

      expect((await claimConviteIfDue(1000 + CONVITE_COOLDOWN_MS * 10)).claimed).toBe(false);
    });

    it('serializes concurrent claimConviteIfDue calls so only one can claim', async () => {
      await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);
      const [first, second] = await Promise.all([claimConviteIfDue(1000), claimConviteIfDue(1000)]);
      expect([first.claimed, second.claimed]).toEqual([true, false]);
    });

    it('does not persist lastShownAt when canStillShow aborts the claim', async () => {
      await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);
      expect((await claimConviteIfDue(1000, () => false)).claimed).toBe(false);
      expect((await getConviteState()).lastShownAt).toBeNull();
      expect((await claimConviteIfDue(1000, () => true)).claimed).toBe(true);
    });

    it('never shows again after detecting Pesca Certa is installed', async () => {
      await Promise.all([recordConviteVideoSaved(), recordConviteVideoSaved()]);
      expect((await claimConviteIfDue(1000)).claimed).toBe(true);
      await recordConviteClicked(true);

      expect((await claimConviteIfDue(1000 + CONVITE_COOLDOWN_MS * 10)).claimed).toBe(false);
    });

    it('fails safely without throwing when AsyncStorage fails', async () => {
      jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('disk error'));
      jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('disk full'));

      await expect(recordConviteVideoSaved()).resolves.toEqual({ ...INITIAL_CONVITE_STATE, savedVideos: 1 });
      await expect(recordConviteClicked(false)).resolves.toEqual({ ...INITIAL_CONVITE_STATE, verNotaClicks: 1 });
      await expect(claimConviteIfDue(1000)).resolves.toEqual({ claimed: false, state: INITIAL_CONVITE_STATE });
    });
  });
});
