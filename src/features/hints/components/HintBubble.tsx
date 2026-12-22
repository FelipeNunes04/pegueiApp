import React from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from 'react-native';
import { colors } from '../../../shared/theme/colors';
import { typography } from '../../../shared/theme/typography';

type Arrow = 'up-start' | 'up-center' | 'up-end' | 'down-start' | 'down-center' | 'none';

interface Props {
  text: string;
  onDismiss: () => void;
  /** Which edge the pointer is on and where, toward the control the hint is about. */
  arrow: Arrow;
  testID: string;
  /** Distance of the pointer from its edge, to line it up with a control that isn't the first/last one. */
  arrowInset?: number;
  style?: ViewStyle;
  /** Step of a sequence, e.g. "1 de 4" (the Settings tour). */
  step?: string;
  /** Main button text; "Entendi" by default ("Próxima" in a sequence). */
  actionLabel?: string;
  /** Shows a "Pular" button (leave a sequence). */
  onSkip?: () => void;
}

/**
 * One contextual hint. Inline, never a modal: the camera keeps working under
 * it, and it goes away only with "Entendi" or by using the feature (no timer:
 * it may be read in the sun, slowly). High contrast (accent on near-black) for
 * outdoor light. Screen readers get it from useHint's announcement, so the
 * bubble is not a live region (that would read it twice).
 */
export function HintBubble({ text, onDismiss, arrow, testID, arrowInset, style, step, actionLabel = 'Entendi', onSkip }: Props) {
  const { fontScale } = useWindowDimensions();
  // With large text the button goes under the text, which keeps the full width.
  const stacked = fontScale > 1.3;
  const up = arrow.startsWith('up');
  const down = arrow.startsWith('down');
  const edge = arrow.endsWith('start') ? 'start' : arrow.endsWith('end') ? 'end' : 'center';
  const align = [
    edge === 'start' ? styles.arrowStart : edge === 'end' ? styles.arrowEnd : styles.arrowCenter,
    arrowInset !== undefined && edge === 'start' ? { marginLeft: arrowInset } : null,
    arrowInset !== undefined && edge === 'end' ? { marginRight: arrowInset } : null,
  ];
  return (
    <View style={[styles.wrapper, style]} testID={testID}>
      {up && <View style={[styles.arrowUp, align]} />}
      <View style={[styles.bubble, (stacked || step !== undefined) && styles.bubbleStacked]}>
        {step !== undefined && (
          <Text style={styles.step} maxFontSizeMultiplier={1.3}>
            {step}
          </Text>
        )}
        <Text style={[styles.text, (stacked || step !== undefined) && styles.textStacked]} maxFontSizeMultiplier={1.6}>
          {text}
        </Text>
        <View style={styles.actions}>
        {onSkip && (
          <Pressable
            onPress={() => onSkip()}
            accessibilityRole="button"
            accessibilityLabel="Pular as dicas"
            hitSlop={8}
            style={styles.skip}
            testID={`${testID}-skip`}
          >
            <Text style={styles.skipLabel} maxFontSizeMultiplier={1.3}>
              Pular
            </Text>
          </Pressable>
        )}
        <Pressable
          // Never forwards the press event: useHint's dismiss takes an optional reason.
          onPress={() => onDismiss()}
          accessibilityRole="button"
          accessibilityLabel={actionLabel === 'Entendi' ? 'Entendi, fechar a dica' : actionLabel}
          hitSlop={8}
          style={styles.button}
          testID={`${testID}-dismiss`}
        >
          <Text style={styles.buttonLabel} maxFontSizeMultiplier={1.3}>
            {actionLabel}
          </Text>
        </Pressable>
        </View>
      </View>
      {down && <View style={[styles.arrowDown, align]} />}
    </View>
  );
}

const ARROW = 9;

const styles = StyleSheet.create({
  wrapper: {
    marginHorizontal: 16,
    marginVertical: 8,
    maxWidth: 440,
  },
  bubble: {
    backgroundColor: colors.surfaceDark,
    borderColor: colors.accent,
    borderWidth: 1.5,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  bubbleStacked: { flexDirection: 'column', alignItems: 'flex-end' },
  text: { ...typography.body, color: colors.textDark, flex: 1 },
  textStacked: { flex: 0, alignSelf: 'stretch' },
  step: { ...typography.caption, color: colors.accent, alignSelf: 'stretch' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  skip: { minHeight: 48, paddingHorizontal: 10, justifyContent: 'center' },
  skipLabel: { ...typography.bodyStrong, color: colors.textDark },
  button: {
    minHeight: 48,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonLabel: { ...typography.bodyStrong, color: colors.textLight },
  arrowUp: {
    width: 0,
    height: 0,
    borderLeftWidth: ARROW,
    borderRightWidth: ARROW,
    borderBottomWidth: ARROW,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderBottomColor: colors.accent,
  },
  arrowDown: {
    width: 0,
    height: 0,
    borderLeftWidth: ARROW,
    borderRightWidth: ARROW,
    borderTopWidth: ARROW,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
    borderTopColor: colors.accent,
  },
  arrowStart: { alignSelf: 'flex-start', marginLeft: 18 },
  arrowCenter: { alignSelf: 'center' },
  arrowEnd: { alignSelf: 'flex-end', marginRight: 18 },
});
