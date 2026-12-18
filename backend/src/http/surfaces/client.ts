import { Router } from 'express';
import { requireActor } from '../../middleware/actor';
import { clientRouter as clientProfileRouter, registerRouter as clientRegisterRouter } from '../../routes/clients';
import { clientRouter as favoritesRouter } from '../../routes/favorites';
import { clientRouter as clientReservationsRouter } from '../../routes/reservations';
import { clientRouter as reviewsRouter } from '../../routes/reviews';
import { clientRouter as notificationsRouter } from '../../routes/notifications';
import { clientRouter as messagesRouter } from '../../routes/messages';
import { clientRouter as taxiRouter } from '../../routes/taxi-bookings';
import { clientRouter as trackingRouter } from '../../routes/missionTracking';
import { clientRouter as driverLocationRouter } from '../../routes/drivers';
import { clientRouter as paymentsRouter } from '../../routes/payments';
import piiRouter from '../../routes/piiRoutes';

/**
 * Surface client.
 * - /register : cr�ation du profil client (auth Clerk requise dans le handler, pas de profil existant requis).
 * - reste : requireActor('client') r�sout req.actor (profil clients).
 */
export const clientSurface = Router();

// Inscription client (pas de garde "profil client existant")
clientSurface.use('/register', clientRegisterRouter);

const protectedRouter = Router();
protectedRouter.use(requireActor('client'));
protectedRouter.use('/profile', clientProfileRouter);
protectedRouter.use('/favorites', favoritesRouter);
protectedRouter.use('/reservations', clientReservationsRouter);
protectedRouter.use('/reviews', reviewsRouter);
protectedRouter.use('/notifications', notificationsRouter);
protectedRouter.use('/messages', messagesRouter);
protectedRouter.use('/taxi', taxiRouter);
protectedRouter.use('/tracking/drivers', driverLocationRouter);
protectedRouter.use('/tracking', trackingRouter);
protectedRouter.use('/privacy', piiRouter);
protectedRouter.use('/payments', paymentsRouter);

clientSurface.use(protectedRouter);
