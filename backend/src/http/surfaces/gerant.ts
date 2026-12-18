import { requireActor } from '../../middleware/actor';
import { createSurface } from './createSurface';
import { gerantRouter as profileRouter } from '../../routes/gerants';
import { gerantRouter as payoutsRouter } from '../../routes/payouts';
import { gerantRouter as premiumRouter } from '../../routes/premium';
import partnersRouter from '../../routes/partners';
import uploadRouter from '../../routes/upload';
import { gerantRouter as roomsRouter } from '../../routes/rooms';
import { gerantRouter as notificationsRouter } from '../../routes/notifications';
import { gerantRouter as messagesRouter } from '../../routes/messages';
import { gerantRouter as reservationsRouter } from '../../routes/reservations';

/**
 * Surface g�rant � `requireActor('gerant')` r�sout `req.actor` (profil `gerants`).
 *
 * Phase 4 (en cours) : profil/payouts/premium/partners/uploads/promotions mont�s.
 * Les routes g�rant encore mixtes (rooms, reservations, notifications, messages)
 * seront extraites ensuite pour �viter d'exposer des endpoints d'autres acteurs.
 */
export const gerantSurface = createSurface(requireActor('gerant'), [
  { path: '/profile', router: profileRouter },
  { path: '/payouts', router: payoutsRouter },
  { path: '/premium', router: premiumRouter },
  { path: '/partners', router: partnersRouter },
  { path: '/uploads', router: uploadRouter },
  { path: '/rooms', router: roomsRouter },
  { path: '/notifications', router: notificationsRouter },
  { path: '/messages', router: messagesRouter },
  { path: '/reservations', router: reservationsRouter },
]);
