import AsyncStorage from '@react-native-async-storage/async-storage';
import { track } from '../../../analytics';
import { useAnalyticsConsent, useFishingDataConsent } from '../../../analytics/consent';
import { hydrateCatchTags, removeClipTags, tagClip, useCatchTags } from '../catchTags';

const mockedTrack = track as jest.Mock;

describe('catch tags', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    await AsyncStorage.clear();
    useCatchTags.setState({ hydrated: true, tags: {} });
    useAnalyticsConsent.setState({ hydrated: true, enabled: true });
    useFishingDataConsent.setState({ hydrated: true, enabled: true });
  });

  it('saves the tag on the phone and sends one event with both consents on', async () => {
    tagClip('clip_1.mp4', 'tucunare', 'artificial');

    expect(useCatchTags.getState().tags['clip_1.mp4']).toMatchObject({ especie: 'tucunare', isca: 'artificial' });
    expect(mockedTrack).toHaveBeenCalledWith('captura_marcada', { especie: 'tucunare', isca: 'artificial', origem: 'previa' });
    await Promise.resolve();
    expect(JSON.parse((await AsyncStorage.getItem('peguei:clipTags')) ?? '{}')).toHaveProperty(['clip_1.mp4']);
  });

  it('keeps the tag but sends nothing with the fishing data switch off', () => {
    useFishingDataConsent.setState({ hydrated: true, enabled: false });

    tagClip('clip_1.mp4', 'pacu', 'massa');

    expect(useCatchTags.getState().tags['clip_1.mp4']).toBeDefined();
    expect(mockedTrack).not.toHaveBeenCalled();
  });

  it('sends nothing with usage data off, even if the fishing switch is on', () => {
    useAnalyticsConsent.setState({ hydrated: true, enabled: false });

    tagClip('clip_1.mp4', 'pacu', 'massa');

    expect(mockedTrack).not.toHaveBeenCalled();
  });

  it('does not send again when the same tag is picked twice, but does when it changes', () => {
    tagClip('clip_1.mp4', 'traira', 'minhoca');
    tagClip('clip_1.mp4', 'traira', 'minhoca');
    tagClip('clip_1.mp4', 'traira', 'artificial');

    expect(mockedTrack).toHaveBeenCalledTimes(2);
  });

  it('sends nothing while the saved consent is still being read at startup', () => {
    useFishingDataConsent.setState({ hydrated: false, enabled: true });

    tagClip('clip_1.mp4', 'pacu', 'massa');

    expect(mockedTrack).not.toHaveBeenCalled();
  });

  it('keeps stored tags and early deletions when the user acts before they are read', async () => {
    await AsyncStorage.setItem(
      'peguei:clipTags',
      JSON.stringify({
        'velho.mp4': { especie: 'dourado', isca: 'isca_viva', at: 1 },
        'apagado.mp4': { especie: 'pacu', isca: 'massa', at: 1 },
      }),
    );
    useCatchTags.setState({ hydrated: false, tags: {} });

    tagClip('novo.mp4', 'tucunare', 'artificial');
    removeClipTags(['apagado.mp4']);
    expect(JSON.parse((await AsyncStorage.getItem('peguei:clipTags')) ?? '{}')).toHaveProperty(['velho.mp4']);
    await hydrateCatchTags();
    await Promise.resolve();

    expect(Object.keys(useCatchTags.getState().tags).sort()).toEqual(['novo.mp4', 'velho.mp4']);
    expect(Object.keys(JSON.parse((await AsyncStorage.getItem('peguei:clipTags')) ?? '{}')).sort()).toEqual([
      'novo.mp4',
      'velho.mp4',
    ]);
  });

  it('reads stored tags at startup and ignores broken entries', async () => {
    await AsyncStorage.setItem(
      'peguei:clipTags',
      JSON.stringify({
        'a.mp4': { especie: 'dourado', isca: 'isca_viva', at: 1 },
        'b.mp4': { especie: 'baleia', isca: 'artificial', at: 1 },
        'c.mp4': 'lixo',
      }),
    );
    useCatchTags.setState({ hydrated: false, tags: {} });

    await hydrateCatchTags();

    expect(useCatchTags.getState()).toEqual({
      hydrated: true,
      tags: { 'a.mp4': { especie: 'dourado', isca: 'isca_viva', at: 1 } },
    });
  });

  it('survives unreadable storage', async () => {
    await AsyncStorage.setItem('peguei:clipTags', '{nao é json');
    useCatchTags.setState({ hydrated: false, tags: {} });

    await hydrateCatchTags();

    expect(useCatchTags.getState()).toEqual({ hydrated: true, tags: {} });
  });

  it('forgets the tags of deleted clips', () => {
    tagClip('a.mp4', 'pacu', 'massa');
    tagClip('b.mp4', 'pacu', 'massa');

    removeClipTags(['a.mp4', 'nao-existe.mp4']);

    expect(Object.keys(useCatchTags.getState().tags)).toEqual(['b.mp4']);
  });
});
