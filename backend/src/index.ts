import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { createRateLimitStore } from './utils/rateLimitStore';
import { skipWriteQuota, userOrIpKey } from './utils/rateLimiters';
import { usesAdminCookie } from './utils/adminCookie';
import { errorHandler } from './middleware/errorHandler';
import { requireClerkAuth } from './middleware/clerkAuth';
import type { RawBodyRequest } from './types/express';
import roomsRouter from './routes/rooms';
import categoriesRouter from './routes/categories';
import bannersRouter from './routes/banners';
import eventsRouter from './routes/events';
import tourismRouter from './routes/tourism';
import escapadesRouter from './routes/escapades';
import translationsRouter from './routes/translations';
import reservationsRouter from './routes/reservations';
import newsletterRouter from './routes/newsletter';
import contactRouter from './routes/contact';
import notificationsRouter from './routes/notifications';
import uploadRouter from './routes/upload';
import mediaRouter from './routes/media';
import gerantsRouter from './routes/gerants';
import partnersRouter from './routes/partners';
import clientsRouter from './routes/clients';
import favoritesRouter from './routes/favorites';
import reviewsRouter from './routes/reviews';
import premiumRouter from './routes/premium';
import paymentsRouter from './routes/payments';
import payoutsRouter from './routes/payouts';
import driverPayoutsRouter from './routes/driverPayouts';
import missionTrackingRouter from './routes/missionTracking';import receiptsRouter from './routes/receipts';
import discoverRouter from './routes/discover';
import adminRouter from './routes/admin';
import authRouter from './routes/auth';
import promotionRouter from './routes/promotionRoutes';
import piiRouter from './routes/piiRoutes';
import { startNotificationPurge } from './utils/notificationPurge';
import { shutdownPool } from './db/pool';
import { warmUpImageCheck, productionImageCheckModeError } from './services/apartmentImageCheck';
import { startPaymentJobs } from './payments/jobs';
import { startContactRetryJobs } from './services/contactRetry';
import { startScheduledJobs } from './config/jobs';
import { startLeaderElection } from './utils/leaderElection';
import { initializeLocationTrackingTables } from './db/initLocationTracking';
import driversRouter from './routes/drivers';
import taxiBookingsRouter from './routes/taxi-bookings';
import geocodeRouter from './routes/geocode';
import messagesRouter from './routes/messages';
import pawapayWebhookRouter from './routes/pawapayWebhook';
import locationTrackingRouter from './routes/location-tracking';
import { ChatWebSocketService } from './services/chatWebSocket';
import { initializeTrackingService } from './services/locationTracking';
import { locationTrackingApiService } from './services/locationTrackingApi';

const isProduction = process.env.NODE_ENV === 'production';

// pawaPay est l'unique prestataire de paiement. Ses clés sont exigées au
// démarrage : un serveur sans token pawaPay exposerait un checkout non
// configuré et échouerait silencieusement au moment du paiement.
//
// pawaPay n'a pas de secret partagé : les callbacks sont signés en
// RFC 9421 / ECDSA P-256 avec une clé publique récupérée à la volée.
const requiredEnvVars = [
  'CLERK_SECRET_KEY',
  'ADMIN_JWT_SECRET',
  'PAWAPAY_API_KEY',
  'PAWAPAY_MERCHANT_ID',
];
for (const envVar of requiredEnvVars) {
  if (!process.env[envVar]) {
    console.error(`[FATAL] Missing required environment variable: ${envVar}`);
    process.exit(1);
  }
}

// PostgreSQL est la base applicative : sans DATABASE_URL, toutes les routes
// échoueraient une par une en 500. On arrête le process tout de suite.
if ((process.env.DB_DRIVER ?? 'postgres') === 'postgres' && !process.env.DATABASE_URL) {
  console.error(
    '[FATAL] DATABASE_URL manquant : renseignez la chaîne de connexion PostgreSQL ' +
      '(voir backend/.env.example).',
  );
  process.exit(1);
}

const app = express();

// Derrière un reverse proxy (nginx, Render, Cloudflare…), Express doit lire le
// client réel dans X-Forwarded-For. Sans ça, req.ip = IP du proxy et TOUS les
// utilisateurs partagent le même seau de rate limiting (express-rate-limit
// compte par IP) : quelques clients actifs suffisent à vider la limite globale.
// TRUST_PROXY = nombre de sauts entre le proxy et nous (1 dans la majorité des
// cas). Non défini = pas de proxy (dev/local) → comportement inchangé, mais
// express-rate-limit signale alors la présence d'un header X-Forwarded-For.
// `true`/`false` sont acceptés ; `true` est converti en 1 pour ne pas déclencher
// l'erreur ERR_ERL_PERMISSIVE_TRUST_PROXY (qui refuse la valeur booléenne).
const rawTrustProxy = process.env.TRUST_PROXY?.trim();
let trustProxyHops = 0;
if (rawTrustProxy) {
  const normalized = rawTrustProxy.toLowerCase();
  const hops = normalized === 'true' ? 1
    : normalized === 'false' ? 0
    : Number(rawTrustProxy);
  if (!Number.isInteger(hops) || hops < 0) {
    console.error(`[FATAL] TRUST_PROXY invalide ("${rawTrustProxy}") : attendu un entier >= 0 ou true/false`);
    process.exit(1);
  }
  trustProxyHops = hops;
  if (hops > 0) app.set('trust proxy', hops);
}
const port = Number(process.env.PORT || 3001);

// Garde-fou P0 : derrière un proxy, req.ip = IP du proxy sans TRUST_PROXY,
// donc TOUS les clients partagent le même seau de rate limiting (les 429
// frappent tout le monde et la protection IP devient nulle). Avertissement
// explicite en production plutôt qu'un silence trompeur.
if (isProduction && trustProxyHops <= 0) {
  console.warn(
    '[SECURITY] TRUST_PROXY non défini en production : req.ip est l\'IP du reverse proxy, ' +
      'tous les clients partagent la même limite de rate limiting. ' +
      'Définissez TRUST_PROXY=1 (nginx, Render, Cloudflare…) — voir .env.example.',
  );
}
const defaultOrigins = isProduction
  ? ''
  : 'http://localhost:5173,http://127.0.0.1:5173';
const allowedOrigins = (process.env.ALLOWED_ORIGINS || defaultOrigins)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

if (isProduction && allowedOrigins.length === 0) {
  console.error('[FATAL] ALLOWED_ORIGINS manquant ou vide : définissez la liste des origines autorisées (ex: https://linkehoo.com)');
  process.exit(1);
}

// m3 : le retour de checkout pawaPay n'utilise plus l'`Origin` du
// navigateur mais APP_PUBLIC_URL. Sans cette variable, le gérant serait
// redirigé après paiement vers http://localhost:5173 : la page de succès ne
// se charge pas, /confirm ne tourne pas, le paiement reste invisible côté
// gérant. Fail-fast identique à ALLOWED_ORIGINS plutôt qu'un échec muet.
if (isProduction && !process.env.APP_PUBLIC_URL?.trim()) {
  console.error('[FATAL] APP_PUBLIC_URL manquant en production : le retour pawaPay pointerait sur localhost (paiement jamais confirmé côté gérant).');
  process.exit(1);
}

// p0 : le contrôle de pertinence des photos est le seul rempart contre une
// annonce illustrée par n'importe quelle image. Un `IMAGE_CHECK_MODE=off`
// (ou `lenient`) en production le désactiverait silencieusement — on refuse
// de démarrer plutôt que de servir des annonces non vérifiées.
const imageCheckModeError = productionImageCheckModeError();
if (imageCheckModeError) {
  console.error(`[FATAL] ${imageCheckModeError}`);
  process.exit(1);
}

// Sans base publique explicite, les URLs renvoyées par l'upload pointeraient
// sur http://localhost:3001 : les photos ne s'afficheraient pas et la
// validation des URLs d'annonces serait incohérente avec Nginx.
if (isProduction && !process.env.STORAGE_PUBLIC_BASE_URL?.trim()) {
  console.error(
    '[FATAL] STORAGE_PUBLIC_BASE_URL manquant en production : ' +
      'définissez la base publique des photos (ex. https://linkehoo.com/media).',
  );
  process.exit(1);
}

const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('write'),
  // Ne compte QUE les vraies écritures : les GET et la connexion
  // (/api/auth/*) en sont exclus — sinon un pic de ces requêtes épuise le
  // quota et bloque, par contagion, des écritures et des connexions légitimes.
  skip: skipWriteQuota,
  message: { error: 'Trop de requêtes, veuillez réessayer plus tard' },
});

// Connexion / bootstrap / me : limiteur DÉDIÉ et PAR UTILISATEUR (Clerk), monté
// APRÈS requireClerkAuth pour disposer de req.auth.userId. Volontairement large
// (bootstrap est idempotent et rejoué à chaque montage d'espace) : il borne
// l'abus sans jamais bloquer une connexion légitime dont l'IP est partagée
// (NAT, proxy sans TRUST_PROXY, dev).
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('auth'),
  keyGenerator: userOrIpKey,
  message: { error: 'Trop de requêtes, veuillez réessayer plus tard' },
});

const driverLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('driver-login'),
  keyGenerator: userOrIpKey,
  message: { error: 'Trop de tentatives de connexion, veuillez réessayer plus tard' },
});

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('upload'),
  message: { error: 'Limite d\'uploads atteinte, veuillez réessayer plus tard' },
});

const adminLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('admin-login'),
  message: { error: 'Trop de tentatives de connexion, veuillez réessayer plus tard' },
});

const webhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('webhook'),
  message: { error: 'Trop de requêtes webhook' },
});

// F5 : les routes de paiement appellent pawaPay et permettent d'énumérer des
// transactions. Elles étaient absentes de tout limiteur dédié (le quota global
// « write » ne comptait que 200 requêtes / 15 min / IP).
const paymentFlowLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: createRateLimitStore('payment-flow'),
  keyGenerator: userOrIpKey,
  message: { error: 'Trop de tentatives de paiement, veuillez réessayer plus tard' },
});

app.disable('x-powered-by');
// gzip/brotli : les JSON de la home (salles, bannières, événements) perdent
// ~70 % de poids. À placer avant toutes les routes.
app.use(compression());
app.use(helmet());
app.use(cors({
  origin: allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

// Endpoints publics modifiables depuis le back-office : le navigateur peut
// réutiliser la réponse immédiatement mais doit la revalider (304 via ETag)
// dès qu'elle est périmée — jamais de bannière/événement obsolète servi
// 60 s après une édition. stale-while-revalidate peint sans attendre.
const PUBLIC_CACHE_PATHS = [
  '/api/banners',
  '/api/categories',
  '/api/events',
  '/api/tourism',
  '/api/escapades',
  '/api/reviews/featured',
  '/api/rooms/popular',
];
app.use((req, res, next) => {
  if (req.method === 'GET' && PUBLIC_CACHE_PATHS.includes(req.path)) {
    res.set('Cache-Control', 'public, max-age=0, stale-while-revalidate=300');
  }
  next();
});

// Défense en profondeur : les proxys/CDN et le Cache API du navigateur doivent
// varier par jeton, et aucune réponse authentifiée ne doit être stockée.
// Les endpoints publics sans Authorization gardent leur Cache-Control above.
app.use('/api', (req, res, next) => {
  res.vary('Authorization');
  if (req.headers.authorization) res.set('Cache-Control', 'no-store');
  next();
});

// ---------------------------------------------------------------------------
// PARSEURS DÉDIÉS — TOUS AVANT le parser global `express.json()`
// ---------------------------------------------------------------------------
// Ces deux endpoints reçoivent un corps signé par pawaPay. La signature est
// calculée sur les OCTETS BRUTS reçus : tout re-parse ou re-sérialisation
// invalide le digest. On doit donc capturer `req.rawBody` AVANT que le parser
// global ne consomme le corps. Sans cet ordre, `req.rawBody` est undefined dans
// le handler et la vérification échoue (ou est contournée silencieusement).

// pawaPay — DOIT être monté ici, AVANT `express.json()` global.
// Avant ce correctif, le parseur pawaPay était monté après le parser global :
// `req.body` était déjà consommé, `verify` n'était jamais appelé, `req.rawBody`
// restait undefined → la vérification de signature pawaPay échouait en prod
// (ou était silencieusement contournée en dev).
app.use('/api/webhooks/pawapay', webhookLimiter, express.json({
  limit: '1mb',
  verify: (req, _res, buf) => {
    (req as RawBodyRequest).rawBody = buf.toString('utf8');
  },
}));

// Parser global — pour toutes les autres routes.
app.use(express.json({ limit: '1mb' }));

// F4 : une requête admin authentifiée par cookie doit venir d'une origine
// autorisée. SameSite=Strict bloque déjà le cross-site ; cette garde couvre les
// navigateurs/proxys qui l'assouplissent et le cas « même site, origine non
// autorisée ». Les clients Bearer (API, tests) ne sont pas concernés.
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  if (!usesAdminCookie(req)) return next();
  const origin = req.get('origin');
  if (origin && allowedOrigins.includes(origin)) return next();
  return res.status(403).json({ error: 'Origine non autorisée' });
});
app.use('/api', writeLimiter);
app.use('/api/upload', uploadLimiter);
app.use('/api/premium/confirm', paymentFlowLimiter);

app.use('/api/rooms', roomsRouter);
app.use('/api/categories', categoriesRouter);
app.use('/api/banners', bannersRouter);
app.use('/api/events', eventsRouter);
app.use('/api/tourism', tourismRouter);
app.use('/api/escapades', escapadesRouter);
app.use('/api/translations', translationsRouter);
app.use('/api/reservations', reservationsRouter);
app.use('/api/newsletter', newsletterRouter);
app.use('/api/contact', contactRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/upload', uploadRouter);
app.use('/api/media', mediaRouter);
app.use('/api/auth', requireClerkAuth, authLimiter, authRouter);
app.use('/api/gerants', requireClerkAuth, gerantsRouter);
app.use('/api/partners', partnersRouter);
app.use('/api/clients', requireClerkAuth, clientsRouter);
app.use('/api/favorites', requireClerkAuth, favoritesRouter);
app.use('/api/reviews', reviewsRouter);
app.use('/api/messages', messagesRouter);
app.use('/api/premium', premiumRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/receipts', receiptsRouter);
app.use('/api/discover', discoverRouter);
app.use('/api/payouts', requireClerkAuth, payoutsRouter);
app.use('/api/driver-payouts', driverPayoutsRouter);
app.use('/api/mission-tracking', missionTrackingRouter);
// Le parser pawaPay (avec `verify`) est monté plus haut, avant le global.
// Ici on ne monte que le router : `req.rawBody` est déjà peuplé.
app.use('/api/webhooks/pawapay', pawapayWebhookRouter);
// Routes pour les chauffeurs
app.use('/api/drivers/login', driverLoginLimiter);
app.use('/api/drivers', driversRouter);
// Routes pour les réservations de taxi
app.use('/api/taxi-bookings', taxiBookingsRouter);
app.use('/api/geocode', geocodeRouter);
// Routes pour le chat

// Routes pour le suivi de localisation
app.use('/api/location-tracking', locationTrackingRouter);
// Le limiteur ne couvre que la route de connexion ; le routeur admin n'est
// monté qu'une fois (ci-dessous). Un second montage du routeur sous
// `/api/admin/login` exposait inutilement tout le back-office à cette URL.
app.use('/api/admin/login', adminLoginLimiter);
app.use('/api/admin', adminRouter);
// Routes de sécurité
app.use('/api/pii', piiRouter);
app.use('/api/promotion', promotionRouter);

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Route introuvable' });
});
app.use((_req, res) => {
  res.status(404).json({ error: 'Route introuvable' });
});

app.use(errorHandler);

const server = app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
  
  // Initialize location tracking tables
  void initializeLocationTrackingTables().catch(error => {
    console.error('Failed to initialize location tracking tables:', error);
  });
  
  // P1 #8 : purge quotidienne des notifications de plus de 30 jours
  // (timers unref, jamais bloquant pour l'arrêt du process).
  startNotificationPurge();
  // Les webhooks sont IGNORÉS par défaut (config.ts). En production, leur
  // désactivation laisse le retour navigateur comme seul chemin de
  // confirmation : on le signale explicitement au démarrage.
  if (process.env.NODE_ENV === 'production' && process.env.PAYMENTS_APPLY_EVENTS !== 'true') {
    console.warn(
      '[paiements] PAYMENTS_APPLY_EVENTS n\'est pas activé : les webhooks pawaPay sont ignorés.',
    );
  }

  // Réconciliation pawaPay, expiration des checkouts et remboursement à 48 h.
  // Inactif en test : les suites pilotent explicitement chaque job.
  // En cluster, une élection Redis désigne un SEUL leader ; les autres
  // instances attendent et prennent automatiquement le relais si le leader
  // tombe. Les hooks démarrent/arrêtent les jobs aux changements de rôle.
  if (process.env.NODE_ENV !== 'test') {
    const token = `${process.env.HOSTNAME ?? 'local'}-${process.pid}-${Date.now()}`;
    let stopJobs: Array<() => void> = [];

    const stopElection = startLeaderElection(token, {
      onBecomeLeader: () => {
        if (stopJobs.length > 0) return; // déjà leader
        console.log('[jobs] Cette instance devient leader : démarrage des jobs planifiés.');
        stopJobs = [startPaymentJobs(), startContactRetryJobs(), startScheduledJobs()];
      },
      onLoseLeadership: () => {
        if (stopJobs.length === 0) return;
        console.log('[jobs] Verrou perdu : arrêt des jobs sur cette instance.');
        stopJobs.forEach((stop) => stop());
        stopJobs = [];
      },
    });

    process.once('SIGTERM', () => {
      stopElection();
      stopJobs.forEach((stop) => stop());
    });
    process.once('SIGINT', () => {
      stopElection();
      stopJobs.forEach((stop) => stop());
    });
  }
  if (process.env.NODE_ENV !== 'test') void warmUpImageCheck();
});

// Initialize services
// On passe par le singleton : les routes de missions (drivers) récupèrent le
// service via getTrackingService(), et les mises à jour REST/WebSocket partagent
// le même broadcaster — une seule instance, une seule écriture de position.
const locationTrackingService = initializeTrackingService(server);
// Les mises à jour REST et WebSocket passent par le même service : brancher le
// broadcaster garantit qu'une position écrite via /api/location-tracking est
// diffusée en temps réel aux clients qui suivent le chauffeur.
locationTrackingApiService.setBroadcaster(locationTrackingService);
const chatWebSocketService = new ChatWebSocketService(server, locationTrackingService);

process.on('unhandledRejection', (reason, _promise) => {
  console.error('[FATAL] Unhandled Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught Exception:', err);
  server.close(() => process.exit(1));
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, shutting down gracefully...');
  // On ferme le pool après l'arrêt du serveur HTTP : les écritures en cours
  // (notification, paiement) sont écrites avant l'arrêt du process.
  server.close(() => {
    void shutdownPool().finally(() => process.exit(0));
  });
});

process.on('SIGINT', () => {
  console.log('SIGINT received, shutting down gracefully...');
  server.close(() => process.exit(0));
});

export default app;