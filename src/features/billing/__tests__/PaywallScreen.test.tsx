import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { track } from '../../../analytics';
import { PaywallScreen } from '../PaywallScreen';
import { loadPaywallPackages, purchasePackage, restorePurchases } from '../billing';
import { useEntitlementsStore } from '../entitlementsStore';
import { periodLabel, trialLabel } from '../paywallCopy';

jest.mock('../billing', () => ({
  ...jest.requireActual('../billing'),
  loadPaywallPackages: jest.fn(),
  purchasePackage: jest.fn(),
  restorePurchases: jest.fn(),
}));

const mockedLoad = loadPaywallPackages as jest.Mock;
const mockedPurchase = purchasePackage as jest.Mock;
const mockedRestore = restorePurchases as jest.Mock;
const mockedTrack = track as jest.Mock;

const monthly = {
  identifier: '$rc_monthly',
  packageType: 'MONTHLY',
  product: { identifier: 'peguei_pro_mensal', priceString: 'R$ 7,90', introPrice: null, defaultOption: null },
} as never;
const annual = {
  identifier: '$rc_annual',
  packageType: 'ANNUAL',
  product: {
    identifier: 'peguei_pro_anual',
    priceString: 'R$ 59,90',
    pricePerMonthString: 'R$ 4,99',
    introPrice: { price: 0, cycles: 1, periodNumberOfUnits: 1, periodUnit: 'WEEK' },
    defaultOption: null,
  },
} as never;

const goBack = jest.fn();
const navigation = { goBack, navigate: jest.fn() } as never;
const route = (feature: 'quality_4k' | 'fps_60' | 'generic' = 'quality_4k') =>
  ({ params: { feature, origem: 'configuracoes' } } as never);

describe('PaywallScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useEntitlementsStore.setState({ snapshot: null });
    mockedLoad.mockResolvedValue({ monthly, annual, trialEligible: ['peguei_pro_anual'] });
  });

  it('explains the feature that brought the user, with store prices and the trial', async () => {
    const { findByText, getByText } = await render(<PaywallScreen navigation={navigation} route={route()} />);
    expect(await findByText('R$ 59,90 por ano')).toBeTruthy();
    expect(getByText('Grave a fisgada em 4K')).toBeTruthy();
    expect(getByText('R$ 7,90 por mês')).toBeTruthy();
    expect(getByText('cerca de R$ 4,99 por mês')).toBeTruthy();
    expect(getByText('Testar 7 dias grátis')).toBeTruthy();
    expect(mockedTrack).toHaveBeenCalledWith('paywall_view', { recurso: 'quality_4k', origem: 'configuracoes' });
  });

  it('buys the selected plan', async () => {
    mockedPurchase.mockResolvedValue('success');
    const { findByTestId, getByTestId, findByTestId: find } = await render(
      <PaywallScreen navigation={navigation} route={route()} />,
    );
    await fireEvent.press(await findByTestId('paywall-plan-monthly'));
    expect(mockedTrack).toHaveBeenCalledWith('plan_selected', { plano: 'pro_mensal' });
    await fireEvent.press(getByTestId('paywall-purchase'));
    await waitFor(() => expect(mockedPurchase).toHaveBeenCalledWith(monthly));
    expect((await find('paywall-message')).props.children).toContain('você é Pro');
  });

  it('says nothing was charged when the purchase fails', async () => {
    mockedPurchase.mockResolvedValue('error');
    const { findByTestId, getByTestId } = await render(<PaywallScreen navigation={navigation} route={route()} />);
    await findByTestId('paywall-plan-annual');
    await fireEvent.press(getByTestId('paywall-purchase'));
    expect((await findByTestId('paywall-message')).props.children).toContain('Nada foi cobrado');
  });

  it('shows a retry when the plans cannot load', async () => {
    mockedLoad.mockResolvedValueOnce(null).mockResolvedValueOnce({ monthly, annual, trialEligible: [] });
    const { findByTestId } = await render(<PaywallScreen navigation={navigation} route={route()} />);
    await fireEvent.press(await findByTestId('paywall-retry'));
    expect(await findByTestId('paywall-plan-annual')).toBeTruthy();
  });

  it('does not promise a trial to someone who already used it', async () => {
    mockedLoad.mockResolvedValue({ monthly, annual, trialEligible: [] });
    const { findByText, queryByText, getByText } = await render(
      <PaywallScreen navigation={navigation} route={route()} />,
    );
    expect(await findByText('Assinar o Pro')).toBeTruthy();
    expect(queryByText(/grátis para testar/)).toBeNull();
    expect(getByText(/renova sozinha/).props.children).not.toContain('teste grátis');
  });

  it('does not say "nothing was charged" when the store finished but Pro did not unlock', async () => {
    mockedPurchase.mockResolvedValue('unconfirmed');
    const { findByTestId, getByTestId } = await render(<PaywallScreen navigation={navigation} route={route()} />);
    await findByTestId('paywall-plan-annual');
    await fireEvent.press(getByTestId('paywall-purchase'));
    const text = (await findByTestId('paywall-message')).props.children;
    expect(text).toContain('Restaurar compra');
    expect(text).not.toContain('Nada foi cobrado');
  });

  it('restores a purchase', async () => {
    mockedRestore.mockResolvedValue('restored');
    const { getByTestId, findByTestId } = await render(<PaywallScreen navigation={navigation} route={route()} />);
    await fireEvent.press(getByTestId('paywall-restore'));
    expect((await findByTestId('paywall-message')).props.children).toContain('Assinatura encontrada');
  });

  it('tells a Pro user they already have it', async () => {
    useEntitlementsStore.setState({
      snapshot: { active: true, productId: 'peguei_pro_anual', expiresAt: null, willRenew: true, managementUrl: null, syncedAt: 0 },
    });
    const { findByTestId } = await render(<PaywallScreen navigation={navigation} route={route('generic')} />);
    expect(await findByTestId('paywall-already-pro')).toBeTruthy();
    expect(mockedTrack).not.toHaveBeenCalledWith('paywall_view', expect.anything());
  });

  it('closes on "Agora não"', async () => {
    const { getByTestId } = await render(<PaywallScreen navigation={navigation} route={route()} />);
    await fireEvent.press(getByTestId('paywall-close'));
    expect(goBack).toHaveBeenCalled();
  });
});

describe('paywall copy', () => {
  it('reads the free trial from iOS and Android products', () => {
    expect(trialLabel(annual)).toBe('7 dias');
    expect(trialLabel(monthly)).toBeNull();
    const android = {
      product: {
        introPrice: null,
        defaultOption: { freePhase: { billingPeriod: { unit: 'DAY', value: 7 }, billingCycleCount: 1 } },
      },
    } as never;
    expect(trialLabel(android)).toBe('7 dias');
    expect(periodLabel(1, 'MONTH')).toBe('1 mês');
    expect(periodLabel(3, 'DAY')).toBe('3 dias');
  });
});
