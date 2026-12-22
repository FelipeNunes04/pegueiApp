import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { track, type ProdutoApoio } from '../../analytics';
import { colors } from '../../shared/theme/colors';
import type { RootStackParamList } from '../../shared/types';
import { SUPPORT_EMAIL } from '../settings/support';
import { canMakePayments, loadTipProducts, purchaseTip, toTipError, type TipProduct } from './tipJar';
import { styles } from './SupportScreen.styles';

type Props = NativeStackScreenProps<RootStackParamList, 'Support'>;

type LoadState =
  | { kind: 'loading' }
  | { kind: 'cannot_pay' }
  | { kind: 'error' }
  | { kind: 'ready'; products: TipProduct[] };

export const SUPPORT_INTRO =
  'O Peguei é grátis, sem anúncio e sem assinatura. Se ele já salvou uma fisgada tua e tu quiser ajudar a manter, apoia com qualquer valor. Apoio não desbloqueia nada, quem não apoia continua usando tudo igual.';

export const THANK_YOU = 'Valeu demais pelo apoio. É isso que mantém o Peguei grátis pra todo mundo. Bora pescar.';

/**
 * iOS tip jar: three consumables with the store's own price. Opened only from
 * Settings; never during capture, save, share or app open. Nothing is
 * unlocked and nothing about the supporter is stored.
 */
export function SupportScreen(_props: Props) {
  const [load, setLoad] = useState<LoadState>({ kind: 'loading' });
  const [buying, setBuying] = useState<ProdutoApoio | null>(null);
  const [notice, setNotice] = useState<'pendente' | 'erro' | 'nao_verificada' | null>(null);
  const [thanks, setThanks] = useState(false);
  const mounted = useRef(true);
  // Synchronous lock: two taps in the same frame both see `buying === null`.
  const purchaseInFlight = useRef(false);

  useEffect(() => {
    mounted.current = true;
    track('apoio_visto', { origem: 'tela_apoio', plataforma: 'ios' });
    return () => {
      mounted.current = false;
    };
  }, []);

  const fetchProducts = useCallback(async () => {
    setLoad({ kind: 'loading' });
    if (!(await canMakePayments())) {
      if (mounted.current) setLoad({ kind: 'cannot_pay' });
      return;
    }
    try {
      const products = await loadTipProducts();
      if (mounted.current) setLoad({ kind: 'ready', products });
    } catch (error) {
      track('apoio_erro', { produto: 'nenhum', plataforma: 'ios', codigo: toTipError(error).code });
      if (mounted.current) setLoad({ kind: 'error' });
    }
  }, []);

  useEffect(() => {
    fetchProducts().catch(() => undefined);
  }, [fetchProducts]);

  const buy = useCallback(
    async (product: TipProduct) => {
      if (purchaseInFlight.current) return;
      purchaseInFlight.current = true;
      setBuying(product.id);
      setNotice(null);
      track('apoio_clicado', { canal: 'compra_dentro_do_app', origem: 'tela_apoio', produto: product.id });
      try {
        const outcome = await purchaseTip(product.id);
        if (outcome === 'success') {
          track('apoio_concluido', { produto: product.id, plataforma: 'ios', concluido_depois: false });
          if (mounted.current) setThanks(true);
        } else if (outcome === 'cancelled') {
          track('apoio_cancelado', { produto: product.id, plataforma: 'ios' });
        } else if (mounted.current) {
          setNotice('pendente');
        }
      } catch (error) {
        const { code } = toTipError(error);
        track('apoio_erro', { produto: product.id, plataforma: 'ios', codigo: code });
        if (!mounted.current) return;
        if (code === 'pagamento_bloqueado') setLoad({ kind: 'cannot_pay' });
        // Apple may already have charged: never invite a second purchase.
        else if (code === 'nao_verificada') setNotice('nao_verificada');
        else setNotice('erro');
      } finally {
        purchaseInFlight.current = false;
        if (mounted.current) setBuying(null);
      }
    },
    [],
  );

  const openSupportEmail = useCallback(() => {
    Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Apoio ao Peguei')}`).catch(() => undefined);
  }, []);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content} testID="support-screen">
      <Text style={styles.intro}>{SUPPORT_INTRO}</Text>

      {load.kind === 'loading' && (
        <View style={styles.stateBox} testID="support-loading">
          <ActivityIndicator color={colors.accent} accessibilityLabel="Carregando os apoios" />
        </View>
      )}

      {load.kind === 'cannot_pay' && (
        <Text style={styles.stateText} testID="support-cannot-pay">
          Este aparelho não está liberado para compras. Se tiver restrição de compras ativada, quem cuida dela pode
          liberar nos Ajustes. Tudo no Peguei continua funcionando igual.
        </Text>
      )}

      {load.kind === 'error' && (
        <View style={styles.stateBox} testID="support-error">
          <Text style={styles.stateText}>Não deu pra carregar os apoios agora. Confere a internet e tenta de novo.</Text>
          <Pressable
            onPress={() => fetchProducts()}
            style={styles.retryButton}
            accessibilityRole="button"
            testID="support-retry"
          >
            <Text style={styles.retryText}>Tentar de novo</Text>
          </Pressable>
        </View>
      )}

      {load.kind === 'ready' && load.products.length === 0 && (
        <View style={styles.stateBox} testID="support-unavailable">
          <Text style={styles.stateText}>Os apoios não estão disponíveis agora. Tenta de novo mais tarde.</Text>
          <Pressable
            onPress={() => fetchProducts()}
            style={styles.retryButton}
            accessibilityRole="button"
            testID="support-retry"
          >
            <Text style={styles.retryText}>Tentar de novo</Text>
          </Pressable>
        </View>
      )}

      {load.kind === 'ready' && load.products.length > 0 && (
        <View style={styles.products}>
          {load.products.map(product => {
            const isBuying = buying === product.id;
            return (
              <Pressable
                key={product.id}
                onPress={() => buy(product)}
                disabled={buying !== null}
                style={({ pressed }) => [
                  styles.productButton,
                  buying !== null && !isBuying && styles.productButtonDisabled,
                  pressed && styles.productButtonPressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={`${product.displayName}, ${product.displayPrice}`}
                accessibilityState={{ disabled: buying !== null, busy: isBuying }}
                testID={`support-product-${product.id}`}
              >
                <Text style={styles.productName}>{product.displayName}</Text>
                {isBuying ? (
                  <ActivityIndicator color={colors.backgroundDark} />
                ) : (
                  <Text style={styles.productPrice}>{product.displayPrice}</Text>
                )}
              </Pressable>
            );
          })}
        </View>
      )}

      {notice === 'pendente' && (
        <Text style={styles.notice} testID="support-pending">
          A compra está esperando aprovação. Quando for aprovada, ela é concluída sozinha.
        </Text>
      )}
      {notice === 'nao_verificada' && (
        <Text style={styles.notice} testID="support-unverified">
          A Apple não confirmou essa compra. Se aparecer uma cobrança, fala com a gente antes de tentar de novo.
        </Text>
      )}
      {notice === 'erro' && (
        <Text style={styles.notice} testID="support-purchase-error">
          Não deu certo agora. Tenta de novo daqui a pouco. Se continuar, fala com a gente.
        </Text>
      )}

      <View style={styles.help}>
        <Text style={styles.helpText}>
          A compra é feita pela Apple. Pra pedir reembolso, abre os Ajustes do iPhone, toca no teu nome e vai em Mídia e
          Compras.
        </Text>
        <Pressable onPress={openSupportEmail} accessibilityRole="button" testID="support-contact" hitSlop={8}>
          <Text style={styles.helpLink}>Falar com o suporte: {SUPPORT_EMAIL}</Text>
        </Pressable>
      </View>

      <Modal visible={thanks} transparent animationType="fade" onRequestClose={() => setThanks(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard} testID="support-thanks" accessibilityViewIsModal>
            <Text style={styles.modalText}>{THANK_YOU}</Text>
            <Pressable
              onPress={() => setThanks(false)}
              style={styles.modalButton}
              accessibilityRole="button"
              testID="support-thanks-close"
            >
              <Text style={styles.modalButtonText}>Fechar</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}
