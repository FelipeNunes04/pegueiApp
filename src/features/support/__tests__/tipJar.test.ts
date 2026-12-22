import { NativeModules, Platform } from 'react-native';
import { TipJarError, canMakePayments, initTipJar, isTipJarSupported, loadTipProducts, purchaseTip } from '../tipJar';

const native = {
  canMakePayments: jest.fn(),
  getProducts: jest.fn(),
  purchase: jest.fn(),
  startTransactionListener: jest.fn(),
};

const product = (id: string, displayPrice = 'R$ 4,90', displayName = 'Apoio') => ({ id, displayName, displayPrice });

describe('tipJar', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = 'ios';
    (NativeModules as Record<string, unknown>).PegueiTipJar = native;
  });

  afterEach(() => {
    Platform.OS = originalOS;
    delete (NativeModules as Record<string, unknown>).PegueiTipJar;
  });

  it('is off on Android, where the Pix box is used', async () => {
    Platform.OS = 'android';

    expect(isTipJarSupported()).toBe(false);
    expect(await canMakePayments()).toBe(false);
    await expect(loadTipProducts()).rejects.toEqual(new TipJarError('indisponivel'));
    initTipJar();
    expect(native.startTransactionListener).not.toHaveBeenCalled();
  });

  it('starts the transaction listener on iOS', () => {
    initTipJar();
    expect(native.startTransactionListener).toHaveBeenCalledTimes(1);
  });

  it('asks the store for the three ids and keeps its prices, cheapest first', async () => {
    native.getProducts.mockResolvedValue([
      product('apoio_trofeu', 'R$ 19,90'),
      product('apoio_isca', 'R$ 4,90'),
      product('apoio_fisgada', 'R$ 9,90'),
    ]);

    const products = await loadTipProducts();

    expect(native.getProducts).toHaveBeenCalledWith(['apoio_isca', 'apoio_fisgada', 'apoio_trofeu']);
    expect(products.map(p => [p.id, p.displayPrice])).toEqual([
      ['apoio_isca', 'R$ 4,90'],
      ['apoio_fisgada', 'R$ 9,90'],
      ['apoio_trofeu', 'R$ 19,90'],
    ]);
  });

  it('drops a product the store did not return, or one without a price', async () => {
    native.getProducts.mockResolvedValue([product('apoio_isca'), product('apoio_trofeu', ''), product('outra_coisa')]);

    expect((await loadTipProducts()).map(p => p.id)).toEqual(['apoio_isca']);
  });

  it('turns native errors into short codes', async () => {
    native.getProducts.mockRejectedValue({ code: 'rede' });
    await expect(loadTipProducts()).rejects.toEqual(new TipJarError('rede'));

    native.purchase.mockRejectedValue({ code: 'algo estranho com dados' });
    await expect(purchaseTip('apoio_isca')).rejects.toEqual(new TipJarError('desconhecido'));
  });

  it('returns the purchase outcome', async () => {
    for (const status of ['success', 'cancelled', 'pending'] as const) {
      native.purchase.mockResolvedValueOnce({ status });
      expect(await purchaseTip('apoio_fisgada')).toBe(status);
    }
    native.purchase.mockResolvedValueOnce({ status: 'outro' });
    await expect(purchaseTip('apoio_fisgada')).rejects.toEqual(new TipJarError('desconhecido'));
  });

  it('reads canMakePayments and treats a failure as no', async () => {
    native.canMakePayments.mockResolvedValueOnce(true);
    expect(await canMakePayments()).toBe(true);
    native.canMakePayments.mockRejectedValueOnce(new Error('x'));
    expect(await canMakePayments()).toBe(false);
  });
});
