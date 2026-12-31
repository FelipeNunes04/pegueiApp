import React, { useRef, useState } from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useOnboardingStore } from './store/onboardingStore';
import {
  BufferIllustration,
  TapIllustration,
  WelcomeIllustration,
} from './OnboardingIllustrations';
import { useReduceMotion } from '../../shared/hooks/useReduceMotion';
import { track } from '../../analytics';
import type { RootStackParamList } from '../../shared/types';
import { styles } from './OnboardingScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Onboarding'>;

interface Slide {
  key: string;
  title: string;
  body: string;
  Illustration: React.ComponentType;
}

const SLIDES: Slide[] = [
  {
    key: 'buffer',
    title: 'Nunca mais perca o momento',
    body: 'Com a câmera aberta, o Peguei guarda sempre os últimos segundos. Quando o peixe morder, toque em gravar: o vídeo já começa antes do toque.',
    Illustration: BufferIllustration,
  },
  {
    key: 'tap',
    title: 'Toque para gravar, toque para parar',
    body: 'Um toque começa a gravar, outro para. O vídeo salvo sempre inclui os segundos antes do primeiro toque.',
    Illustration: TapIllustration,
  },
  {
    key: 'welcome',
    title: 'Quase lá',
    body: 'Só falta liberar câmera e microfone. Boa pescaria!',
    Illustration: WelcomeIllustration,
  },
];

export function OnboardingScreen({ navigation }: Props) {
  const { width } = useWindowDimensions();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [index, setIndex] = useState(0);
  const completeOnboarding = useOnboardingStore(s => s.completeOnboarding);
  const reduceMotion = useReduceMotion();

  const isLast = index === SLIDES.length - 1;

  const finish = (source: 'completed' | 'skipped') => {
    completeOnboarding();
    if (source === 'skipped') {
      track('onboarding_skipped');
    }
    // onboarding_completed is sent by the optional profile step that follows.
    navigation.replace('OnboardingProfile');
  };

  const goNext = () => {
    if (isLast) {
      finish('completed');
      return;
    }
    scrollRef.current?.scrollTo({ x: (index + 1) * width, animated: !reduceMotion });
    if (reduceMotion) {
      setIndex(index + 1);
    }
  };

  const handleScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / width);
    setIndex(next);
  };

  // Absolutely positioned children ignore SafeAreaView's padding.
  const insets = useSafeAreaInsets();

  return (
    <View style={styles.container} testID="onboarding-screen">
      <SafeAreaView style={styles.safeArea}>
        {!isLast && (
          <Pressable
            accessibilityRole="button"
            onPress={() => finish('skipped')}
            style={[styles.skip, { top: insets.top + styles.skip.top }]}
            testID="onboarding-skip"
          >
            <Text style={styles.skipText}>Pular</Text>
          </Pressable>
        )}

        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={handleScrollEnd}
          testID="onboarding-scroll"
        >
          {SLIDES.map(slide => (
            <View
              key={slide.key}
              style={[styles.slide, { width }]}
              testID={`onboarding-slide-${slide.key}`}
            >
              <slide.Illustration />
              <Text style={styles.title}>{slide.title}</Text>
              <Text style={styles.body}>{slide.body}</Text>
            </View>
          ))}
        </ScrollView>

        <View style={styles.footer}>
          <View
            style={styles.dots}
            accessible
            accessibilityRole="text"
            accessibilityLabel={`Passo ${index + 1} de ${SLIDES.length}`}
            importantForAccessibility="yes"
            testID="onboarding-pagination"
          >
            {SLIDES.map((slide, i) => (
              <View
                key={slide.key}
                accessible={false}
                importantForAccessibility="no-hide-descendants"
                accessibilityElementsHidden
                style={[styles.dot, i === index && styles.dotActive]}
              />
            ))}
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={goNext}
            style={styles.nextButton}
            testID="onboarding-next"
          >
            <Text style={styles.nextLabel}>
              {isLast ? 'Continuar' : 'Próximo'}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </View>
  );
}
