import { Router } from 'express';
import { requireActor } from '../../middleware/actor';
import { chauffeurAuthRouter, chauffeurProfileRouter, chauffeurDocumentsRouter, chauffeurMissionsRouter } from '../../routes/drivers';
import { chauffeurRouter as payoutsRouter } from '../../routes/driverPayouts';
import { chauffeurRouter as trackingRouter } from '../../routes/missionTracking';
import { chauffeurRouter as messagesRouter } from '../../routes/messages';
import { chauffeurRouter as locationRouter } from '../../routes/location-tracking';
import { chauffeurRouter as missionActionsRouter } from '../../routes/taxi-bookings';

/**
 * Surface chauffeur (phase 5).
 * - /auth/* : inscription + connexion (public / jeton inscription, pas d'acteur chauffeur requis).
 * - reste : requireActor('chauffeur') (JWT chauffeur, jamais driverId body/query).
 */
export const chauffeurSurface = Router();

chauffeurSurface.use('/auth', chauffeurAuthRouter);

const protectedRouter = Router();
protectedRouter.use(requireActor('chauffeur'));
protectedRouter.use('/profile', chauffeurProfileRouter);
protectedRouter.use('/documents', chauffeurDocumentsRouter);
protectedRouter.use('/missions', chauffeurMissionsRouter);
protectedRouter.use('/missions', missionActionsRouter);
protectedRouter.use('/payouts', payoutsRouter);
protectedRouter.use('/location', locationRouter);
protectedRouter.use('/tracking', trackingRouter);
protectedRouter.use('/messages', messagesRouter);

chauffeurSurface.use(protectedRouter);
