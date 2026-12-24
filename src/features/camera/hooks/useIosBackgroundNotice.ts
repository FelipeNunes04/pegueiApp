import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { useRecordingStore } from '../../../shared/store/recordingStore';

export const IOS_BACKGROUND_NOTICE =
  'A gravação é interrompida se você bloquear a tela ou sair do app.';

let shownThisSession = false;

export function resetIosBackgroundNoticeForTests() {
  shownThisSession = false;
}

/**
 * iOS suspends the camera as soon as the screen locks or the app leaves the
 * front, which nobody expects from an app that "is always recording". Says so
 * once per app session, when the user comes back. `watching` = the camera was
 * running in front. Yields to a notice about a recording that was cut short.
 */
export function useIosBackgroundNotice(watching: boolean) {
  const watchingRef = useRef(watching);
  useEffect(() => {
    watchingRef.current = watching;
  }, [watching]);

  useEffect(() => {
    if (Platform.OS !== 'ios') return undefined;
    let cameraWasCut = false;
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {
        cameraWasCut = watchingRef.current;
      } else if (state === 'active' && cameraWasCut) {
        cameraWasCut = false;
        const { noticeMessage, setNotice } = useRecordingStore.getState();
        if (shownThisSession || noticeMessage) return;
        shownThisSession = true;
        setNotice(IOS_BACKGROUND_NOTICE);
      }
    });
    return () => subscription.remove();
  }, []);
}
