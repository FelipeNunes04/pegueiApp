import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import type { EspecieMarcada } from '../../analytics';
import {
  BAIT_OPTIONS,
  SPECIES_OPTIONS,
  baitLabel,
  speciesLabel,
  tagClip,
  useCatchTags,
  type TagOption,
} from './catchTags';
import { styles } from './CatchTagStrip.styles';

interface Props {
  clipId: string;
  /** Called when a species is picked (the user found the strip). */
  onPick?: () => void;
}

type Step = 'especie' | 'isca' | 'pronto';

/**
 * One row over the clip preview: species, then bait (2 taps), then a short
 * summary that can be edited. Never blocks playing, sharing or exporting,
 * and the user can simply ignore it.
 */
export function CatchTagStrip({ clipId, onPick }: Props) {
  const tag = useCatchTags(s => s.tags[clipId]);
  const [editing, setEditing] = useState(false);
  const [species, setSpecies] = useState<EspecieMarcada | null>(null);

  const step: Step = tag && !editing ? 'pronto' : species ? 'isca' : 'especie';
  const { fontScale } = useWindowDimensions();
  const questionOnOwnLine = fontScale > 1.3;

  if (step === 'pronto' && tag) {
    return (
      <View style={styles.container} testID="catch-tag-strip">
        <Pressable
          onPress={() => {
            setSpecies(null);
            setEditing(true);
          }}
          style={styles.summary}
          accessibilityRole="button"
          accessibilityLabel={`Marcado: ${speciesLabel(tag.especie)}, isca ${baitLabel(tag.isca)}. Toque para mudar.`}
          testID="catch-tag-summary"
        >
          <Text style={styles.summaryText}>
            {speciesLabel(tag.especie)} · {baitLabel(tag.isca)}
          </Text>
          <Text style={styles.summaryEdit}>Mudar</Text>
        </Pressable>
      </View>
    );
  }

  const onPickSpecies = (value: EspecieMarcada) => {
    onPick?.();
    setSpecies(value);
  };
  const onPickBait = (value: (typeof BAIT_OPTIONS)[number]['value']) => {
    if (!species) return;
    tagClip(clipId, species, value);
    setSpecies(null);
    setEditing(false);
  };

  const question = (
    <Text
      style={[styles.question, questionOnOwnLine && styles.questionOwnLine]}
      accessibilityRole="header"
      accessibilityLiveRegion="polite"
    >
      {step === 'especie' ? 'Que peixe foi?' : 'Qual isca?'}
    </Text>
  );

  return (
    <View style={styles.container} testID="catch-tag-strip">
      {/* One row at normal font sizes, so the video keeps its space: the question is the
          first item. With large fonts the question would fill the row and push the chips
          off screen, so it gets its own line above them. */}
      {questionOnOwnLine && question}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {!questionOnOwnLine && question}
        {step === 'isca' && (
          <Chip
            label="‹ Peixe"
            onPress={() => setSpecies(null)}
            accessibilityLabel="Voltar para escolher o peixe"
            testID="catch-tag-back"
            muted
          />
        )}
        {step === 'especie'
          ? SPECIES_OPTIONS.map(o => (
              <OptionChip key={o.value} option={o} onPress={onPickSpecies} prefix="catch-tag-species" />
            ))
          : BAIT_OPTIONS.map(o => <OptionChip key={o.value} option={o} onPress={onPickBait} prefix="catch-tag-bait" />)}
      </ScrollView>
    </View>
  );
}

function OptionChip<T extends string>({
  option,
  onPress,
  prefix,
}: {
  option: TagOption<T>;
  onPress: (value: T) => void;
  prefix: string;
}) {
  return <Chip label={option.label} onPress={() => onPress(option.value)} testID={`${prefix}-${option.value}`} />;
}

function Chip({
  label,
  onPress,
  testID,
  accessibilityLabel,
  muted,
}: {
  label: string;
  onPress: () => void;
  testID: string;
  accessibilityLabel?: string;
  muted?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.chip, muted && styles.chipMuted]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      testID={testID}
    >
      <Text style={styles.chipText}>{label}</Text>
    </Pressable>
  );
}
