import type { Express, Request, RequestHandler } from 'express';
import { requireClerkAuth } from '../middleware/clerkAuth';
import roomsRouter from '../routes/rooms';
import categoriesRouter from '../routes/categories';
import bannersRouter from '../routes/banners';
import eventsRouter from '../routes/events';
import tourismRouter from '../routes/tourism';
import escapadesRouter from '../routes/escapades';
import translationsRouter from '../routes/translations';
import reservationsRouter from '../routes/reservations';
import newsletterRouter from '../routes/newsletter';
import contactRouter from '../routes/contact';
import notificationsRouter from '../routes/notifications';
import gerantsRouter from '../routes/gerants';
import partnersRouter from '../routes/partners';
import clientsRouter from '../routes/clients';
import favoritesRouter from '../routes/favorites';
import reviewsRouter from '../routes/reviews';
import premiumRouter from '../routes/premium';
import paymentsRouter from '../routes/payments';
import payoutsRouter from '../routes/payouts';
import driverPayoutsRouter from '../routes/driverPayouts';
import missionTrackingRouter from '../routes/missionTracking';
import receiptsRouter from '../routes/receipts';
import discoverRouter from '../routes/discover';
import adminRouter from '../routes/admin';
import promotionRouter from '../routes/promotionRoutes';
import piiRouter from '../routes/piiRoutes';
import driversRouter from '../routes/drivers';
import taxiBookingsRouter from '../routes/taxi-bookings';
import geocodeRouter from '../routes/geocode';
import messagesRouter from '../routes/messages';
import locationTrackingRouter from '../routes/location-tracking';

export interface LegacyRouteLimiters {
  driverLoginLimiter: RequestHandler;
  adminLoginLimiter: RequestHandler;
}

/**
 * Fin de la fenêtre de dépréciation des alias : 4 semaines après la mise en
 * service des surfaces canoniques (décision validée, voir docs/api-acteurs.md).
 */
export const LEGACY_SUNSET_HTTP_DATE = 'Fri, 15 Jan 2027 23:59:59 GMT';

type LegacyAliasHit = { count: number; lastHitAt: string; successor: string; method: string; path: string };
const legacyAliasHits = new Map<string, LegacyAliasHit>();

export function getLegacyAliasStats() {
  return Array.from(legacyAliasHits.values()).sort((a, b) => b.count - a.count);
}


type AliasSuccessor = string | ((req: Request) => string);

interface AliasRule {
  /** Chemin canonique sur la surface acteur (ou fonction si l'id est dynamique). */
  successor: AliasSuccessor;
  /** Restreint l'avertissement à la méthode/au sous-chemin effectivement migré. */
  applies?: (req: Request) => boolean;
}

interface LegacyAlias {
  path: string;
  router: RequestHandler;
  rules: readonly AliasRule[];
  guards?: readonly RequestHandler[];
}

/** `req.path` relatif au point de montage, sans slash final superflu. */
function relativePath(req: Request): string {
  const path = req.path;
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

const isGet = (req: Request): boolean => req.method === 'GET' || req.method === 'HEAD';

const isGetOn = (target: string) => (req: Request): boolean =>
  isGet(req) && relativePath(req) === target;

const isMethodOn = (method: string, target: string) => (req: Request): boolean =>
  req.method === method && relativePath(req) === target;

/**
 * Mappe un alias dont seuls le préfixe change (`/api/favorites/:id` →
 * `/api/client/favorites/:id`).
 */
const mapSuffix =
  (targetPrefix: string): AliasSuccessor =>
  (req) => {
    const suffix = relativePath(req);
    return suffix === '/' ? targetPrefix : `${targetPrefix}${suffix}`;
  };

/** Mappe un alias dont le préfixe et le chemin interne changent. */
const rewritePath =
  (pattern: RegExp, target: (id: string) => string): AliasSuccessor =>
  (req) => {
    const match = relativePath(req).match(pattern);
    return match ? target(match[1]) : target('');
  };

/**
 * Marque un alias historique comme déprécié quand la route canonique existe
 * déjà sur sa surface acteur (`Deprecation`, `Sunset`, `Link`).
 *
 * Les préfixes legacy regroupent parfois plusieurs acteurs : chaque règle
 * cible uniquement les méthodes/sous-chemins réellement migrés. Les routes non
 * migrées conservent leur montage sans en-tête de dépréciation.
 */
function deprecateAlias(rules: readonly AliasRule[]): RequestHandler {
  return (req, res, next) => {
    const rule = rules.find((candidate) => candidate.applies?.(req) ?? true);
    if (rule) {
      const successor =
        typeof rule.successor === 'function' ? rule.successor(req) : rule.successor;
      res.setHeader('Deprecation', 'true');
      res.setHeader('Sunset', LEGACY_SUNSET_HTTP_DATE);
      res.setHeader('Link', `<${successor}>; rel="successor-version"`);
      const key = req.method + ' ' + req.baseUrl + relativePath(req) + ' -> ' + successor;
      const prev = legacyAliasHits.get(key);
      legacyAliasHits.set(key, {
        count: (prev?.count ?? 0) + 1,
        lastHitAt: new Date().toISOString(),
        successor,
        method: req.method,
        path: req.baseUrl + (relativePath(req) || '/'),
      });
    }
    next();
  };
}

const RESERVATION_ID_PATH = /^\/([^/]+)$/;
const RESERVATION_CANCEL_PATH = /^\/([^/]+)\/cancel$/;
const RESERVATION_PAYMENT_PATH = /^\/([^/]+)\/payment$/;
const RESERVATION_RESERVED_SEGMENTS = new Set([
  '/check',
  '/mine',
  '/client',
  '/gerant-pending',
]);

const VEHICLE_DETAIL_PATH = /^\/vehicle\/([^/]+)$/;
const MISSION_SUMMARY_PATH = /^\/missions\/([^/]+)\/summary$/;
const MISSION_PAYMENT_PATH = /^\/missions\/([^/]+)\/payment-session$/;
const MISSION_RATING_PATH = /^\/missions\/([^/]+)\/rating$/;
const CLIENT_NOTIFICATION_READ_PATH = /^\/client\/([^/]+)\/read$/;

/**
 * Montages historiques (URLs « plates » : /api/rooms, /api/reservations…).
 *
 * Conservés à l'identique pendant la migration vers les surfaces par acteur
 * (/api/public, /api/client, /api/gerant, /api/admin, /api/chauffeur).
 * À retirer en phase 7, après la fenêtre de dépréciation (4 semaines).
 *
 * Les routes techniques partagées (/api/auth, /api/webhooks, /api/media,
 * /api/health) ne sont pas « legacy » et restent montées dans index.ts.
 */
const LEGACY_ALIASES: readonly LegacyAlias[] = [
  {
    path: '/api/rooms',
    router: roomsRouter,
    rules: [
      {
        successor: '/api/public/rooms',
        applies: (req) => isGet(req) && relativePath(req) !== '/mine',
      },
      { successor: '/api/gerant/rooms/mine', applies: isGetOn('/mine') },
      { successor: '/api/gerant/rooms', applies: isMethodOn('POST', '/') },
      { successor: mapSuffix('/api/gerant/rooms'), applies: (req) => req.method === 'PUT' && /^\/[^/]+$/.test(relativePath(req)) },
      { successor: mapSuffix('/api/gerant/rooms'), applies: (req) => req.method === 'DELETE' && /^\/[^/]+$/.test(relativePath(req)) },
      { successor: mapSuffix('/api/gerant/rooms'), applies: (req) => req.method === 'PATCH' && /^\/[^/]+\/toggle$/.test(relativePath(req)) },
    ],
  },
  {
    path: '/api/categories',
    router: categoriesRouter,
    rules: [
      { successor: '/api/public/categories', applies: isGet },
      { successor: '/api/admin/categories', applies: (req) => req.method === 'POST' && relativePath(req) === '/' },
      { successor: (req) => `/api/admin/categories${relativePath(req)}`, applies: (req) => (req.method === 'PUT' || req.method === 'DELETE') && /^\/[^/]+$/.test(relativePath(req)) },
    ],
  },
  {
    path: '/api/banners',
    router: bannersRouter,
    rules: [
      { successor: '/api/public/banners', applies: isGet },
      { successor: '/api/admin/banners', applies: (req) => req.method === 'POST' && relativePath(req) === '/' },
      { successor: (req) => `/api/admin/banners${relativePath(req)}`, applies: (req) => (req.method === 'PUT' || req.method === 'DELETE') && /^\/[^/]+$/.test(relativePath(req)) },
    ],
  },
  {
    path: '/api/events',
    router: eventsRouter,
    rules: [
      { successor: '/api/public/events', applies: isGet },
      { successor: '/api/admin/events', applies: (req) => req.method === 'POST' && relativePath(req) === '/' },
      { successor: (req) => `/api/admin/events${relativePath(req)}`, applies: (req) => (req.method === 'PUT' || req.method === 'DELETE') && /^\/[^/]+$/.test(relativePath(req)) },
    ],
  },
  {
    path: '/api/tourism',
    router: tourismRouter,
    rules: [
      { successor: '/api/public/tourism', applies: isGet },
      { successor: '/api/admin/tourism', applies: (req) => req.method === 'POST' && relativePath(req) === '/' },
      { successor: (req) => `/api/admin/tourism${relativePath(req)}`, applies: (req) => (req.method === 'PUT' || req.method === 'DELETE') && /^\/[^/]+$/.test(relativePath(req)) },
    ],
  },
  {
    path: '/api/escapades',
    router: escapadesRouter,
    rules: [
      { successor: '/api/public/escapades', applies: isGet },
      { successor: '/api/admin/escapades', applies: (req) => req.method === 'POST' && relativePath(req) === '/' },
      { successor: (req) => `/api/admin/escapades${relativePath(req)}`, applies: (req) => (req.method === 'PUT' || req.method === 'DELETE') && /^\/[^/]+$/.test(relativePath(req)) },
    ],
  },
  {
    path: '/api/translations',
    router: translationsRouter,
    rules: [{ successor: '/api/public/translations/report' }],
  },
  {
    path: '/api/reservations',
    router: reservationsRouter,
    rules: [
      { successor: '/api/public/reservations/check', applies: isGetOn('/check') },
      { successor: '/api/client/reservations', applies: isGetOn('/mine') },
      {
        successor: '/api/client/reservations?view=summary',
        applies: isGetOn('/client'),
      },
      { successor: '/api/client/reservations', applies: isMethodOn('POST', '/') },
      {
        successor: rewritePath(
          RESERVATION_CANCEL_PATH,
          (id) => `/api/client/reservations/${id}/cancel`,
        ),
        applies: (req) =>
          req.method === 'POST' && RESERVATION_CANCEL_PATH.test(relativePath(req)),
      },
      {
        successor: rewritePath(
          RESERVATION_PAYMENT_PATH,
          (id) => `/api/client/reservations/${id}/payment`,
        ),
        applies: (req) =>
          req.method === 'POST' && RESERVATION_PAYMENT_PATH.test(relativePath(req)),
      },
      {
        successor: rewritePath(
          RESERVATION_ID_PATH,
          (id) => `/api/client/reservations/${id}`,
        ),
        applies: (req) => {
          if (!isGet(req)) return false;
          const path = relativePath(req);
          return (
            RESERVATION_ID_PATH.test(path) && !RESERVATION_RESERVED_SEGMENTS.has(path)
          );
        },
      },
      {
        successor: rewritePath(
          RESERVATION_ID_PATH,
          (id) => `/api/gerant/reservations/${id}`,
        ),
        applies: (req) => {
          if (req.method !== 'PATCH') return false;
          const path = relativePath(req);
          return (
            RESERVATION_ID_PATH.test(path) && !RESERVATION_RESERVED_SEGMENTS.has(path)
          );
        },
      },
      {
        successor: '/api/client/reservations/payment/confirm',
        applies: (req) => req.method === 'POST' && relativePath(req) === '/payment/confirm',
      },
    ],
  },
  {
    path: '/api/reviews',
    router: reviewsRouter,
    rules: [
      {
        successor: '/api/public/reviews',
        applies: (req) => isGet(req) && relativePath(req) !== '/mine',
      },
      { successor: '/api/client/reviews/mine', applies: isGetOn('/mine') },
      { successor: '/api/client/reviews', applies: isMethodOn('POST', '/') },
    ],
  },
  {
    path: '/api/receipts',
    router: receiptsRouter,
    rules: [{ successor: '/api/public/receipts', applies: isGet }],
  },
  {
    path: '/api/discover',
    router: discoverRouter,
    rules: [{ successor: '/api/public/discover', applies: isGet }],
  },
  {
    path: '/api/geocode',
    router: geocodeRouter,
    rules: [{ successor: '/api/public/geocode', applies: isGet }],
  },
  {
    path: '/api/newsletter',
    router: newsletterRouter,
    rules: [{ successor: '/api/public/newsletter' }],
  },
  {
    path: '/api/contact',
    router: contactRouter,
    rules: [{ successor: '/api/public/contact' }],
  },
  {
    path: '/api/notifications',
    router: notificationsRouter,
    rules: [
      { successor: '/api/client/notifications', applies: isGetOn('/client') },
      {
        successor: rewritePath(
          CLIENT_NOTIFICATION_READ_PATH,
          (id) => `/api/client/notifications/${id}/read`,
        ),
        applies: (req) =>
          req.method === 'PATCH' &&
          CLIENT_NOTIFICATION_READ_PATH.test(relativePath(req)),
      },
      { successor: '/api/gerant/notifications', applies: isGetOn('/') },
      {
        successor: (req) => `/api/gerant/notifications${relativePath(req)}`,
        applies: (req) => req.method === 'PATCH' && /^\/[^/]+\/read$/.test(relativePath(req)),
      },
      {
        successor: '/api/gerant/notifications/client',
        applies: (req) => req.method === 'POST' && relativePath(req) === '/client',
      },
    ],
  },
  {
    path: '/api/gerants',
    router: gerantsRouter,
    rules: [
      {
        successor: '/api/gerant/profile',
        applies: (req) =>
          (req.method === 'GET' || req.method === 'PATCH') && relativePath(req) === '/me',
      },
      {
        successor: '/api/gerant/profile/property-address',
        applies: (req) => req.method === 'PATCH' && /^\/[^/]+\/property-address$/.test(relativePath(req)),
      },
      {
        successor: '/api/gerant/profile/verification-status',
        applies: (req) => req.method === 'GET' && /^\/[^/]+\/verification-status$/.test(relativePath(req)),
      },
      {
        successor: '/api/gerant/profile/submit-verification',
        applies: (req) => req.method === 'POST' && /^\/[^/]+\/submit-verification$/.test(relativePath(req)),
      },
      {
        successor: '/api/gerant/profile/documents',
        applies: (req) => req.method === 'GET' && /^\/[^/]+\/documents$/.test(relativePath(req)),
      },
      {
        successor: '/api/gerant/profile/documents',
        applies: (req) => req.method === 'POST' && /^\/[^/]+\/documents$/.test(relativePath(req)),
      },
      {
        successor: (req) => {
          const m = relativePath(req).match(/^\/[^/]+\/documents\/([^/]+)$/);
          return m ? `/api/gerant/profile/documents/${m[1]}` : '/api/gerant/profile/documents/:docId';
        },
        applies: (req) => req.method === 'DELETE' && /^\/[^/]+\/documents\/[^/]+$/.test(relativePath(req)),
      },
    ],
    guards: [requireClerkAuth],
  },
  {
    path: '/api/partners',
    router: partnersRouter,
    rules: [{ successor: mapSuffix('/api/gerant/partners') }],
  },
  {
    path: '/api/clients',
    router: clientsRouter,
    rules: [
      {
        successor: '/api/client/profile',
        applies: (req) =>
          (req.method === 'GET' || req.method === 'PATCH') && relativePath(req) === '/me',
      },
      {
        successor: '/api/client/register',
        applies: (req) => req.method === 'POST' && relativePath(req) === '/',
      },
    ],
    guards: [requireClerkAuth],
  },
  {
    path: '/api/favorites',
    router: favoritesRouter,
    rules: [{ successor: mapSuffix('/api/client/favorites') }],
    guards: [requireClerkAuth],
  },
  {
    path: '/api/messages',
    router: messagesRouter,
    rules: [
      {
        successor: '/api/client/messages/conversations',
        applies: (req) =>
          (isGet(req) || req.method === 'POST') && relativePath(req) === '/conversations',
      },
      {
        successor: '/api/client/messages/unread',
        applies: isGetOn('/unread'),
      },
      { successor: '/api/gerant/messages/conversations', applies: isGetOn('/gerant/conversations') },
      { successor: '/api/gerant/messages/unread', applies: isGetOn('/gerant/unread') },
    ],
  },
  {
    path: '/api/premium',
    router: premiumRouter,
    rules: [{ successor: mapSuffix('/api/gerant/premium') }],
  },
  // Multi-acteurs (client/gérant/admin) : surface gérant à venir avant dépréciation.
  { path: '/api/payments', router: paymentsRouter, rules: [] },
  {
    path: '/api/payouts',
    router: payoutsRouter,
    rules: [{ successor: mapSuffix('/api/gerant/payouts') }],
    guards: [requireClerkAuth],
  },
  {
    path: '/api/driver-payouts',
    router: driverPayoutsRouter,
    rules: [
      {
        successor: (req) => `/api/chauffeur/payouts${relativePath(req) === '/' ? '' : relativePath(req)}`,
        applies: () => true,
      },
    ],
  },
  // Client + chauffeur : alias partagé, non déprécié avant la surface chauffeur.
  {
    path: '/api/mission-tracking',
    router: missionTrackingRouter,
    rules: [
      {
        successor: (req) => {
          const m = relativePath(req).match(/^\/([^/]+)\/location$/);
          return m ? `/api/chauffeur/tracking/${m[1]}/location` : '/api/chauffeur/tracking/:missionId/location';
        },
        applies: (req) => req.method === 'POST' && /^\/[^/]+\/location$/.test(relativePath(req)),
      },
    ],
  },
  // Routeur chauffeur (le limiteur de login reste monté sur /login uniquement)
  {
    path: '/api/drivers',
    router: driversRouter,
    rules: [],
  },
  {
    path: '/api/taxi-bookings',
    router: taxiBookingsRouter,
    rules: [
      {
        successor: '/api/client/taxi/vehicles',
        applies: isGetOn('/available-vehicles'),
      },
      {
        successor: rewritePath(VEHICLE_DETAIL_PATH, (id) => `/api/client/taxi/vehicles/${id}`),
        applies: (req) => isGet(req) && VEHICLE_DETAIL_PATH.test(relativePath(req)),
      },
      {
        successor: '/api/client/taxi/missions',
        applies: (req) =>
          (isMethodOn('POST', '/create-mission')(req) ||
            isGetOn('/client-missions')(req)),
      },
      {
        successor: rewritePath(
          MISSION_SUMMARY_PATH,
          (id) => `/api/client/taxi/missions/${id}/summary`,
        ),
        applies: (req) => isGet(req) && MISSION_SUMMARY_PATH.test(relativePath(req)),
      },
      {
        successor: rewritePath(
          MISSION_PAYMENT_PATH,
          (id) => `/api/client/taxi/missions/${id}/payment-session`,
        ),
        applies: (req) =>
          req.method === 'POST' && MISSION_PAYMENT_PATH.test(relativePath(req)),
      },
      {
        successor: rewritePath(
          MISSION_RATING_PATH,
          (id) => `/api/client/taxi/missions/${id}/rating`,
        ),
        applies: (req) =>
          req.method === 'POST' && MISSION_RATING_PATH.test(relativePath(req)),
      },
    ],
  },
  {
    path: '/api/location-tracking',
    router: locationTrackingRouter,
    rules: [
      { successor: '/api/admin/location/stats', applies: (req) => req.method === 'GET' && relativePath(req) === '/stats' },
      { successor: '/api/admin/location/cleanup', applies: (req) => req.method === 'DELETE' && relativePath(req) === '/cleanup' },
      { successor: '/api/chauffeur/location', applies: (req) => req.method === 'POST' && relativePath(req) === '/update-location' },
      { successor: '/api/chauffeur/location/availability', applies: (req) => req.method === 'PATCH' && relativePath(req) === '/availability' },
    ],
  },
  // Back-office (limiteur de /login puis routeur complet)
  { path: '/api/admin', router: adminRouter, rules: [] },
  // Sécurité / démonstration (à implémenter ou retirer — voir doc)
  {
    path: '/api/pii',
    router: piiRouter,
    rules: [
      {
        successor: (req) => `/api/client/privacy${relativePath(req)}`,
        applies: () => true,
      },
    ],
  },
  // Promotion: API d�mo � impl�menter r�ellement (d�cision valid�e), non d�pr�ci�e.
  { path: '/api/promotion', router: promotionRouter, rules: [] },
];

export function mountLegacyRoutes(
  app: Express,
  limiters: LegacyRouteLimiters,
  options?: { skipPaths?: readonly string[] },
): void {
  const skip = new Set(options?.skipPaths ?? []);
  const loginLimiters: Record<string, RequestHandler> = {
    '/api/drivers': limiters.driverLoginLimiter,
    '/api/admin': limiters.adminLoginLimiter,
  };

  for (const alias of LEGACY_ALIASES) {
    if (skip.has(alias.path)) continue;
    const loginLimiter = loginLimiters[alias.path];
    if (loginLimiter) {
      app.use(`${alias.path}/login`, loginLimiter);
    }
    if (alias.guards && alias.guards.length > 0) {
      app.use(
        alias.path,
        deprecateAlias(alias.rules),
        ...alias.guards,
        alias.router,
      );
    } else if (alias.rules.length > 0) {
      app.use(alias.path, deprecateAlias(alias.rules), alias.router);
    } else {
      app.use(alias.path, alias.router);
    }
  }
}
