import { NativeModules, Platform } from 'react-native';
import type { ProdutoApoio } from '../../analytics';
import { DEMO_MODE } from '../../demo/demoMode';

/**
 * JS side of the native PegueiTipJar module (ios/TipJar, StoreKit 2). iOS
 * only: Android keeps the Pix box in Settings. Tips are consumables and
 * unlock nothing; no supporter state is kept anywhere.
 */

/** Same ids as App Store Connect and ios/Peguei/Peguei.storekit, cheapest first. */
export const TIP_PRODUCT_IDS: readonly ProdutoApoio[] = ['apoio_isca', 'apoio_fisgada', 'apoio_trofeu'];

export interface TipProduct {
  id: ProdutoApoio;
  /** Name from the store (App Store Connect). */
  displayName: string;
  /** Localized price from the store, e.g. "R$ 4,90". Never a value from the code. */
  displayPrice: string;
}

export type PurchaseOutcome = 'success' | 'cancelled' | 'pending';

/** Short error codes from the native module. Anything else becomes `desconhecido`. */
export type TipErrorCode =
  | 'rede'
  | 'indisponivel'
  | 'pagamento_bloqueado'
  | 'nao_verificada'
  | 'loja'
  | 'compra'
  | 'desconhecido';

const KNOWN_CODES: readonly TipErrorCode[] = [
  'rede',
  'indisponivel',
  'pagamento_bloqueado',
  'nao_verificada',
  'loja',
  'compra',
  'desconhecido',
];

export class TipJarError extends Error {
  constructor(readonly code: TipErrorCode) {
    super(code);
    this.name = 'TipJarError';
  }
}

interface NativeTipJar {
  canMakePayments(): Promise<boolean>;
  getProducts(ids: readonly string[]): Promise<unknown[]>;
  purchase(id: string): Promise<{ status?: unknown }>;
  startTransactionListener(): void;
}

/**
 * Store-asset demo mode only (debug builds, `-pegueiDemo 1`): the simulator
 * has no App Store account, so the App Review screenshot uses these sample
 * prices, the same as the targets in App Store Connect. Never in Release.
 */
const DEMO_TIP_JAR: NativeTipJar = {
  canMakePayments: () => Promise.resolve(true),
  getProducts: () =>
    Promise.resolve([
      { id: 'apoio_isca', displayName: 'Apoio Isca', displayPrice: 'R$ 4,90' },
      { id: 'apoio_fisgada', displayName: 'Apoio Fisgada', displayPrice: 'R$ 9,90' },
      { id: 'apoio_trofeu', displayName: 'Apoio Troféu', displayPrice: 'R$ 19,90' },
    ]),
  purchase: () => Promise.resolve({ status: 'cancelled' }),
  startTransactionListener: () => undefined,
};

function nativeModule(): NativeTipJar | undefined {
  if (Platform.OS !== 'ios') return undefined;
  if (DEMO_MODE) return DEMO_TIP_JAR;
  return NativeModules.PegueiTipJar as NativeTipJar | undefined;
}

export function isTipJarSupported(): boolean {
  return nativeModule() !== undefined;
}

export function toTipError(error: unknown): TipJarError {
  if (error instanceof TipJarError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  return new TipJarError(
    typeof code === 'string' && (KNOWN_CODES as readonly string[]).includes(code) ? (code as TipErrorCode) : 'desconhecido',
  );
}

function isProductId(value: unknown): value is ProdutoApoio {
  return typeof value === 'string' && (TIP_PRODUCT_IDS as readonly string[]).includes(value);
}

/** Starts finishing transactions approved later (Ask to Buy, interrupted purchase). Call once at app start. */
export function initTipJar(): void {
  try {
    nativeModule()?.startTransactionListener();
  } catch {
    // The tip jar is optional; the app works without it.
  }
}

export async function canMakePayments(): Promise<boolean> {
  const tipJar = nativeModule();
  if (!tipJar) return false;
  try {
    return (await tipJar.canMakePayments()) === true;
  } catch {
    return false;
  }
}

/**
 * The products the store returned, in TIP_PRODUCT_IDS order. A product the
 * store does not know is simply missing from the list.
 */
export async function loadTipProducts(): Promise<TipProduct[]> {
  const tipJar = nativeModule();
  if (!tipJar) throw new TipJarError('indisponivel');
  let raw: unknown[];
  try {
    raw = await tipJar.getProducts(TIP_PRODUCT_IDS);
  } catch (error) {
    throw toTipError(error);
  }
  const byId = new Map<ProdutoApoio, TipProduct>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const product = item as Partial<Record<keyof TipProduct, unknown>>;
    if (
      isProductId(product.id) &&
      typeof product.displayPrice === 'string' &&
      product.displayPrice.length > 0 &&
      typeof product.displayName === 'string'
    ) {
      byId.set(product.id, { id: product.id, displayName: product.displayName, displayPrice: product.displayPrice });
    }
  }
  return TIP_PRODUCT_IDS.flatMap(id => {
    const product = byId.get(id);
    return product ? [product] : [];
  });
}

export async function purchaseTip(id: ProdutoApoio): Promise<PurchaseOutcome> {
  const tipJar = nativeModule();
  if (!tipJar) throw new TipJarError('indisponivel');
  let result: { status?: unknown };
  try {
    result = await tipJar.purchase(id);
  } catch (error) {
    throw toTipError(error);
  }
  const status = result?.status;
  if (status === 'success' || status === 'cancelled' || status === 'pending') return status;
  throw new TipJarError('desconhecido');
}
