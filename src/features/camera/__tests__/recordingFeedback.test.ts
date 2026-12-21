import { Vibration } from 'react-native';
import { playStartFeedback, playStopFeedback } from '../utils/recordingFeedback';
import { CircularBufferModule } from '../native/CircularBufferModule';
import { DEFAULT_SETTINGS, useSettingsStore } from '../../settings/store/settingsStore';

jest.mock('../native/CircularBufferModule', () => ({
  CircularBufferModule: {
    setBeepVolume: jest.fn(),
    playRecordingStartSound: jest.fn(),
    playRecordingStopSound: jest.fn(),
  },
}));

const native = CircularBufferModule as jest.Mocked<typeof CircularBufferModule>;

describe('recording feedback', () => {
  let vibrate: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    vibrate = jest.spyOn(Vibration, 'vibrate').mockImplementation(() => undefined);
    useSettingsStore.setState(DEFAULT_SETTINGS);
  });
  afterEach(() => vibrate.mockRestore());

  it('sets the level before the beep', () => {
    useSettingsStore.setState({ beepVolume: 'high' });
    playStartFeedback();
    expect(native.setBeepVolume).toHaveBeenCalledWith('high');
    expect(native.setBeepVolume.mock.invocationCallOrder[0]).toBeLessThan(
      native.playRecordingStartSound.mock.invocationCallOrder[0],
    );
  });

  it('"Sem som" keeps the vibration', () => {
    useSettingsStore.setState({ beepVolume: 'off' });
    playStartFeedback();
    playStopFeedback();
    expect(native.playRecordingStartSound).not.toHaveBeenCalled();
    expect(native.playRecordingStopSound).not.toHaveBeenCalled();
    expect(vibrate).toHaveBeenCalledTimes(2);
  });

  it('never throws', () => {
    native.playRecordingStartSound.mockImplementationOnce(() => {
      throw new Error('not linked');
    });
    expect(playStartFeedback).not.toThrow();
  });
});
