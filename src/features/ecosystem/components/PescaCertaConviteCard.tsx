import React, { useEffect } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { styles } from './PescaCertaConviteCard.styles';

const CONVITE_TITLE = 'Sábado vai dar peixe?';
const CONVITE_BODY = 'Veja a nota de pesca de hoje e dos próximos dias para o seu rio, no Pesca Certa. É grátis.';
export const CONVITE_ANNOUNCEMENT = `${CONVITE_TITLE} ${CONVITE_BODY}`;

interface Props {
  visible: boolean;
  onAccept: () => void;
  onDismiss: () => void;
}

/**
 * Non-blocking post-save invite card pointing to Pesca Certa's fishing forecast.
 * Keeps camera controls underneath interactive; designed to sit above the
 * bottom camera bar without covering the shutter or status indicator.
 * Screen readers are notified via announceForAccessibility (no live region, so
 * Android TalkBack does not read the card twice).
 */
export function PescaCertaConviteCard({ visible, onAccept, onDismiss }: Props) {
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 520 || width > height;
  const stacked = fontScale > 1.3 && !compact;
  const maxCardHeight = Math.max(140, Math.floor(height * (compact ? 0.45 : 0.42)));

  useEffect(() => {
    if (visible) {
      AccessibilityInfo.announceForAccessibility(CONVITE_ANNOUNCEMENT);
    }
  }, [visible]);

  if (!visible) return null;

  return (
    <View style={[styles.wrapper, compact && styles.wrapperCompact]} testID="pesca-certa-convite-card">
      <View style={[styles.card, { maxHeight: maxCardHeight }]} testID="pesca-certa-convite-surface">
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled
          contentContainerStyle={compact ? styles.cardContentCompact : styles.cardContent}
        >
          <Text
            style={[styles.title, compact && styles.titleCompact]}
            accessibilityRole="header"
            maxFontSizeMultiplier={1.4}
          >
            {CONVITE_TITLE}
          </Text>
          <Text style={[styles.body, compact && styles.bodyCompact]} maxFontSizeMultiplier={1.6}>
            {CONVITE_BODY}
          </Text>
          <View style={[styles.actions, stacked && styles.actionsStacked]}>
            <Pressable
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel="Agora não, fechar convite do Pesca Certa"
              hitSlop={8}
              style={({ pressed }) => [styles.secondaryButton, pressed && styles.pressed]}
              testID="pesca-certa-convite-dismiss"
            >
              <Text style={styles.secondaryLabel} maxFontSizeMultiplier={1.3}>
                Agora não
              </Text>
            </Pressable>
            <Pressable
              onPress={onAccept}
              accessibilityRole="button"
              accessibilityLabel="Ver a nota no Pesca Certa"
              hitSlop={8}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
              testID="pesca-certa-convite-accept"
            >
              <Text style={styles.primaryLabel} maxFontSizeMultiplier={1.3}>
                Ver a nota
              </Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>
    </View>
  );
}
