import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { PurchasesPackage } from 'react-native-purchases';
import { track } from '../../analytics';
import type { RootStackParamList } from '../../shared/types';
import { colors } from '../../shared/theme/colors';
import {
  loadPaywallPackages,
  planOfPackage,
  purchasePackage,
  restorePurchases,
  type PaywallPackages,
} from './billing';
import { PRIVACY_URL, TERMS_URL } from './config';
import { isProSnapshot, useEntitlementsStore, useIsPro } from './entitlementsStore';
import {
  annualMonthlyHint,
  FEATURE_HEADLINE,
  FREE_PROMISE,
  priceLine,
  PRO_BENEFITS,
  renewalText,
  trialLabel,
} from './paywallCopy';
import { styles } from './PaywallScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Paywall'>;

type LoadState = 'loading' | 'ready' | 'unavailable';

const STORE_NAME = Platform.OS === 'ios' ? 'Ajustes > seu nome' : 'Google Play';

/** The trial to advertise for this package, only when the user can still take it. */
function trialFor(packages: PaywallPackages | null, pkg: PurchasesPackage | null): string | null {
  if (!packages || !pkg || !packages.trialEligible.includes(pkg.product.identifier)) return null;
  return trialLabel(pkg);
}

function PlanOption({
  pkg,
  trial,
  title,
  detail,
  badge,
  selected,
  onPress,
  testID,
}: {
  pkg: PurchasesPackage;
  trial: string | null;
  title: string;
  detail: string | null;
  badge: string | null;
  selected: boolean;
  onPress: (pkg: PurchasesPackage) => void;
  testID: string;
}) {
  return (
    <Pressable
      onPress={() => onPress(pkg)}
      style={[styles.plan, selected && styles.planSelected]}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      testID={testID}
    >
      <View style={styles.planHeader}>
        <Text style={styles.planTitle}>{title}</Text>
        {badge && <Text style={styles.planBadge}>{badge}</Text>}
      </View>
      <Text style={styles.planPrice}>{priceLine(pkg, pkg.packageType === 'ANNUAL' ? 'ano' : 'mes')}</Text>
      {detail && <Text style={styles.planDetail}>{detail}</Text>}
      {trial && <Text style={styles.planTrial}>{trial} grátis para testar</Text>}
    </Pressable>
  );
}

export function PaywallScreen({ navigation, route }: Props) {
  const { feature, origem } = route.params;
  const isPro = useIsPro();
  const [loadState, setLoadState] = useState<LoadState>('loading');
  const [packages, setPackages] = useState<PaywallPackages | null>(null);
  const [selected, setSelected] = useState<PurchasesPackage | null>(null);
  const [busy, setBusy] = useState<'purchase' | 'restore' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    // Someone who is already Pro is not part of the sales funnel.
    if (isProSnapshot(useEntitlementsStore.getState().snapshot)) return;
    track('paywall_view', { recurso: feature, origem });
  }, [feature, origem]);

  const load = useCallback(async () => {
    setLoadState('loading');
    const result = await loadPaywallPackages();
    setPackages(result);
    setSelected(result?.annual ?? result?.monthly ?? null);
    setLoadState(result ? 'ready' : 'unavailable');
  }, []);

  useEffect(() => {
    load().catch(() => setLoadState('unavailable'));
  }, [load]);

  const handleSelect = (pkg: PurchasesPackage) => {
    setSelected(pkg);
    track('plan_selected', { plano: planOfPackage(pkg) });
  };

  const handlePurchase = async () => {
    if (!selected || busy) return;
    setBusy('purchase');
    setMessage(null);
    const outcome = await purchasePackage(selected);
    setBusy(null);
    if (outcome === 'success') {
      setMessage('Pronto, você é Pro! O 4K e os 60 quadros já estão liberados nas Configurações.');
    } else if (outcome === 'pending') {
      setMessage('O pagamento ficou pendente na loja. Assim que ele for aprovado, o Pro libera sozinho.');
    } else if (outcome === 'unconfirmed') {
      setMessage(
        'A loja concluiu a compra, mas o Pro ainda não liberou. Toque em Restaurar compra daqui a pouco. Se não resolver, fale com a gente pelo app da loja.',
      );
    } else if (outcome === 'error') {
      setMessage('Não deu para concluir a compra. Nada foi cobrado. Tente de novo em instantes.');
    }
  };

  const handleRestore = async () => {
    if (busy) return;
    setBusy('restore');
    setMessage(null);
    const outcome = await restorePurchases();
    setBusy(null);
    if (outcome === 'restored') {
      setMessage('Assinatura encontrada. O Pro está liberado neste aparelho.');
    } else if (outcome === 'none') {
      setMessage('Não achamos assinatura ativa nessa conta da loja.');
    } else {
      setMessage('Não deu para falar com a loja agora. Confira a internet e tente de novo.');
    }
  };

  const headline = FEATURE_HEADLINE[feature];
  const annual = packages?.annual ?? null;
  const monthly = packages?.monthly ?? null;
  const selectedTrial = trialFor(packages, selected);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
    <ScrollView style={styles.container} contentContainerStyle={styles.content} testID="paywall-screen">
      <Text style={styles.kicker}>PEGUEI PRO</Text>
      <Text style={styles.title}>{headline.title}</Text>
      <Text style={styles.body}>{headline.body}</Text>

      <View style={styles.benefits}>
        {PRO_BENEFITS.map(benefit => (
          <Text key={benefit} style={styles.benefit}>
            ✓ {benefit}
          </Text>
        ))}
      </View>
      <Text style={styles.freePromise}>{FREE_PROMISE}</Text>

      {isPro ? (
        <View style={styles.proBox} testID="paywall-already-pro">
          <Text style={styles.proBoxText}>Você já é Pro. Obrigado por apoiar o Peguei!</Text>
          <Pressable onPress={() => navigation.goBack()} style={styles.cta} accessibilityRole="button">
            <Text style={styles.ctaText}>Voltar a pescar</Text>
          </Pressable>
        </View>
      ) : loadState === 'loading' ? (
        <ActivityIndicator color={colors.accent} style={styles.loader} testID="paywall-loading" />
      ) : loadState === 'unavailable' ? (
        <View testID="paywall-unavailable">
          <Text style={styles.body}>
            Não deu para carregar os planos agora. Confira a internet e tente de novo.
          </Text>
          <Pressable onPress={() => load()} style={styles.secondary} accessibilityRole="button" testID="paywall-retry">
            <Text style={styles.secondaryText}>Tentar de novo</Text>
          </Pressable>
        </View>
      ) : (
        <>
          {annual && (
            <PlanOption
              pkg={annual}
              trial={trialFor(packages, annual)}
              title="Anual"
              detail={annualMonthlyHint(annual)}
              badge="Mais em conta"
              selected={selected === annual}
              onPress={handleSelect}
              testID="paywall-plan-annual"
            />
          )}
          {monthly && (
            <PlanOption
              pkg={monthly}
              trial={trialFor(packages, monthly)}
              title="Mensal"
              detail={null}
              badge={null}
              selected={selected === monthly}
              onPress={handleSelect}
              testID="paywall-plan-monthly"
            />
          )}
          <Pressable
            onPress={handlePurchase}
            style={[styles.cta, (!selected || busy !== null) && styles.ctaDisabled]}
            disabled={!selected || busy !== null}
            accessibilityRole="button"
            testID="paywall-purchase"
          >
            {busy === 'purchase' ? (
              <ActivityIndicator color={colors.textLight} />
            ) : (
              <Text style={styles.ctaText}>
                {selectedTrial ? `Testar ${selectedTrial} grátis` : 'Assinar o Pro'}
              </Text>
            )}
          </Pressable>
          <Text style={styles.legal}>{renewalText(STORE_NAME, selectedTrial !== null)}</Text>
        </>
      )}

      {message && (
        <Text style={styles.message} testID="paywall-message">
          {message}
        </Text>
      )}

      <Pressable
        onPress={handleRestore}
        style={styles.secondary}
        disabled={busy !== null}
        accessibilityRole="button"
        testID="paywall-restore"
      >
        {busy === 'restore' ? (
          <ActivityIndicator color={colors.accent} />
        ) : (
          <Text style={styles.secondaryText}>Restaurar compra</Text>
        )}
      </Pressable>

      <View style={styles.links}>
        <Text style={styles.link} onPress={() => Linking.openURL(TERMS_URL).catch(() => undefined)} accessibilityRole="link">
          Termos de uso
        </Text>
        <Text style={styles.link} onPress={() => Linking.openURL(PRIVACY_URL).catch(() => undefined)} accessibilityRole="link">
          Privacidade
        </Text>
      </View>

      <Pressable onPress={() => navigation.goBack()} style={styles.close} accessibilityRole="button" testID="paywall-close">
        <Text style={styles.closeText}>Agora não</Text>
      </Pressable>
    </ScrollView>
    </SafeAreaView>
  );
}
