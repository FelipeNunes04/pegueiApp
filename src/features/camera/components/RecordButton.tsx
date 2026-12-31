import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useReduceMotion } from '../../../shared/hooks/useReduceMotion';
import { colors } from '../../../shared/theme/colors';
import type { RecordingPhase } from '../../../shared/types';
import { playSavedFeedback } from '../utils/recordingFeedback';
import { styles } from './RecordButton.styles';

interface Props {
  phase: RecordingPhase;
  onPress: () => void;
  disabled?: boolean;
  /**
   * True while pocket mode covers the screen: stops the JS-driven pulse
   * loop, invisible behind the black overlay.
   */
  paused?: boolean;
  /** recordingStore.savedCount: the "saved" check flashes when it grows, never after a failed save. */
  savedCount?: number;
}

const CONFIRM_FLASH_MS = 700;

/**
 * The buffer is always recording in the background (see
 * useCircularBuffer/CameraScreen) -- this button controls an explicit
 * manual recording on top of that: tap once to start (open-ended, no fixed
 * duration), tap again to stop and save. The saved clip concatenates the
 * pre-roll buffer with whatever was recorded between the two taps. Icon
 * states follow the universal record (idle) -> recording (pulsing square)
 * -> brief checkmark (saved) convention from native camera apps. The
 * recording clock lives in BufferIndicator, so nothing here changes size.
 */
export function RecordButton({
  phase,
  onPress,
  disabled,
  paused = false,
  savedCount = 0,
}: Props) {
  const isRecording = phase === 'recording';
  const isSaving = phase === 'saving';
  const isDisabled = Boolean(disabled) || isSaving;

  const pulse = useRef(new Animated.Value(1)).current;
  const reduceMotion = useReduceMotion();
  const [confirming, setConfirming] = useState(false);
  // A new recording or save always wins over the "saved" check.
  const showConfirm = confirming && !isRecording && !isSaving;
  const prevSavedCountRef = useRef(savedCount);

  const shouldAnimate = isRecording && !paused && !reduceMotion;

  useEffect(() => {
    if (!shouldAnimate) {
      pulse.setValue(1);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1.12,
          duration: 550,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 550,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [shouldAnimate, pulse]);

  useEffect(() => {
    const saved = savedCount > prevSavedCountRef.current;
    prevSavedCountRef.current = savedCount;
    if (!saved) return undefined;
    setConfirming(true);
    playSavedFeedback();
    const timeout = setTimeout(() => setConfirming(false), CONFIRM_FLASH_MS);
    return () => clearTimeout(timeout);
  }, [savedCount]);

  const accessibilityLabel = showConfirm
    ? 'Vídeo salvo'
    : isSaving
    ? 'Salvando o vídeo'
    : isRecording
    ? 'Parar gravação'
    : 'Iniciar gravação';
  const recordIconColor =
    disabled && !isRecording && !isSaving
      ? 'rgba(255,255,255,0.4)'
      : colors.error;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={!isRecording && !isSaving && !showConfirm ? 'O vídeo inclui os segundos antes do toque' : undefined}
      testID="record-button"
      onPress={onPress}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.button,
        pressed && !isDisabled && styles.pressed,
      ]}
    >
      <View style={styles.ring} />
      <View style={styles.iconWrapper}>
        {showConfirm ? (
          <Svg width={32} height={32} viewBox="0 0 24 24">
            <Path
              d="M4 12.5 L9.5 18 L20 6"
              stroke={colors.success}
              strokeWidth={3}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </Svg>
        ) : isSaving ? (
          <ActivityIndicator color="white" />
        ) : isRecording ? (
          <Animated.View
            style={[styles.recordingIcon, { transform: [{ scale: pulse }] }]}
          />
        ) : (
          <View
            style={[styles.recordIcon, { backgroundColor: recordIconColor }]}
          />
        )}
      </View>
    </Pressable>
  );
}
