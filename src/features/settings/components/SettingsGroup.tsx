import React from 'react';
import { Text, View } from 'react-native';
import { styles } from '../SettingsScreen.styles';

interface SettingsGroupProps {
  title: string;
  children: React.ReactNode;
}

export function SettingsGroup({ title, children }: SettingsGroupProps) {
  const rows = React.Children.toArray(children);

  return (
    <View>
      <Text style={styles.groupTitle} accessibilityRole="header">{title}</Text>
      <View style={styles.groupCard}>
        {rows.map((row, index) => (
          <React.Fragment key={index}>
            {index > 0 && <View style={styles.separator} />}
            {row}
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}
