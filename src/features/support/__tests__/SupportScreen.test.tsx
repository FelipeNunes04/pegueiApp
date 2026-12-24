import React from 'react';
import { Linking, NativeModules, Platform } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { track } from '../../../analytics';
import { SupportScreen, THANK_YOU } from '../SupportScreen';

const mockedTrack = track as jest.Mock;

const native = {
  canMakePayments: jest.fn(),
  getProducts: jest.fn(),
  purchase: jest.fn(),
  startTransactionListener: jest.fn(),
};

const PRODUCTS = [
  { id: 'apoio_isca', displayName: 'Apoio Isca', displayPrice: 'R$ 4,90' },
  { id: 'apoio_fisgada', displayName: 'Apoio Fisgada', displayPrice: 'R$ 9,90' },
  { id: 'apoio_trofeu', displayName: 'Apoio Troféu', displayPrice: 'R$ 19,90' },
];

const renderScreen = () => render(<SupportScreen navigation={{} as never} route={{} as never} />);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('SupportScreen', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = 'ios';
    (NativeModules as Record<string, unknown>).PegueiTipJar = native;
    native.canMakePayments.mockResolvedValue(true);
    native.getProducts.mockResolvedValue(PRODUCTS);
  });

  afterEach(() => {
    Platform.OS = originalOS;
    delete (NativeModules as Record<string, unknown>).PegueiTipJar;
  });

  it('shows the intro, a loading state, then the three products with store prices', async () => {
    const products = deferred<typeof PRODUCTS>();
    native.getProducts.mockReturnValue(products.promise);
    const { getByTestId, getByText, findByTestId } = await renderScreen();

    expect(getByText(/O Peguei é grátis, sem anúncios e sem assinatura/)).toBeTruthy();
    expect(getByTestId('support-loading')).toBeTruthy();
    await act(async () => products.resolve(PRODUCTS));

    const isca = await findByTestId('support-product-apoio_isca');
    expect(isca.props.accessibilityLabel).toBe('Apoio Isca, R$ 4,90');
    expect(getByText('R$ 19,90')).toBeTruthy();
    expect(mockedTrack).toHaveBeenCalledWith('apoio_visto', { origem: 'tela_apoio', plataforma: 'ios' });
  });

  it('hides a product the store did not load and keeps the rest', async () => {
    native.getProducts.mockResolvedValue([PRODUCTS[0], PRODUCTS[2]]);
    const { findByTestId, queryByTestId } = await renderScreen();

    await findByTestId('support-product-apoio_trofeu');
    expect(queryByTestId('support-product-apoio_fisgada')).toBeNull();
  });

  it('says the tips are unavailable when no product loads', async () => {
    native.getProducts.mockResolvedValue([]);
    const { findByTestId } = await renderScreen();

    expect(await findByTestId('support-unavailable')).toBeTruthy();
  });

  it('shows an error with retry on a network failure, and retry loads the products', async () => {
    native.getProducts.mockRejectedValueOnce({ code: 'rede' });
    const { findByTestId, getByTestId } = await renderScreen();

    await findByTestId('support-error');
    expect(mockedTrack).toHaveBeenCalledWith('apoio_erro', { produto: 'nenhum', plataforma: 'ios', codigo: 'rede' });
    await fireEvent.press(getByTestId('support-retry'));

    expect(await findByTestId('support-product-apoio_isca')).toBeTruthy();
  });

  it('does not try to buy on a phone that cannot pay', async () => {
    native.canMakePayments.mockResolvedValue(false);
    const { findByTestId, queryByTestId } = await renderScreen();

    expect(await findByTestId('support-cannot-pay')).toBeTruthy();
    expect(native.getProducts).not.toHaveBeenCalled();
    expect(queryByTestId('support-product-apoio_isca')).toBeNull();
  });

  it.each(PRODUCTS.map(p => p.id))('shows the same thank-you after buying %s', async id => {
    native.purchase.mockResolvedValue({ status: 'success' });
    const { findByTestId, getByTestId, getByText } = await renderScreen();

    await fireEvent.press(await findByTestId(`support-product-${id}`));

    await waitFor(() => expect(getByTestId('support-thanks')).toBeTruthy());
    expect(getByText(THANK_YOU)).toBeTruthy();
    expect(mockedTrack).toHaveBeenCalledWith('apoio_clicado', { canal: 'compra_dentro_do_app', origem: 'tela_apoio', produto: id });
    expect(mockedTrack).toHaveBeenCalledWith('apoio_concluido', { produto: id, plataforma: 'ios', concluido_depois: false });
  });

  it('lets the same tip be bought again', async () => {
    native.purchase.mockResolvedValue({ status: 'success' });
    const { findByTestId, getByTestId } = await renderScreen();
    const button = await findByTestId('support-product-apoio_isca');

    await fireEvent.press(button);
    await waitFor(() => expect(getByTestId('support-thanks')).toBeTruthy());
    await fireEvent.press(getByTestId('support-thanks-close'));
    await fireEvent.press(getByTestId('support-product-apoio_isca'));

    await waitFor(() => expect(native.purchase).toHaveBeenCalledTimes(2));
  });

  it('goes back quietly when the purchase is cancelled', async () => {
    native.purchase.mockResolvedValue({ status: 'cancelled' });
    const { findByTestId, queryByTestId } = await renderScreen();

    await fireEvent.press(await findByTestId('support-product-apoio_fisgada'));

    await waitFor(() =>
      expect(mockedTrack).toHaveBeenCalledWith('apoio_cancelado', { produto: 'apoio_fisgada', plataforma: 'ios' }),
    );
    expect(queryByTestId('support-thanks')).toBeNull();
    expect(queryByTestId('support-purchase-error')).toBeNull();
    expect(queryByTestId('support-pending')).toBeNull();
  });

  it('explains a pending purchase (Ask to Buy)', async () => {
    native.purchase.mockResolvedValue({ status: 'pending' });
    const { findByTestId } = await renderScreen();

    await fireEvent.press(await findByTestId('support-product-apoio_trofeu'));

    expect(await findByTestId('support-pending')).toBeTruthy();
  });

  it('shows a short error and the support contact when the purchase fails', async () => {
    native.purchase.mockRejectedValue({ code: 'rede' });
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const { findByTestId, getByTestId } = await renderScreen();

    await fireEvent.press(await findByTestId('support-product-apoio_isca'));

    expect(await findByTestId('support-purchase-error')).toBeTruthy();
    expect(mockedTrack).toHaveBeenCalledWith('apoio_erro', { produto: 'apoio_isca', plataforma: 'ios', codigo: 'rede' });
    await fireEvent.press(getByTestId('support-contact'));
    expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/^mailto:felipennunes04@icloud\.com/));
  });

  it('never asks to buy again when Apple does not confirm a purchase that may be charged', async () => {
    native.purchase.mockRejectedValue({ code: 'nao_verificada' });
    const { findByTestId, queryByTestId } = await renderScreen();

    await fireEvent.press(await findByTestId('support-product-apoio_isca'));

    const notice = await findByTestId('support-unverified');
    expect(notice.props.children).toMatch(/antes de tentar de novo/);
    expect(queryByTestId('support-purchase-error')).toBeNull();
    expect(mockedTrack).toHaveBeenCalledWith('apoio_erro', {
      produto: 'apoio_isca',
      plataforma: 'ios',
      codigo: 'nao_verificada',
    });
  });

  it('switches to the cannot-pay message when the store blocks the purchase', async () => {
    native.purchase.mockRejectedValue({ code: 'pagamento_bloqueado' });
    const { findByTestId } = await renderScreen();

    await fireEvent.press(await findByTestId('support-product-apoio_isca'));

    expect(await findByTestId('support-cannot-pay')).toBeTruthy();
  });

  it('disables every button while a purchase is running, so a second tap does nothing', async () => {
    const purchase = deferred<{ status: string }>();
    native.purchase.mockReturnValue(purchase.promise);
    const { findByTestId, getByTestId } = await renderScreen();

    const isca = await findByTestId('support-product-apoio_isca');
    // Not awaited: the press handler waits on the purchase, which is held open on purpose.
    const firstTap = fireEvent.press(isca);
    await waitFor(() =>
      expect(getByTestId('support-product-apoio_fisgada').props.accessibilityState).toMatchObject({ disabled: true }),
    );
    const secondTap = fireEvent.press(getByTestId('support-product-apoio_fisgada'));
    await act(async () => purchase.resolve({ status: 'cancelled' }));
    await Promise.all([firstTap, secondTap]);

    expect(native.purchase).toHaveBeenCalledTimes(1);
    expect(getByTestId('support-product-apoio_fisgada').props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('shows the Apple refund path, without any external link', async () => {
    const { getByText, queryByText } = await renderScreen();
    expect(getByText(/Mídia e\s+Compras/)).toBeTruthy();
    expect(queryByText(/https?:|www\.|apple\.com/)).toBeNull();
  });

  it('ignores a second tap in the same frame', async () => {
    const purchase = deferred<{ status: string }>();
    native.purchase.mockReturnValue(purchase.promise);
    const { findByTestId } = await renderScreen();
    const isca = await findByTestId('support-product-apoio_isca');

    const taps = [fireEvent.press(isca), fireEvent.press(isca)];
    await act(async () => purchase.resolve({ status: 'cancelled' }));
    await Promise.all(taps);

    expect(native.purchase).toHaveBeenCalledTimes(1);
  });
});
