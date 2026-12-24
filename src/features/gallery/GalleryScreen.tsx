import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Share from 'react-native-share';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ClipGridThumbnail } from './components/ClipGridThumbnail';
import { GalleryEmptyState } from './components/GalleryEmptyState';
import { SelectionToolbar } from './components/SelectionToolbar';
import { DeleteConfirmModal } from '../../shared/components/DeleteConfirmModal';
import {
  buildGalleryListItems,
  type GalleryListItem,
} from './utils/dateGroups';
import { deleteClip, listSavedClips } from '../../shared/utils/files';
import { removeClipTags } from '../catchTags/catchTags';
import { setUserProperties, track } from '../../analytics';
import { videosBucket } from '../../analytics/deviceStatus';
import { clipAgeDays } from './utils/clipAnalytics';
import { shareDestination } from './utils/shareDestination';
import { shareMessage } from '../../config/remoteConfig';
import { maybePromptReview } from '../review/reviewPrompt';
import { useRecordingStore } from '../../shared/store/recordingStore';
import type { RootStackParamList, SavedClip } from '../../shared/types';
import { styles } from './GalleryScreen.styles';
import { markHintUsed, useHint } from '../hints/useHint';
import { HintBubble } from '../hints/components/HintBubble';
import { GALLERY_MULTISELECT_HINT } from '../hints/hintCopy';

type Props = NativeStackScreenProps<RootStackParamList, 'Gallery'>;

const WIDE_LAYOUT_BREAKPOINT = 700;

function toFilePath(clip: SavedClip): string {
  return clip.path.startsWith('file://') ? clip.path : `file://${clip.path}`;
}

// Defined outside GalleryScreen (rather than inline in the headerLeft
// factory) so react-navigation's header doesn't see a new component type on
// every render -- that would remount the button on every state change.
function SelectionCancelButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      testID="selection-cancel"
      onPress={onPress}
      hitSlop={12}
    >
      <Text style={styles.headerAction}>Cancelar</Text>
    </Pressable>
  );
}

export function GalleryScreen({ navigation }: Props) {
  const clips = useRecordingStore(s => s.clips);
  const setClips = useRecordingStore(s => s.setClips);
  const removeClip = useRecordingStore(s => s.removeClip);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [pendingDeleteIds, setPendingDeleteIds] = useState<string[] | null>(
    null,
  );
  const { width } = useWindowDimensions();

  // Opening the gallery is a calm moment (not mid-catch) to ask for a review.
  useEffect(() => {
    maybePromptReview().catch(() => undefined);
  }, []);

  const selectionMode = selectedIds.size > 0;
  const numColumns = width >= WIDE_LAYOUT_BREAKPOINT ? 3 : 2;
  const cellSize = Math.floor(width / numColumns) - 2;

  const openedLoggedRef = useRef(false);
  // A second tap on "Excluir" before the files are gone must not delete twice.
  const deletingRef = useRef(false);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const found = await listSavedClips();
      setClips(found);
      if (!openedLoggedRef.current) {
        openedLoggedRef.current = true;
        track('gallery_opened', { total_videos: found.length });
        setUserProperties({ videos_saved_bucket: videosBucket(found.length) });
      }
    } catch {
      // An unreadable clips folder (readDir/exists/mkdir failing) must not
      // surface as an unhandled rejection -- both callers (mount effect and
      // pull-to-refresh) fire-and-forget this. Keeping whatever list is
      // already shown is the least surprising outcome; with nothing loaded
      // yet, that's the empty state.
    } finally {
      setLoading(false);
    }
  }, [setClips]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const exitSelectionMode = useCallback(() => setSelectedIds(new Set()), []);
  const renderSelectionCancelButton = useCallback(
    () => <SelectionCancelButton onPress={exitSelectionMode} />,
    [exitSelectionMode],
  );

  useLayoutEffect(() => {
    if (selectionMode) {
      navigation.setOptions({
        title:
          selectedIds.size === 1
            ? '1 selecionado'
            : `${selectedIds.size} selecionados`,
        headerLeft: renderSelectionCancelButton,
      });
    } else {
      navigation.setOptions({ title: 'Galeria', headerLeft: undefined });
    }
  }, [
    navigation,
    selectionMode,
    selectedIds.size,
    renderSelectionCancelButton,
  ]);

  const handleLongPress = useCallback((clip: SavedClip) => {
    markHintUsed('gallery_multiselect');
    setSelectedIds(prev => new Set(prev).add(clip.id));
  }, []);

  const handlePress = useCallback(
    (clip: SavedClip) => {
      if (selectionMode) {
        setSelectedIds(prev => {
          const next = new Set(prev);
          if (next.has(clip.id)) {
            next.delete(clip.id);
          } else {
            next.add(clip.id);
          }
          return next;
        });
        return;
      }
      navigation.navigate('ClipPreview', { clipId: clip.id });
    },
    [selectionMode, navigation],
  );

  const selectedClips = useMemo(
    () => clips.filter(c => selectedIds.has(c.id)),
    [clips, selectedIds],
  );

  const handleShareSelected = useCallback(() => {
    const count = selectedClips.length;
    const message = shareMessage();
    const share =
      count === 1
        ? Share.open({ url: toFilePath(selectedClips[0]), type: 'video/mp4', failOnCancel: false, ...(message && { message }) })
        : Share.open({ urls: selectedClips.map(toFilePath), failOnCancel: false, ...(message && { message }) });
    track('share_sheet_opened', { formato: 'original', marca_dagua: false, overlay: false });
    share
      .then(result =>
        track('video_shared', {
          destino: shareDestination(result),
          quantidade: count,
          formato: 'original',
          marca_dagua: false,
          sponsor_id: '',
        }),
      )
      .catch(() => undefined);
  }, [selectedClips]);

  const handleDeleteSelected = useCallback(() => {
    setPendingDeleteIds(Array.from(selectedIds));
  }, [selectedIds]);

  const confirmDelete = useCallback(async () => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    const ids = pendingDeleteIds ?? [];
    setPendingDeleteIds(null);
    const toDelete = clips.filter(c => ids.includes(c.id));
    const results = await Promise.allSettled(toDelete.map(c => deleteClip(c.path)));
    // Only clips whose file is gone leave the list; the rest stay selected.
    const deleted = toDelete.filter((_, i) => results[i].status === 'fulfilled');
    const failed = toDelete.filter((_, i) => results[i].status === 'rejected');
    const deletedIds = deleted.map(c => c.id);
    deletedIds.forEach(id => removeClip(id));
    removeClipTags(deletedIds);
    if (deleted.length > 0) {
      track('clip_deleted', { count: deleted.length });
      const now = Date.now();
      deleted.forEach(c => track('video_deleted', { idade_dias: clipAgeDays(c.createdAt, now) }));
    }
    setSelectedIds(new Set(failed.map(c => c.id)));
    deletingRef.current = false;
    if (failed.length > 0) {
      Alert.alert(
        failed.length === 1 ? 'Não foi possível apagar 1 vídeo' : `Não foi possível apagar ${failed.length} vídeos`,
        'Tente de novo daqui a pouco.',
      );
    }
  }, [pendingDeleteIds, clips, removeClip]);

  const listItems = useMemo(
    () => buildGalleryListItems(clips, numColumns),
    [clips, numColumns],
  );

  const renderItem = useCallback(
    ({ item }: { item: GalleryListItem }) => {
      if (item.type === 'header') {
        return <Text style={styles.sectionHeader}>{item.title}</Text>;
      }
      return (
        <View style={styles.row}>
          {item.clips.map(clip => (
            <ClipGridThumbnail
              key={clip.id}
              clip={clip}
              size={cellSize}
              selectionMode={selectionMode}
              selected={selectedIds.has(clip.id)}
              onPress={handlePress}
              onLongPress={handleLongPress}
            />
          ))}
        </View>
      );
    },
    [cellSize, selectionMode, selectedIds, handlePress, handleLongPress],
  );

  const multiselectHint = useHint(
    'gallery_multiselect',
    'gallery',
    !loading && clips.length >= 2 && !selectionMode && pendingDeleteIds === null,
    GALLERY_MULTISELECT_HINT,
  );

  return (
    <View style={styles.container} testID="gallery-screen">
      {multiselectHint.visible && (
        <HintBubble
          text={GALLERY_MULTISELECT_HINT}
          onDismiss={multiselectHint.dismiss}
          arrow="down-start"
          testID="hint-gallery-multiselect"
        />
      )}
      {!loading && clips.length === 0 ? (
        <GalleryEmptyState
          // popTo, not navigate: navigate would push a second camera screen on
          // top of the one already open, and both would handle the recording.
          onBackToCamera={() => navigation.popTo('Camera')}
        />
      ) : (
        <FlatList
          data={listItems}
          keyExtractor={item => item.key}
          renderItem={renderItem}
          onRefresh={refresh}
          refreshing={loading}
          // Rows/headers are pre-chunked in buildGalleryListItems rather
          // than using FlatList's own `numColumns`, since numColumns can't
          // mix full-width date headers with a fixed-column grid in the
          // same list -- see the comment there. This still gets the same
          // virtualization (only visible rows are mounted).
          removeClippedSubviews
        />
      )}

      {selectionMode && (
        <SelectionToolbar
          count={selectedIds.size}
          onShare={handleShareSelected}
          onDelete={handleDeleteSelected}
        />
      )}

      <DeleteConfirmModal
        visible={pendingDeleteIds !== null}
        count={pendingDeleteIds?.length ?? 0}
        onCancel={() => setPendingDeleteIds(null)}
        onConfirm={confirmDelete}
      />
    </View>
  );
}
