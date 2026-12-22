import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { track } from '../../../analytics';
import { useAnalyticsConsent, useFishingDataConsent } from '../../../analytics/consent';
import { CatchTagStrip } from '../CatchTagStrip';
import { useCatchTags } from '../catchTags';

const mockedTrack = track as jest.Mock;

describe('CatchTagStrip', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useCatchTags.setState({ hydrated: true, tags: {} });
    useAnalyticsConsent.setState({ hydrated: true, enabled: true });
    useFishingDataConsent.setState({ hydrated: true, enabled: true });
  });

  it('tags species and bait in 2 taps and shows the summary', async () => {
    const { getByTestId, getByText, queryByTestId } = await render(<CatchTagStrip clipId="clip_1.mp4" />);

    expect(getByText('Que peixe foi?')).toBeTruthy();
    await fireEvent.press(getByTestId('catch-tag-species-tucunare'));
    expect(getByText('Qual isca?')).toBeTruthy();
    await fireEvent.press(getByTestId('catch-tag-bait-artificial'));

    expect(getByText('Tucunaré · Artificial')).toBeTruthy();
    expect(queryByTestId('catch-tag-bait-artificial')).toBeNull();
    expect(mockedTrack).toHaveBeenCalledWith('captura_marcada', { especie: 'tucunare', isca: 'artificial', origem: 'previa' });
  });

  it('goes back to the species without saving', async () => {
    const { getByTestId, getByText } = await render(<CatchTagStrip clipId="clip_1.mp4" />);

    await fireEvent.press(getByTestId('catch-tag-species-pacu'));
    await fireEvent.press(getByTestId('catch-tag-back'));

    expect(getByText('Que peixe foi?')).toBeTruthy();
    expect(useCatchTags.getState().tags).toEqual({});
  });

  it('lets an existing tag be changed', async () => {
    useCatchTags.setState({ hydrated: true, tags: { 'clip_1.mp4': { especie: 'pacu', isca: 'massa', at: 1 } } });
    const { getByTestId, getByText } = await render(<CatchTagStrip clipId="clip_1.mp4" />);

    await fireEvent.press(getByTestId('catch-tag-summary'));
    await fireEvent.press(getByTestId('catch-tag-species-dourado'));
    await fireEvent.press(getByTestId('catch-tag-bait-isca_viva'));

    expect(getByText('Dourado · Isca viva')).toBeTruthy();
  });
});
