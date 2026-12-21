import { AppState, Platform, type AppStateStatus } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import {
  IOS_BACKGROUND_NOTICE,
  resetIosBackgroundNoticeForTests,
  useIosBackgroundNotice,
} from '../hooks/useIosBackgroundNotice';
import { useRecordingStore } from '../../../shared/store/recordingStore';

describe('useIosBackgroundNotice', () => {
  const originalOS = Platform.OS;
  let change: ((state: AppStateStatus) => void) | undefined;
  let spy: jest.SpyInstance;

  beforeEach(() => {
    resetIosBackgroundNoticeForTests();
    useRecordingStore.setState({ noticeMessage: null });
    change = undefined;
    spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, handler) => {
      change = handler as (state: AppStateStatus) => void;
      return { remove: jest.fn() } as never;
    });
  });
  afterEach(() => {
    spy.mockRestore();
    Platform.OS = originalOS;
  });

  const leaveAndReturn = () =>
    act(async () => {
      change?.('inactive');
      change?.('background');
      change?.('active');
    });
  const notice = () => useRecordingStore.getState().noticeMessage;

  it('explains once per session, on return', async () => {
    Platform.OS = 'ios';
    await renderHook(() => useIosBackgroundNotice(true));
    await leaveAndReturn();
    expect(notice()).toBe(IOS_BACKGROUND_NOTICE);

    useRecordingStore.setState({ noticeMessage: null });
    await leaveAndReturn();
    expect(notice()).toBeNull();
  });

  it('stays quiet for Control Center, a stopped camera, or a more important notice', async () => {
    Platform.OS = 'ios';
    const { rerender } = await renderHook(({ on }: { on: boolean }) => useIosBackgroundNotice(on), {
      initialProps: { on: true },
    });
    await act(async () => {
      change?.('inactive');
      change?.('active');
    });
    expect(notice()).toBeNull();

    useRecordingStore.setState({ noticeMessage: 'Gravação encerrada.' });
    await leaveAndReturn();
    expect(notice()).toBe('Gravação encerrada.');

    useRecordingStore.setState({ noticeMessage: null });
    await rerender({ on: false });
    await leaveAndReturn();
    expect(notice()).toBeNull();
  });

  it('does nothing on Android, which keeps recording', async () => {
    Platform.OS = 'android';
    await renderHook(() => useIosBackgroundNotice(true));
    expect(change).toBeUndefined();
  });
});
