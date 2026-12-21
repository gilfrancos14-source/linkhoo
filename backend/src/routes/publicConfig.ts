import { Router } from 'express';
import { getPublicGoogleMapsKeys } from '../config/distanceProvider';

const router = Router();

// Clés publiques Google Maps (configurables par l'admin). Aucune clé serveur.
router.get('/maps', async (_req, res) => {
  const keys = await getPublicGoogleMapsKeys();
  res.json({
    success: true,
    data: {
      browserApiKey: keys.browserApiKey,
      mobileApiKey: keys.mobileApiKey,
      iosApiKey: keys.iosApiKey,
    },
  });
});

export default router;
