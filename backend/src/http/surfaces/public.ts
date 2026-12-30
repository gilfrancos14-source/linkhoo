import { createSurface } from './createSurface';
import { publicRouter as roomsPublicRouter } from '../../routes/rooms';
import { publicRouter as categoriesPublicRouter } from '../../routes/categories';
import { publicRouter as bannersPublicRouter } from '../../routes/banners';
import { publicRouter as eventsPublicRouter } from '../../routes/events';
import { publicRouter as tourismPublicRouter } from '../../routes/tourism';
import { publicRouter as escapadesPublicRouter } from '../../routes/escapades';
import { publicRouter as reviewsPublicRouter } from '../../routes/reviews';
import { publicRouter as reservationsPublicRouter } from '../../routes/reservations';
import discoverRouter from '../../routes/discover';
import receiptsRouter from '../../routes/receipts';
import geocodeRouter from '../../routes/geocode';
import newsletterRouter from '../../routes/newsletter';
import contactRouter from '../../routes/contact';
import translationsRouter from '../../routes/translations';
import publicConfigRouter from '../../routes/publicConfig';
import { publicRouter as taxiPublicRouter } from '../../routes/taxi-bookings';

/**
 * Surface publique — aucune authentification requise.
 *
 * Seules les lectures (et les actions publiques : newsletter, contact,
 * signalement de traduction, reçu par jeton) y sont montées. Les écritures
 * de contenus iront sous `/api/admin/*` en phase 6 ; les alias historiques
 * restent servis par `http/legacy.ts` jusqu'à la phase 7.
 */
export const publicSurface = createSurface(null, [
  { path: '/rooms', router: roomsPublicRouter },
  { path: '/categories', router: categoriesPublicRouter },
  { path: '/banners', router: bannersPublicRouter },
  { path: '/events', router: eventsPublicRouter },
  { path: '/tourism', router: tourismPublicRouter },
  { path: '/escapades', router: escapadesPublicRouter },
  { path: '/discover', router: discoverRouter },
  { path: '/reviews', router: reviewsPublicRouter },
  { path: '/reservations', router: reservationsPublicRouter },
  { path: '/receipts', router: receiptsRouter },
  { path: '/geocode', router: geocodeRouter },
  { path: '/newsletter', router: newsletterRouter },
  { path: '/contact', router: contactRouter },
  { path: '/translations', router: translationsRouter },
  { path: '/config', router: publicConfigRouter },
  { path: '/taxi', router: taxiPublicRouter },
]);
