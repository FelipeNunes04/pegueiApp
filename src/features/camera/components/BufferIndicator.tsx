import React, { useEffect, useRef } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { MicIcon } from '../../../shared/components/icons';
import { useReduceMotion } from '../../../shared/hooks/useReduceMotion';
import { colors } from '../../../shared/theme/colors';
import type { BufferHealth, RecordingPhase } from '../../../shared/types';
import { useElapsedTime } from '../hooks/useElapsedTime';
import type { VoiceStatus } from '../hooks/useVoiceCommand';
import { describeBuffer, visibleHealthLabel, type BadgeMark } from '../utils/bufferStatus';
import { styles } from './BufferIndicator.styles';

interface Props {
  phase: RecordingPhase;
  bufferSeconds: number;
  /** Whether native already holds the whole window; null = unknown. */
  bufferFull?: boolean | null;
  /** Native pipeline health (CircularBufferHealth). Defaults to healthy. */
  health?: BufferHealth;
  /** The wake word engine; 'off' hides the line. */
  voice?: VoiceStatus;
  /**
   * True while pocket mode covers the screen -- the pulse is a JS-driven
   * Animated.loop, and keeping it (and the recording clock) ticking behind a
   * black overlay would spend battery on frames nobody sees.
   */
  paused?: boolean;
}

const MARK_COLOR: Record<BadgeMark, string> = {
  filling: colors.accent,
  ready: colors.success,
  recording: colors.error,
  busy: colors.accent,
  warning: colors.accent,
  problem: colors.error,
  stopped: 'rgba(242,245,245,0.6)',
};

/** Spoken only: on screen the voice command is just the mic icon. */
function voiceLine(voice: VoiceStatus, phase: RecordingPhase, health: BufferHealth): string | null {
  if (phase !== 'buffering' && phase !== 'recording') return null;
  if (voice === 'error') return 'Voz indisponível';
  if (voice !== 'listening' || health === 'interrupted' || health === 'recovering') return null;
  return phase === 'recording' ? '"Peguei!" para parar' : 'Diga "Peguei!"';
}

/**
 * Compact top-left status badge: "Guardando" with an amber dot until the
 * configured seconds are all held, then "Pronto · N s"; the recording clock
 * with "+N s antes do toque"; and whether "Peguei!" is being heard.
 */
export function BufferIndicator({
  phase,
  bufferSeconds,
  bufferFull = null,
  health = 'healthy',
  voice = 'off',
  paused = false,
}: Props) {
  const pulse = useRef(new Animated.Value(1)).current;
  const reduceMotion = useReduceMotion();
  const elapsedMs = useElapsedTime(phase === 'recording', paused);
  const badge = describeBuffer({ phase, health, bufferSeconds, bufferFull, elapsedMs });
  const voiceText = voiceLine(voice, phase, health);

  // Pulsing means "all good, frames are flowing" -- so it also stops while
  // the pipeline reports anything but healthy, or when Reduce Motion is on.
  const shouldPulse = phase === 'buffering' && !paused && !reduceMotion && visibleHealthLabel(phase, health) === null;

  useEffect(() => {
    if (!shouldPulse) {
      pulse.setValue(1);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1.25,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [shouldPulse, pulse]);

  const color = MARK_COLOR[badge.mark];
  const markStyle =
    badge.mark === 'warning' || badge.mark === 'problem'
      ? [styles.triangle, { borderBottomColor: color }]
      : [styles.dot, badge.mark === 'recording' && styles.square, { backgroundColor: color }];

  return (
    <View
      style={styles.container}
      testID="buffer-indicator"
      accessible
      accessibilityLabel={voiceText ? `${badge.spoken}. ${voiceText}` : badge.spoken}
    >
      <Animated.View style={[markStyle, { transform: [{ scale: pulse }] }]} testID="buffer-indicator-ring" />
      <View>
        <View style={styles.line}>
          {badge.title !== null && (
            <Text style={[styles.label, phase === 'recording' && styles.clock]} testID="buffer-indicator-title">
              {badge.title}
            </Text>
          )}
          {voiceText !== null && (
            <View style={styles.line} testID="voice-status">
              <MicIcon
                size={18}
                color={voice === 'error' ? colors.accentAlt : colors.textDark}
                crossed={voice === 'error'}
              />
              {voice === 'error' && <Text style={styles.voiceError}>Sem voz</Text>}
            </View>
          )}
        </View>
        {badge.detail !== null && (
          <Text style={styles.subLabel} testID="buffer-indicator-sublabel">
            {badge.detail}
          </Text>
        )}
      </View>
    </View>
  );
}
