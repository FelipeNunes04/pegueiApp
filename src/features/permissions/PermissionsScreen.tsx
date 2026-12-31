import React from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { usePermissions } from './hooks/usePermissions';
import type {
  PermissionKey,
  PermissionStatus,
  RootStackParamList,
} from '../../shared/types';
import { PermissionActionButton } from './components/PermissionActionButton';
import { BatteryOptimizationCard } from './components/BatteryOptimizationCard';
import { styles } from './PermissionsScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Permissions'>;

const EXPLANATIONS: Record<
  PermissionKey,
  { title: string; description: string }
> = {
  camera: {
    title: 'Câmera',
    description:
      'Para mostrar a imagem ao vivo e guardar os últimos segundos de vídeo.',
  },
  microphone: {
    title: 'Microfone',
    description: 'Para gravar o som dos vídeos e, se você ligar, ouvir o comando "Peguei!".',
  },
};

// PermissionStatus values are internal state, not copy -- translate before
// showing them, or a Portuguese screen ends up displaying "Status: denied".
const STATUS_LABEL: Record<PermissionStatus, string> = {
  granted: 'Permitida',
  blocked: 'Bloqueada nas configurações do sistema',
  denied: 'Ainda não permitida',
  unknown: 'Verificando…',
};

const ORDER: PermissionKey[] = ['camera', 'microphone'];

export function PermissionsScreen({ navigation }: Props) {
  const { statuses, requestPermission, allGranted } = usePermissions();

  React.useEffect(() => {
    if (allGranted) {
      navigation.replace('Camera');
    }
  }, [allGranted, navigation]);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      testID="permissions-screen"
    >
      <Text style={styles.title} accessibilityRole="header">Antes de começar</Text>
      <Text style={styles.subtitle}>
        O Peguei precisa de duas permissões. Explicamos cada uma antes de pedir.
      </Text>
      {ORDER.map(key => (
        <View key={key} style={styles.card} testID={`permission-card-${key}`}>
          <Text style={styles.cardTitle} accessibilityRole="header">{EXPLANATIONS[key].title}</Text>
          <Text style={styles.cardDescription}>
            {EXPLANATIONS[key].description}
          </Text>
          <Text style={styles.status}>{STATUS_LABEL[statuses[key]]}</Text>
          <PermissionActionButton
            testID={`permission-action-${key}`}
            label="Permitir"
            disabledLabel="Permitida ✓"
            onPress={() => requestPermission(key)}
            disabled={statuses[key] === 'granted'}
          />
        </View>
      ))}
      {/* Android only (renders nothing elsewhere) and never part of
          allGranted -- a recommendation, not a requirement. */}
      <BatteryOptimizationCard />
      {!allGranted && (
        <Text style={styles.hint}>
          {Platform.OS === 'android'
            ? 'Se você negou alguma permissão, abra Configurações > Apps > Peguei > Permissões e ative Câmera e Microfone.'
            : 'Se você negou alguma permissão, abra Ajustes > Peguei e ative Câmera e Microfone.'}
        </Text>
      )}
    </ScrollView>
  );
}
