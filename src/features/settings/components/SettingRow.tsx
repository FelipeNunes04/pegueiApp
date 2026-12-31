import React from 'react';
import { Pressable, Switch, Text, View, useWindowDimensions } from 'react-native';
import { colors } from '../../../shared/theme/colors';
import { styles } from '../SettingsScreen.styles';
import { ChevronRightIcon } from './ChevronRightIcon';

const SWITCH_TRACK = { false: 'rgba(242,245,245,0.25)', true: colors.accent };

interface SettingRowProps {
  title: string;
  helper?: string;
  helperTestID?: string;
  headerRight?: React.ReactNode;
  children?: React.ReactNode;
}

export function SettingRow({
  title,
  helper,
  helperTestID,
  headerRight,
  children,
}: SettingRowProps) {
  // With large fonts the title and its value fight for one line, so the value goes below.
  const stacked = useWindowDimensions().fontScale > 1.3;
  return (
    <View style={styles.row}>
      <View style={[styles.rowHeader, stacked && styles.rowHeaderStacked]}>
        <Text style={[styles.rowTitle, headerRight && !stacked ? styles.rowHeaderTitle : undefined]}>
          {title}
        </Text>
        {headerRight}
      </View>
      {helper ? (
        <Text style={styles.rowHelper} testID={helperTestID}>
          {helper}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

interface SettingSwitchRowProps {
  title: string;
  helper?: string;
  helperTestID?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  testID: string;
  footer?: React.ReactNode;
  /** Greyed out and not tappable, e.g. while another switch it depends on is off. */
  disabled?: boolean;
}

export function SettingSwitchRow({
  title,
  helper,
  helperTestID,
  value,
  onValueChange,
  testID,
  footer,
  disabled,
}: SettingSwitchRowProps) {
  return (
    <View style={[styles.row, disabled && styles.rowDisabled]}>
      <View style={styles.switchRow}>
        <View style={styles.rowTextColumn}>
          <Text style={styles.rowTitle}>{title}</Text>
          {helper ? (
            <Text style={styles.rowHelper} testID={helperTestID}>
              {helper}
            </Text>
          ) : null}
        </View>
        <Switch
          testID={testID}
          value={value}
          onValueChange={onValueChange}
          disabled={disabled}
          trackColor={SWITCH_TRACK}
          accessibilityLabel={title}
        />
      </View>
      {footer}
    </View>
  );
}

interface SettingLinkRowProps {
  title: string;
  helper?: string;
  helperTestID?: string;
  onPress: () => void;
  testID: string;
  accessibilityHint?: string;
  footer?: React.ReactNode;
}

export function SettingLinkRow({
  title,
  helper,
  helperTestID,
  onPress,
  testID,
  accessibilityHint,
  footer,
}: SettingLinkRowProps) {
  return (
    <View>
      <Pressable
        onPress={onPress}
        style={styles.linkRow}
        accessibilityRole="button"
        accessibilityHint={accessibilityHint}
        testID={testID}
      >
        <View style={styles.rowTextColumn}>
          <Text style={styles.rowTitle}>{title}</Text>
          {helper ? (
            <Text style={styles.rowHelper} testID={helperTestID}>
              {helper}
            </Text>
          ) : null}
        </View>
        <ChevronRightIcon />
      </Pressable>
      {footer}
    </View>
  );
}
