import { dbAdmin } from '../../config/db';
import type { MarketCode } from '../../config/markets';
import { getCinetpayConfig, getMarketPaymentConfig, isMarketSupported, CinetpayConfigError } from './config';
import { CinetpayClient } from './client';
import { logger } from '../../lib/logger';
import { paymentReturnBaseUrl, isHttpsUrl } from '../returnUrl';

export interface CinetpayCheckoutInput {
  paymentId: string;
  reference: string;
  market: MarketCode;
  amountXof: number;
  description: string;
  returnPath: string;
  failurePath: string;
  metadata?: Record<string, unknown>;
}

export interface CinetpayCheckoutResult {
  reference: string;
  checkoutUrl: string;
  redirectUrl: string;
  checkoutId: string;
  amount: number;
  currency: string;
  amountXof: number;
  fxRate: number;
  expiresAt: string;
}

async function resolveFxRate(market: MarketCode, currency: string): Promise<number> {
  if (currency === 'XOF') return 1;
  const { data, error } = await dbAdmin
    .from('fx_rates')
    .select('rate')
    .eq('base_currency', 'XOF')
    .eq('quote_currency', currency)
    .lte('effective_at', new Date().toISOString())
    .order('effective_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) {
    throw new CinetpayConfigError('FX_RATE_MISSING', `Aucun taux XOF->${currency} disponible pour ${market}.`);
  }
  const rate = Number(data.rate);
  if (!Number.isFinite(rate) || rate <= 0) throw new CinetpayConfigError('FX_RATE_MISSING', `Taux XOF->${currency} invalide.`);
  return rate;
}

export async function createCinetpayCheckout(input: CinetpayCheckoutInput): Promise<CinetpayCheckoutResult> {
  const config = getCinetpayConfig();
  const marketConfig = getMarketPaymentConfig(input.market);
  if (!isMarketSupported(input.market)) {
    throw new CinetpayConfigError('MARKET_NOT_SUPPORTED', `Le marché ${input.market} n'est pas supporté par CinetPay.`);
  }
  const fxRate = await resolveFxRate(input.market, marketConfig.currency);
  const amount = Math.round(input.amountXof * fxRate);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new CinetpayConfigError('AMOUNT_OUT_OF_RANGE', 'Montant invalide.');
  }

  const publicBaseUrl = paymentReturnBaseUrl();
  if (!isHttpsUrl(publicBaseUrl, process.env)) {
    const isDev = process.env.NODE_ENV === 'development';
    const isLocalhost = /localhost(:\d+)?$/.test(publicBaseUrl);
    if (!isDev || !isLocalhost) {
      throw new CinetpayConfigError('RETURN_URL_NOT_HTTPS', "CinetPay exige une URL de retour HTTPS publique.");
    }
  }
  const returnUrl = `${publicBaseUrl}${input.returnPath}?reference=${encodeURIComponent(input.reference)}`;
  const notifyUrl = `${publicBaseUrl}/api/payments/cinetpay/notify`;
  const client = new CinetpayClient(config);

  const provisionalExpiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
  const { error: reserveError } = await dbAdmin.from('payments').update({
    amount, currency: marketConfig.currency, amount_xof: input.amountXof, fx_rate: fxRate,
    expires_at: provisionalExpiresAt, updated_at: new Date().toISOString(), provider: 'cinetpay',
  }).eq('id', input.paymentId);
  if (reserveError) throw new CinetpayConfigError('CHECKOUT_PERSIST_FAILED', reserveError.message);

  const resp = await client.initPayment({
    transaction_id: input.reference,
    amount,
    currency: marketConfig.currency,
    description: (input.description || 'Paiement Linkehoo').slice(0, 100),
    return_url: returnUrl,
    notify_url: notifyUrl,
    metadata: JSON.stringify({ ...(input.metadata || {}), paymentId: input.paymentId, returnPath: input.returnPath, failurePath: input.failurePath }),
    channels: 'ALL',
  });

  if (resp.code !== '201' || !resp.data?.payment_url) {
    logger.warn('CinetPay checkout refusé', { code: resp.code, message: resp.message, reference: input.reference });
    throw new CinetpayConfigError('CINETPAY_REJECTED', `CinetPay a refusé le paiement : ${resp.message || resp.code}`);
  }

  const checkoutUrl = resp.data.payment_url;
  const checkoutId = resp.data.payment_token || input.reference;
  const { error: updateError } = await dbAdmin.from('payments').update({
    checkout_url: checkoutUrl,
    pawapay_checkout_id: checkoutId, // réutilise la colonne existante comme id provider
    pawapay_status: 'PENDING',
    status: 'pending',
    updated_at: new Date().toISOString(),
  }).eq('id', input.paymentId);
  if (updateError) logger.warn('Impossible de finaliser le checkout CinetPay en base', { error: updateError, reference: input.reference });

  logger.info('Checkout CinetPay créé', { reference: input.reference, amount, currency: marketConfig.currency });
  return { reference: input.reference, checkoutUrl, redirectUrl: checkoutUrl, checkoutId, amount, currency: marketConfig.currency, amountXof: input.amountXof, fxRate, expiresAt: provisionalExpiresAt };
}
