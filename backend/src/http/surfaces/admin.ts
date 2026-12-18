import { requireActor } from '../../middleware/actor';
import { createSurface } from './createSurface';
import { adminRouter as locationAdminRouter } from '../../routes/location-tracking';

/**
 * Surface admin — `requireActor('admin')` résout `req.actor` depuis le JWT admin.
 * Le back-office est déjà monté sous /api/admin : il sera rattaché ici en
 * phase 6, quand les routes admin auront été extraites du montage historique.
 */
export const adminSurface = createSurface(requireActor('admin'), [
  { path: '/location', router: locationAdminRouter },
]);
