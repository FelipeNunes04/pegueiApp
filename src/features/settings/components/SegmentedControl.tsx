import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { styles } from '../SettingsScreen.styles';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  testID: string;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

interface SegmentedControlProps<T extends string | number> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  role?: 'button' | 'radio';
  groupAccessibilityRole?: 'radiogroup';
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  role = 'button',
  groupAccessibilityRole,
}: SegmentedControlProps<T>) {
  return (
    <View style={styles.segmentedTrack} accessibilityRole={groupAccessibilityRole}>
      {options.map(option => {
        const active = option.value === value;
        const disabled = Boolean(option.disabled);
        const accessibilityState =
          role === 'radio'
            ? { checked: active, ...(option.disabled !== undefined ? { disabled } : {}) }
            : { selected: active, ...(option.disabled !== undefined ? { disabled } : {}) };

        return (
          <Pressable
            key={String(option.value)}
            testID={option.testID}
            onPress={disabled ? undefined : () => onChange(option.value)}
            disabled={disabled}
            accessibilityRole={role}
            accessibilityLabel={option.accessibilityLabel}
            accessibilityHint={option.accessibilityHint}
            accessibilityState={accessibilityState}
            style={[
              styles.segment,
              active && styles.segmentActive,
              disabled && styles.segmentDisabled,
            ]}
          >
            <Text
              style={[styles.segmentLabel, active && styles.segmentLabelActive]}
              numberOfLines={1}
              // Android ignores adjustsFontSizeToFit and would cut the word instead.
              maxFontSizeMultiplier={1.2}
              adjustsFontSizeToFit
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
