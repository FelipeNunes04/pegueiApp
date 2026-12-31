import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useRecordingStore } from '../../shared/store/recordingStore';
import { colors } from '../../shared/theme/colors';
import type { RootStackParamList } from '../../shared/types';
import { getConfigString, getSponsorConfig, safeHttpsUrl } from '../../config/remoteConfig';
import { track } from '../../analytics';
import { isPescaCertaCtaEnabled, sendCatchToPescaCerta } from '../ecosystem/pescaCerta';
import { COMMON_SPECIES, exportClip, formatWeight, shareExported } from './exportClip';
import { isVideoExportAvailable } from './native/VideoExportModule';
import { styles } from './ExportScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'ExportClip'>;

const SWITCH_TRACK = { false: colors.surfaceDark, true: colors.accent };

/**
 * Export a saved clip for social media: vertical 9:16 and an optional
 * species/weight caption. When a sponsorship is active (Remote Config), its
 * watermark is added and the screen says so.
 */
export function ExportScreen({ route }: Props) {
  const clip = useRecordingStore(s => s.clips.find(c => c.id === route.params.clipId));
  const sponsor = useMemo(() => getSponsorConfig(), []);
  const { fontScale } = useWindowDimensions();
  const footerInScroll = fontScale > 1.3;
  const [portrait, setPortrait] = useState(true);
  const [species, setSpecies] = useState('');
  const [weight, setWeight] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const weightInvalid = weight.trim() !== '' && formatWeight(weight) === '';
  const available = isVideoExportAvailable();
  const showPescaCerta = useMemo(() => isPescaCertaCtaEnabled(), []);
  const sponsorLink = useMemo(() => safeHttpsUrl(getConfigString('sponsor_link_url')), []);
  const showSponsorNote = sponsor.watermarkEnabled && sponsor.watermarkAssetUrl !== '';

  useEffect(() => {
    if (showPescaCerta) track('pesca_certa_cta_viewed', { contexto: 'export' });
  }, [showPescaCerta]);

  const handlePescaCerta = () => {
    if (!clip) return;
    track('pesca_certa_cta_clicked', { contexto: 'export' });
    sendCatchToPescaCerta(species, clip.createdAt)
      .then(outcome => {
        if (outcome === 'falhou') setError('Não foi possível abrir o Pesca Certa.');
      })
      .catch(() => undefined);
  };

  const handleSponsorPress = () => {
    if (!sponsorLink) return;
    track('sponsor_clicked', { sponsor_id: sponsor.sponsorId, posicao: sponsor.sponsorPosition });
    Linking.openURL(sponsorLink).catch(() => undefined);
  };

  const handleExport = async () => {
    if (!clip || busy) return;
    setBusy(true);
    setError(null);
    try {
      const outcome = await exportClip({ clipPath: clip.path, portrait9x16: portrait, species, weight });
      await shareExported(outcome.result.path, {
        formato: outcome.formato,
        marcaDagua: outcome.withWatermark,
        overlay: outcome.withCaption,
        sponsorId: outcome.sponsorId,
      });
    } catch {
      setError('Não foi possível exportar o vídeo. Tente de novo.');
    } finally {
      setBusy(false);
    }
  };

  // With large fonts a fixed footer covers most of the form, so the buttons scroll with it.
  const footer = (
        <View style={styles.footer}>
          <Pressable
            testID="export-submit"
            accessibilityRole="button"
            accessibilityState={{ disabled: !clip || busy || !available || weightInvalid, busy }}
            disabled={!clip || busy || !available || weightInvalid}
            onPress={handleExport}
            style={[styles.button, (!clip || busy || !available || weightInvalid) && styles.buttonDisabled]}
          >
            {busy && <ActivityIndicator color={colors.textLight} />}
            <Text style={styles.buttonLabel}>{busy ? 'Exportando…' : 'Exportar e compartilhar'}</Text>
          </Pressable>
          {showPescaCerta && (
            <Pressable
              testID="export-pesca-certa"
              accessibilityRole="button"
              disabled={!clip}
              onPress={handlePescaCerta}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonLabel}>Registrar no diário do Pesca Certa</Text>
            </Pressable>
          )}
        </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={['bottom']} testID="export-screen">
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.hint}>
          Gera uma cópia pronta para Reels, TikTok e Status. O vídeo original fica como está.
        </Text>

        <Text style={styles.section} accessibilityRole="header">Formato</Text>
        <View style={styles.switchRow}>
          <Text style={styles.switchLabel}>Vertical 9:16</Text>
          <Switch
            testID="export-portrait-switch"
            value={portrait}
            onValueChange={setPortrait}
            trackColor={SWITCH_TRACK}
            accessibilityLabel="Vertical 9:16"
          />
        </View>

        <Text style={styles.section} accessibilityRole="header">Peixe e peso (opcional)</Text>
        <Text style={styles.hint}>Espécie e peso aparecem no canto do vídeo.</Text>
        <View style={styles.row}>
          {COMMON_SPECIES.map(name => (
            <Text
              key={name}
              testID={`export-species-${name}`}
              onPress={() => setSpecies(current => (current === name ? '' : name))}
              accessibilityRole="button"
              accessibilityState={{ selected: species === name }}
              style={[styles.pill, species === name && styles.pillActive]}
            >
              {name}
            </Text>
          ))}
        </View>
        <TextInput
          testID="export-species-input"
          accessibilityLabel="Nome da espécie"
          style={styles.input}
          value={species}
          onChangeText={setSpecies}
          placeholder="Outra espécie"
          placeholderTextColor="rgba(242,245,245,0.55)"
          maxLength={40}
          autoCapitalize="words"
        />
        <TextInput
          testID="export-weight-input"
          accessibilityLabel="Peso em quilos"
          style={styles.input}
          value={weight}
          onChangeText={setWeight}
          placeholder="Peso em kg (ex.: 2,4)"
          placeholderTextColor="rgba(242,245,245,0.55)"
          keyboardType="decimal-pad"
          maxLength={8}
        />
        {weightInvalid && <Text style={styles.error}>Peso inválido: use só números, como 2,4.</Text>}

        {showSponsorNote && (
          <Text
            style={styles.sponsorNote}
            testID="export-sponsor-note"
            onPress={sponsorLink ? handleSponsorPress : undefined}
            accessibilityRole={sponsorLink ? 'link' : undefined}
          >
            Este vídeo sai com a marca do patrocinador do Peguei.
            {sponsorLink ? ' Conheça o patrocinador.' : ''}
          </Text>
        )}
        {!available && <Text style={styles.error}>Atualize o app para exportar vídeos.</Text>}
        {error && <Text style={styles.error}>{error}</Text>}
        {footerInScroll && footer}
      </ScrollView>

      {!footerInScroll && footer}
    </SafeAreaView>
  );
}
