import { Router } from 'express';
import { listTaxiMarketSettings, upsertTaxiMarketSetting } from '../services/taxiSettings';
import { isMarketCode } from '../config/markets';

const router = Router();

router.get('/taxi-settings', async (_req, res) => {
  try {
    const settings = await listTaxiMarketSettings();
    res.json({ settings });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erreur serveur' });
  }
});

router.put('/taxi-settings/:market', async (req, res) => {
  try {
    const market = String(req.params.market || '').toUpperCase();
    if (!isMarketCode(market)) return res.status(400).json({ error: 'Marché invalide' });
    const pricePerKm = Number(req.body?.price_per_km);
    if (!Number.isFinite(pricePerKm) || pricePerKm <= 0) {
      return res.status(400).json({ error: 'Prix par km invalide' });
    }
    const updatedBy = (req as any).admin?.id || (req as any).user?.id || null;
    const setting = await upsertTaxiMarketSetting({ market, price_per_km: pricePerKm, updated_by: updatedBy });
    res.json({ setting });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Erreur serveur' });
  }
});

export default router;
