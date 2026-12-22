import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { canSendFishingData, track, type EspecieMarcada, type IscaMarcada } from '../../analytics';

/**
 * Species and bait tagged on a saved clip, in 2 taps on the clip preview.
 * Kept only on the phone (one small JSON map, keyed by clip id). Each tag
 * sends one `captura_marcada` event when both consents are on; Firebase
 * Analytics keeps events on the phone while offline and sends them when the
 * connection is back, so no queue of our own is needed. See docs/metricas.md.
 */

export interface TagOption<T extends string> {
  value: T;
  label: string;
}

export const SPECIES_OPTIONS: readonly TagOption<EspecieMarcada>[] = [
  { value: 'tucunare', label: 'Tucunaré' },
  { value: 'tilapia', label: 'Tilápia' },
  { value: 'traira', label: 'Traíra' },
  { value: 'tambaqui', label: 'Tambaqui' },
  { value: 'pacu', label: 'Pacu' },
  { value: 'dourado', label: 'Dourado' },
  { value: 'robalo', label: 'Robalo' },
  { value: 'pintado', label: 'Pintado' },
  { value: 'outro', label: 'Outro' },
];

export const BAIT_OPTIONS: readonly TagOption<IscaMarcada>[] = [
  { value: 'artificial', label: 'Artificial' },
  { value: 'isca_viva', label: 'Isca viva' },
  { value: 'minhoca', label: 'Minhoca' },
  { value: 'massa', label: 'Massa' },
  { value: 'outra', label: 'Outra' },
];

export interface CatchTag {
  especie: EspecieMarcada;
  isca: IscaMarcada;
  /** When it was tagged (ms). */
  at: number;
}

const STORAGE_KEY = 'peguei:clipTags';

interface CatchTagsState {
  hydrated: boolean;
  tags: Record<string, CatchTag>;
}

export const useCatchTags = create<CatchTagsState>(() => ({ hydrated: false, tags: {} }));

/** Clips deleted before the stored tags were read, so hydration does not bring them back. */
const removedBeforeHydration = new Set<string>();

function persist(): void {
  // Before hydration the memory has only the new tags; writing now would erase the stored ones.
  if (!useCatchTags.getState().hydrated) return;
  AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(useCatchTags.getState().tags)).catch(() => undefined);
}

function isTag(value: unknown): value is CatchTag {
  if (!value || typeof value !== 'object') return false;
  const tag = value as Partial<CatchTag>;
  return (
    SPECIES_OPTIONS.some(o => o.value === tag.especie) &&
    BAIT_OPTIONS.some(o => o.value === tag.isca) &&
    typeof tag.at === 'number'
  );
}

export async function hydrateCatchTags(): Promise<void> {
  let tags: Record<string, CatchTag> = {};
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object') {
      for (const [id, tag] of Object.entries(parsed as Record<string, unknown>)) {
        if (isTag(tag)) tags[id] = tag;
      }
    }
  } catch {
    tags = {};
  }
  // Tags made before hydration finished win over the stored ones; clips
  // deleted meanwhile stay deleted. Either case is written back once.
  const early = useCatchTags.getState().tags;
  const hadEarlyChanges = Object.keys(early).length > 0 || removedBeforeHydration.size > 0;
  const merged = { ...tags, ...early };
  removedBeforeHydration.forEach(id => delete merged[id]);
  removedBeforeHydration.clear();
  useCatchTags.setState({ hydrated: true, tags: merged });
  if (hadEarlyChanges) persist();
}

/**
 * Saves the tag and, with consent, sends it. Re-tagging the same clip
 * replaces the tag and sends again only when something changed.
 */
export function tagClip(clipId: string, especie: EspecieMarcada, isca: IscaMarcada): void {
  const previous = useCatchTags.getState().tags[clipId];
  const changed = !previous || previous.especie !== especie || previous.isca !== isca;
  useCatchTags.setState(s => ({ tags: { ...s.tags, [clipId]: { especie, isca, at: Date.now() } } }));
  persist();
  if (changed && canSendFishingData()) {
    track('captura_marcada', { especie, isca, origem: 'previa' });
  }
}

/** Forget the tags of deleted clips. */
export function removeClipTags(clipIds: readonly string[]): void {
  const { tags, hydrated } = useCatchTags.getState();
  if (!hydrated) clipIds.forEach(id => removedBeforeHydration.add(id));
  if (!clipIds.some(id => id in tags)) return;
  const next = { ...tags };
  clipIds.forEach(id => delete next[id]);
  useCatchTags.setState({ tags: next });
  persist();
}

export function speciesLabel(value: EspecieMarcada): string {
  return SPECIES_OPTIONS.find(o => o.value === value)?.label ?? value;
}

export function baitLabel(value: IscaMarcada): string {
  return BAIT_OPTIONS.find(o => o.value === value)?.label ?? value;
}
