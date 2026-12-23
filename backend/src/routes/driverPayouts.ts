import { Router, Request, Response, NextFunction } from 'express';
import { body } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { requireDriverAuth, getDriverIdentity } from '../middleware/driverAuth';
import { PaymentServiceError } from '../payments/errors';
import {
  computeDriverBalance,
  getDriverPayoutSettings,
  hasValidDriverPayoutDestination,
  listDriverPayouts,
  missingDriverPayoutFields,
  requestDriverWithdrawal,
  saveDriverPayoutSettings,
} from '../services/driverPayouts';
import { PAWAPAY_MARKETS } from '../payments/pawapay/config';
import { CINETPAY_MARKETS } from '../payments/cinetpay/config';
import { isOnlinePaymentSupported, resolvePaymentProvider } from '../payments/provider';
import { MARKET_CODES } from '../config/markets';

const router = Router();

function requireDriverId(req: Request, res: Response): string | null {
  const id = getDriverIdentity(req)?.id;
  if (!id) {
    res.status(401).json({ error: 'Driver authentication required' });
    return null;
  }
  return id;
}

function handleError(error: unknown, res: Response, next: NextFunction) {
  if (error instanceof PaymentServiceError) {
    res.status(error.status).json({ error: error.message, code: error.code, details: error.details });
    return;
  }
  // PawaPay config errors should be explicit for mobile/backend operators.
  const anyErr = error as any;
  if (anyErr?.name === 'PawapayConfigError') {
    res.status(503).json({ error: anyErr.message || 'PawaPay not configured', code: anyErr.code || 'PAWAPAY_NOT_CONFIGURED' });
    return;
  }
  if (anyErr?.name === 'CinetpayConfigError') {
    res.status(503).json({ error: anyErr.message || 'CinetPay not configured', code: anyErr.code || 'CINETPAY_NOT_CONFIGURED' });
    return;
  }
  if (anyErr?.name === 'CinetpayTransferConfigError') {
    res.status(503).json({ error: anyErr.message || 'CinetPay transfer not configured', code: anyErr.code || 'CINETPAY_TRANSFER_NOT_CONFIGURED' });
    return;
  }
  next(error);
}

function settingsResponse(settings: any) {
  const verified = hasValidDriverPayoutDestination(settings);
  return {
    market: settings.market,
    method: settings.payout_method,
    phone: settings.payout_phone,
    provider: settings.payout_provider,
    holder_name: settings.payout_holder_name,
    verified,
    verified_at: settings.payout_verified_at,
    missing_fields: missingDriverPayoutFields(settings),
  };
}

// GET /api/driver-payouts/markets (source of truth for mobile)
router.get('/markets', requireDriverAuth, async (_req: Request, res: Response) => {
  const markets = MARKET_CODES
    .filter((code) => isOnlinePaymentSupported(code))
    .map((code) => {
      const provider = resolvePaymentProvider(code);
      const cfg =
        provider === 'cinetpay'
          ? CINETPAY_MARKETS[code]
          : PAWAPAY_MARKETS[code];
      return {
        code,
        provider,
        currency: cfg.currency,
        providers: cfg.providers,
        onlinePaymentEnabled: cfg.onlinePaymentEnabled,
      };
    });
  return res.json({ markets });
});

// GET /api/driver-payouts/settings
router.get('/settings', requireDriverAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const driverId = requireDriverId(req, res);
    if (!driverId) return;
    const settings = await getDriverPayoutSettings(driverId);
    if (!settings) return res.status(404).json({ error: 'Chauffeur introuvable' });
    return res.json(settingsResponse(settings));
  } catch (error) {
    handleError(error, res, next);
  }
});

// PUT /api/driver-payouts/settings
router.put('/settings',
  requireDriverAuth,
  [
    body('method').equals('mobile_money').withMessage('method must be mobile_money'),
    body('phone').notEmpty().withMessage('phone is required'),
    body('provider').notEmpty().withMessage('provider is required'),
    body('holder_name').notEmpty().withMessage('holder_name is required'),
    body('market').optional().isString(),
    validateRequest
  ],
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const driverId = requireDriverId(req, res);
      if (!driverId) return;
      const settings = await saveDriverPayoutSettings(driverId, {
        method: 'mobile_money',
        phone: req.body.phone,
        provider: req.body.provider,
        holder_name: req.body.holder_name,
        market: req.body.market,
      });
      return res.json(settingsResponse(settings));
    } catch (error) {
      handleError(error, res, next);
    }
  }
);

// GET /api/driver-payouts/balance
router.get('/balance', requireDriverAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const driverId = requireDriverId(req, res);
    if (!driverId) return;
    const balance = await computeDriverBalance(driverId);
    return res.json(balance);
  } catch (error) {
    handleError(error, res, next);
  }
});

// GET /api/driver-payouts (history)
router.get('/', requireDriverAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const driverId = requireDriverId(req, res);
    if (!driverId) return;
    const payouts = await listDriverPayouts(driverId);
    return res.json(payouts.map((p) => ({
      id: p.id,
      reference: p.reference,
      gross_amount: Number(p.gross_amount),
      net_amount: Number(p.net_amount),
      currency: p.currency,
      status: p.status,
      failure_code: p.failure_code,
      requested_at: p.requested_at,
      paid_at: p.paid_at,
      created_at: p.created_at,
      destination_phone: p.destination_phone,
      destination_provider: p.destination_provider,
    })));
  } catch (error) {
    handleError(error, res, next);
  }
});

// POST /api/driver-payouts/withdrawals
router.post('/withdrawals',
  requireDriverAuth,
  [
    body('amount').optional().isInt({ min: 1 }).withMessage('amount must be a positive integer'),
    validateRequest
  ],
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const driverId = requireDriverId(req, res);
      if (!driverId) return;
      const result = await requestDriverWithdrawal(driverId, req.body.amount);
      return res.status(201).json({
        payout: {
          id: result.payout.id,
          reference: result.payout.reference,
          net_amount: Number(result.payout.net_amount),
          currency: result.payout.currency,
          status: result.payout.status,
          failure_code: result.payout.failure_code,
          failure_message: result.payout.failure_message,
          requested_at: result.payout.requested_at,
          paid_at: result.payout.paid_at,
        },
        balance: result.balance,
      });
    } catch (error) {
      handleError(error, res, next);
    }
  }
);

export const chauffeurRouter = router;
export default router;
