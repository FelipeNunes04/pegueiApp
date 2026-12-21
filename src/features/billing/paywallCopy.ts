import type { PurchasesPackage } from 'react-native-purchases';
import type { ProFeature } from './planLimits';

/**
 * Paywall texts and store-price helpers, kept apart from the screen so they
 * are easy to test and review. Plain Brazilian Portuguese, no long dash.
 */

export const FEATURE_HEADLINE: Record<ProFeature, { title: string; body: string }> = {
  quality_4k: {
    title: 'Grave a fisgada em 4K',
    body: 'Cada detalhe do peixe e da briga, com a maior resolução que o seu celular consegue.',
  },
  fps_60: {
    title: 'Grave a 60 quadros por segundo',
    body: 'Movimento mais liso na hora da briga, bom para câmera lenta e para ver cada salto.',
  },
  generic: {
    title: 'Peguei Pro',
    body: 'Mais qualidade nos vídeos das suas pescarias. E você ajuda a manter o Peguei vivo e com novidades.',
  },
};

export const PRO_BENEFITS: readonly string[] = [
  'Gravação em 4K',
  'Gravação a 60 quadros por segundo',
  'Ajuda a manter um app feito por pescador, para pescador',
];

export const FREE_PROMISE =
  'Salvar e compartilhar a fisgada continua grátis, sempre. O Pro só soma.';

/** Length of the free trial as text ("7 dias"), or null when the package has none. */
export function trialLabel(pkg: PurchasesPackage): string | null {
  const product = pkg.product;
  // iOS: the introductory offer, free when its price is 0.
  const intro = product.introPrice;
  if (intro && intro.price === 0) {
    return periodLabel(intro.periodNumberOfUnits * intro.cycles, intro.periodUnit);
  }
  // Android: the free phase of the default subscription option.
  const free = product.defaultOption?.freePhase;
  if (free) {
    return periodLabel(free.billingPeriod.value * (free.billingCycleCount ?? 1), free.billingPeriod.unit);
  }
  return null;
}

export function periodLabel(count: number, unit: string): string {
  const n = Math.max(1, Math.round(count));
  switch (unit) {
    case 'DAY':
      return n === 1 ? '1 dia' : `${n} dias`;
    case 'WEEK':
      return `${n * 7} dias`;
    case 'MONTH':
      return n === 1 ? '1 mês' : `${n} meses`;
    case 'YEAR':
      return n === 1 ? '1 ano' : `${n} anos`;
    default:
      return `${n} dias`;
  }
}

export function priceLine(pkg: PurchasesPackage, period: 'mes' | 'ano'): string {
  return `${pkg.product.priceString} por ${period === 'mes' ? 'mês' : 'ano'}`;
}

/** "cerca de R$ 4,99 por mês" for the annual plan, when the store gives it. */
export function annualMonthlyHint(pkg: PurchasesPackage): string | null {
  const perMonth = pkg.product.pricePerMonthString;
  return perMonth ? `cerca de ${perMonth} por mês` : null;
}

export function renewalText(storeName: string, withTrial: boolean): string {
  return (
    'A assinatura renova sozinha no fim de cada período, pelo mesmo valor, até você cancelar. ' +
    `Cancele quando quiser em ${storeName}, em Assinaturas, até 24 horas antes da renovação para não ser cobrado.` +
    (withTrial ? ' No teste grátis, se cancelar antes de ele acabar, nada é cobrado.' : '')
  );
}
