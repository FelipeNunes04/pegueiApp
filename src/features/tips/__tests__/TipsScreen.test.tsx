import React from 'react';
import { Platform } from 'react-native';
import { render } from '@testing-library/react-native';
import { TipsScreen } from '../TipsScreen';

describe('TipsScreen', () => {
  it('renders every tip card', async () => {
    const { getByTestId } = await render(<TipsScreen />);

    expect(getByTestId('tip-app')).toBeTruthy();
    expect(getByTestId('tip-battery')).toBeTruthy();
    expect(getByTestId('tip-storage')).toBeTruthy();
  });

  it('warns about locking the screen on iPhone only', async () => {
    // TIPS is built at import time, on the default (ios) platform.
    expect(Platform.OS).toBe('ios');
    const { getByTestId } = await render(<TipsScreen />);

    expect(getByTestId('tip-ios-screen')).toBeTruthy();
  });
});
