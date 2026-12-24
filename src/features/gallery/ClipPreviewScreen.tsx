import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Slider from '@react-native-community/slider';
import Video, { type VideoRef } from 'react-native-video';
import Share from 'react-native-share';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { DeleteConfirmModal } from '../../shared/components/DeleteConfirmModal';
import {
  BackArrowIcon,
  ExportIcon,
  PauseIcon,
  PlayIcon,
  ShareIcon,
  TrashIcon,
} from '../../shared/components/icons';
import { ScrimIconButton } from '../../shared/components/ScrimIconButton';
import { formatDuration } from '../../shared/utils/duration';
import { deleteClip } from '../../shared/utils/files';
import { track } from '../../analytics';
import { shareDestination } from './utils/shareDestination';
import { clipAgeDays, isFreshDiscard, playedSummary } from './utils/clipAnalytics';
import { useRecordingStore } from '../../shared/store/recordingStore';
import { shareMessage } from '../../config/remoteConfig';
import { colors } from '../../shared/theme/colors';
import type { RootStackParamList } from '../../shared/types';
import { CatchTagStrip } from '../catchTags/CatchTagStrip';
import { removeClipTags } from '../catchTags/catchTags';
import { styles } from './ClipPreviewScreen.styles';
import { markHintUsed, useHint } from '../hints/useHint';
import { useHintsStore } from '../hints/hintsStore';
import { HintBubble } from '../hints/components/HintBubble';
import { PREVIEW_EXPORT_HINT, PREVIEW_TAG_HINT } from '../hints/hintCopy';

type Props = NativeStackScreenProps<RootStackParamList, 'ClipPreview'>;

function toFilePath(path: string): string {
  return path.startsWith('file://') ? path : `file://${path}`;
}

/** Full-screen video player for a single saved clip: play/pause, draggable seek bar, and the share/delete actions. */
/** Lines the export hint's pointer up with the export button (first of the three on the right). */
const HINT_EXPORT_ARROW_INSET = 107;

const markTagHintUsed = () => markHintUsed('preview_tag');

export function ClipPreviewScreen({ route, navigation }: Props) {
  const { clipId } = route.params;
  const clip = useRecordingStore(s => s.clips.find(c => c.id === clipId));
  const removeClip = useRecordingStore(s => s.removeClip);

  const videoRef = useRef<VideoRef>(null);
  const [paused, setPaused] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [pendingDelete, setPendingDelete] = useState(false);
  // For video_played, sent once when the screen closes.
  const watchedRef = useRef(0);
  const durationRef = useRef(0);
  const endedRef = useRef(false);
  // Deleting the clip empties it in the store, which also fires the bail-out
  // effect below: both paths go through leave() so the screen pops only once
  // (a second goBack would also close the Gallery).
  const leftRef = useRef(false);
  // A second tap on "Excluir" before the file is gone must not delete twice.
  const deletingRef = useRef(false);
  const leave = useCallback(() => {
    if (leftRef.current) return;
    leftRef.current = true;
    navigation.goBack();
  }, [navigation]);

  useEffect(
    () => () => {
      if (watchedRef.current > 0 || endedRef.current) {
        track('video_played', playedSummary(watchedRef.current, durationRef.current, endedRef.current));
      }
    },
    [],
  );

  // The clip can disappear from the store mid-view (e.g. deleted from
  // another instance of the gallery) -- bail out to Gallery rather than
  // rendering a player with no source.
  useEffect(() => {
    if (!clip) {
      leave();
    }
  }, [clip, leave]);

  const togglePlayback = useCallback(() => setPaused(prev => !prev), []);

  const handleShare = useCallback(() => {
    if (!clip) return;
    track('share_sheet_opened', { formato: 'original', marca_dagua: false, overlay: false });
    const message = shareMessage();
    Share.open({ url: toFilePath(clip.path), type: 'video/mp4', failOnCancel: false, ...(message && { message }) })
      .then(result =>
        track('video_shared', {
          destino: shareDestination(result),
          quantidade: 1,
          formato: 'original',
          marca_dagua: false,
          sponsor_id: '',
        }),
      )
      .catch(() => undefined);
  }, [clip]);

  const confirmDelete = useCallback(async () => {
    if (!clip || deletingRef.current) return;
    deletingRef.current = true;
    setPendingDelete(false);
    try {
      await deleteClip(clip.path);
    } catch {
      deletingRef.current = false;
      Alert.alert('Não foi possível apagar o vídeo', 'Tente de novo daqui a pouco.');
      return;
    }
    removeClip(clip.id);
    removeClipTags([clip.id]);
    track('clip_deleted', { count: 1 });
    track('video_deleted', { idade_dias: clipAgeDays(clip.createdAt) });
    if (isFreshDiscard(clip.createdAt)) track('capture_discarded', { motivo: 'excluido_na_previa' });
    leave();
  }, [clip, removeClip, leave]);

  // Tagging first (the 1.5.0 feature), exporting on a later visit: one per session here.
  const tagHintSeen = useHintsStore(s => Boolean(s.seen.preview_tag));
  const tagHint = useHint('preview_tag', 'preview', Boolean(clip) && !pendingDelete, PREVIEW_TAG_HINT);
  const exportHint = useHint(
    'preview_export',
    'preview',
    Boolean(clip) && !pendingDelete && tagHintSeen && !tagHint.visible,
    PREVIEW_EXPORT_HINT,
  );

  if (!clip) {
    return <View style={styles.container} testID="clip-preview-screen" />;
  }

  return (
    <View style={styles.container} testID="clip-preview-screen">
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={togglePlayback}
        accessibilityRole="button"
        accessibilityLabel={paused ? 'Reproduzir vídeo' : 'Pausar vídeo'}
      >
        <Video
          ref={videoRef}
          source={{ uri: toFilePath(clip.path) }}
          style={StyleSheet.absoluteFill}
          resizeMode="contain"
          paused={paused}
          onLoad={e => {
            setDuration(e.duration);
            durationRef.current = e.duration;
          }}
          onProgress={e => {
            if (!isSeeking) setCurrentTime(e.currentTime);
            if (e.currentTime > watchedRef.current) watchedRef.current = e.currentTime;
          }}
          onEnd={() => {
            endedRef.current = true;
            setPaused(true);
          }}
        />
        {paused && (
          <View style={styles.centerPlayButton} pointerEvents="none">
            <PlayIcon size={48} />
          </View>
        )}
      </Pressable>

      <SafeAreaView
        edges={['top']}
        style={styles.topBar}
        pointerEvents="box-none"
      >
        <ScrimIconButton
          onPress={leave}
          accessibilityLabel="Voltar"
          testID="preview-back"
        >
          <BackArrowIcon />
        </ScrimIconButton>
        <View style={styles.topActions}>
          <ScrimIconButton
            onPress={() => {
              setPaused(true);
              markHintUsed('preview_export');
              navigation.navigate('ExportClip', { clipId });
            }}
            accessibilityLabel="Exportar para redes sociais"
            testID="preview-export"
          >
            <ExportIcon />
          </ScrimIconButton>
          <ScrimIconButton
            onPress={handleShare}
            accessibilityLabel="Compartilhar"
            testID="preview-share"
          >
            <ShareIcon />
          </ScrimIconButton>
          <ScrimIconButton
            onPress={() => setPendingDelete(true)}
            accessibilityLabel="Apagar"
            testID="preview-delete"
          >
            <TrashIcon color={colors.textLight} />
          </ScrimIconButton>
        </View>
      </SafeAreaView>

      {exportHint.visible && (
        <SafeAreaView edges={['top']} style={styles.hintTop} pointerEvents="box-none">
          <HintBubble
            text={PREVIEW_EXPORT_HINT}
            onDismiss={exportHint.dismiss}
            arrow="up-end"
            arrowInset={HINT_EXPORT_ARROW_INSET}
            testID="hint-preview-export"
          />
        </SafeAreaView>
      )}

      <SafeAreaView
        edges={['bottom']}
        style={styles.bottomBar}
        pointerEvents="box-none"
      >
        {tagHint.visible && (
          <HintBubble text={PREVIEW_TAG_HINT} onDismiss={tagHint.dismiss} arrow="down-center" testID="hint-preview-tag" />
        )}
        <CatchTagStrip key={clip.id} clipId={clip.id} onPick={markTagHintUsed} />
        <View style={styles.controlsRow}>
        <Pressable
          onPress={togglePlayback}
          accessibilityRole="button"
          accessibilityLabel={paused ? 'Reproduzir' : 'Pausar'}
          testID="preview-play-pause"
          hitSlop={12}
          style={styles.playPauseButton}
        >
          {paused ? <PlayIcon size={22} /> : <PauseIcon size={22} />}
        </Pressable>
        <Text style={styles.time}>{formatDuration(currentTime)}</Text>
        <Slider
          testID="preview-seek-slider"
          accessibilityLabel="Posição do vídeo"
          style={styles.slider}
          minimumValue={0}
          maximumValue={Math.max(duration, 0.1)}
          value={currentTime}
          onSlidingStart={() => setIsSeeking(true)}
          onSlidingComplete={value => {
            setIsSeeking(false);
            setCurrentTime(value);
            videoRef.current?.seek(value);
          }}
          minimumTrackTintColor={colors.accent}
        />
        <Text style={styles.time}>{formatDuration(duration)}</Text>
        </View>
      </SafeAreaView>

      <DeleteConfirmModal
        visible={pendingDelete}
        count={1}
        onCancel={() => setPendingDelete(false)}
        onConfirm={confirmDelete}
      />
    </View>
  );
}
