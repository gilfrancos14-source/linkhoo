# API par acteur — inventaire et plan de migration

> Document de travail. Objectif : passer d'une API « plate » (`/api/rooms`, `/api/reservations`…)
> à des **surfaces par acteur** dans **un seul backend** :
> `/api/public`, `/api/client`, `/api/gerant`, `/api/admin`, `/api/chauffeur`.
>
> Principe : les surfaces sont des **adaptateurs HTTP**. La logique métier
> (réservation, promo, paiement, notifications, disponibilité) reste dans des
> services partagés, appelés par plusieurs surfaces.

---

## 1. Les acteurs réels

L'inventaire fait apparaître **cinq** acteurs, pas quatre :

| Acteur | Préfixe cible | Authentification | Profil en base |
|---|---|---|---|
| Visiteur / public | `/api/public` | aucune (ou token capability) | — |
| Client | `/api/client` | Clerk Bearer | `clients` |
| Gérant | `/api/gerant` | Clerk Bearer | `gerants` |
| Admin | `/api/admin` | JWT admin (cookie HttpOnly ou Bearer) | `admins` |
| Chauffeur | `/api/chauffeur` | JWT chauffeur dédié | `drivers` |

Surfaces techniques, hors acteurs :

| Surface | Préfixe | Rôle |
|---|---|---|
| Identité | `/api/auth` | `/me`, `/bootstrap` (commun client/gérant) |
| Webhooks | `/api/webhooks` | pawaPay (signature RFC 9421) |
| Médias | `/api/media` | images publiques + documents vérification |
| Santé | `/api/health` | monitoring |

**Ne pas oublier le chauffeur** : le taxi a ses propres routes, son propre JWT
et ses propres payouts. Le laisser hors du découpage recréerait le problème
actuel (routes mélangées, guards incohérents).

---

## 2. État des lieux

- Une cinquantaine de fichiers de routeurs dans `backend/src/routes/`.
- Environ 200 handlers.
- Quatre mécanismes d'authentification coexistent :
  1. `requireClerkAuth` (Bearer Clerk) ;
  2. `requireClerkOrAdminAuth` (Clerk **ou** JWT admin) ;
  3. `requireAdminAuth` (JWT admin, cookie ou Bearer) ;
  4. `requireDriverAuth` / `requireDriverOrClerkAuth` / `requireChatActor` (JWT chauffeur).
- Plus deux mécanismes « capability » : `GET /receipts/:token` et
  `POST /reservations/payment/confirm` (token de confirmation).
- Seuls 5 routeurs appliquent l'auth au niveau du montage (`router.use`) :
  `favorites`, `messages`, `pii`, `promotion`, et les sous-routes `admin/drivers`.
- Le reste applique les guards **route par route**, ce qui produit des oublis
  (voir §5).

### Guards existants

| Guard | Fichier | Ce qu'il vérifie |
|---|---|---|
| `requireClerkAuth` | `middleware/clerkAuth.ts` | jeton Clerk valide → `req.auth.userId` |
| `requireClerkOrAdminAuth` | `middleware/clerkAuth.ts` | Clerk **ou** JWT admin |
| `requireAdminOrGerant` | `middleware/clerkAuth.ts` | admin **ou** ligne `gerants` |
| `requireProfile('client'\|'gerant')` | `middleware/requireProfile.ts` | ligne `clients` / `gerants` |
| `requireAdminAuth` | `middleware/requireAdminAuth.ts` | JWT admin + claims `adminId`/`email` |
| `requirePermission(...)` | `middleware/adminPermissions.ts` | permission admin |
| `requireSuperadmin` | `middleware/requirePrincipal.ts` | rôle superadmin |
| `requireDriverAuth` | `middleware/driverAuth.ts` | JWT chauffeur |
| `requireDriverOrClerkAuth` | `middleware/driverAuth.ts` | chauffeur **ou** client Clerk |
| `requireChatActor` | `middleware/driverAuth.ts` | chauffeur ou client (chat mission) |
| `requireGerantMarket` | `middleware/requireGerantMarket.ts` | gérant + marché autorisé |

Manque aujourd'hui : un **guard d'acteur unique** qui résout le rôle une seule
fois et le pose sur `req` (`req.actor = { type, id, clerkUserId, market }`).

---

## 3. Cartographie cible (vue d'ensemble)

```
/api
├── /public
│   ├── /rooms, /rooms/popular, /rooms/by-market, /rooms/available
│   ├── /rooms/villes, /rooms/quartiers, /rooms/:id
│   ├── /categories, /banners, /events, /tourism, /escapades
│   ├── /discover/{market,local-rooms,neighbor-rooms,weekend-rooms,top-cities,city-rooms}
│   ├── /reviews, /reviews/featured
│   ├── /reservations/check
│   ├── /receipts/:token
│   ├── /geocode/search, /geocode/resolve-map-link
│   ├── /newsletter, /contact, /translations/report
│   └── /taxi/vehicles, /taxi/vehicles/:id   (après ajout d'auth client)
│
├── /client
│   ├── /profile
│   ├── /favorites, /favorites/:roomId
│   ├── /reservations, /reservations/:id, /reservations/:id/cancel,
│   │   /reservations/:id/payment
│   ├── /reviews, /reviews/mine
│   ├── /notifications, /notifications/:id/read
│   ├── /messages/conversations, /messages/unread, /messages/conversations/:id...
│   ├── /taxi/missions, /taxi/missions/:id/summary,
│   │   /taxi/missions/:id/payment-session, /taxi/missions/:id/rating
│   ├── /tracking/:missionId, /tracking/drivers/:driverId/location
│   ├── /privacy/*
│   └── /payments/:reference
│
├── /gerant
│   ├── /profile, /profile/documents, /profile/property-address,
│   │   /profile/verification, /profile/verification/status
│   ├── /rooms, /rooms/mine, /rooms/:id, /rooms/:id/toggle
│   ├── /reservations, /reservations/pending, /reservations/:id,
│   │   /reservations/:id/cancel
│   ├── /notifications, /notifications/:id/read
│   ├── /messages/conversations, /messages/unread, /messages/conversations/:id...
│   ├── /premium/{initiate,confirm,status}
│   ├── /payouts/{settings,mine,balance,withdrawals}
│   ├── /partners
│   ├── /promotions
│   ├── /uploads
│   └── /payments/:reference
│
├── /chauffeur
│   ├── /auth/{register,login,login-phone}
│   ├── /profile, /profile/device-token, /profile/availability
│   ├── /missions, /missions/:id/accept, /missions/:id/action
│   ├── /location, /location/history, /location/status
│   ├── /tracking/:missionId
│   ├── /payouts/{markets,settings,balance,withdrawals}
│   └── /messages/mission/:missionId...
│
├── /admin        (déjà namespacé — à nettoyer, pas à réinventer)
├── /auth         (/me, /bootstrap)
├── /webhooks     (/pawapay)
├── /media        (images, docs vérification)
└── /health
```

---

## 4. Mapping détaillé, fichier par fichier

Légende : **[P]** public, **[C]** client, **[G]** gérant, **[A]** admin,
**[D]** chauffeur, **[S]** partagé.

### 4.1 `rooms.ts`

| Méthode | Route actuelle | Cible | Acteur |
|---|---|---|---|
| GET | `/api/rooms/popular` | `/api/public/rooms/popular` | P |
| GET | `/api/rooms/by-market` | `/api/public/rooms/by-market` | P |
| GET | `/api/rooms` | `/api/public/rooms` | P |
| GET | `/api/rooms/available` | `/api/public/rooms/available` | P |
| GET | `/api/rooms/villes` | `/api/public/rooms/villes` | P |
| GET | `/api/rooms/quartiers` | `/api/public/rooms/quartiers` | P |
| GET | `/api/rooms/:id` | `/api/public/rooms/:id` | P |
| GET | `/api/rooms/mine` | `/api/gerant/rooms/mine` | G |
| POST | `/api/rooms` | `/api/gerant/rooms` | G |
| PUT | `/api/rooms/:id` | `/api/gerant/rooms/:id` | G |
| DELETE | `/api/rooms/:id` | `/api/gerant/rooms/:id` | G |
| PATCH | `/api/rooms/:id/toggle` | `/api/gerant/rooms/:id/toggle` | G |

> `GET /:id` doit rester **public** mais ne jamais renvoyer les champs privés
> (contact partenaire, `gerant_id` brut, etc.). Le DTO public est déjà
> partiellement géré ; à formaliser.

### 4.2 Contenus éditoriaux

| Fichier | Routes actuelles | Cible lecture | Cible écriture | Acteur écriture |
|---|---|---|---|---|
| `categories.ts` | GET `/`, POST `/`, PUT/DELETE `/:id` | `/api/public/categories` | `/api/admin/categories` | A |
| `banners.ts` | GET `/`, POST `/`, PUT/DELETE `/:id` | `/api/public/banners` | `/api/admin/banners` | A |
| `events.ts` | GET `/`, POST `/`, PUT/DELETE `/:id` | `/api/public/events` | `/api/admin/events` | A |
| `tourism.ts` | GET `/`, POST `/`, PUT/DELETE `/:id` | `/api/public/tourism` | `/api/admin/tourism` | A |
| `escapades.ts` | GET `/`, POST `/`, PUT/DELETE `/:id` | `/api/public/escapades` | `/api/admin/escapades` | A |
| `discover.ts` | 6 GET | `/api/public/discover/*` | — | P |
| `translations.ts` | POST `/report` | `/api/public/translations/report` | — | P |

⚠️ Aujourd'hui `categories` POST/PUT/DELETE ne vérifient que `requireClerkAuth` :
**n'importe quel compte connecté peut modifier les catégories**. À passer admin.

### 4.3 `reviews.ts`

| Méthode | Route actuelle | Cible | Acteur |
|---|---|---|---|
| GET | `/api/reviews` | `/api/public/reviews` | P |
| GET | `/api/reviews/featured` | `/api/public/reviews/featured` | P |
| GET | `/api/reviews/mine` | `/api/client/reviews/mine` | C |
| POST | `/api/reviews` | `/api/client/reviews` | C |

### 4.4 `reservations.ts`

| Méthode | Route actuelle | Cible | Acteur |
|---|---|---|---|
| GET | `/api/reservations` | `/api/gerant/reservations` | G |
| GET | `/api/reservations/mine` | `/api/client/reservations` | C |
| GET | `/api/reservations/client` | `/api/client/reservations` (fusionner) | C |
| POST | `/api/reservations` | `/api/client/reservations` | C |
| PATCH | `/api/reservations/:id` | `/api/gerant/reservations/:id` | G |
| POST | `/api/reservations/:id/cancel` | `/api/client/reservations/:id/cancel` **et** `/api/gerant/reservations/:id/cancel` | C/G |
| POST | `/api/reservations/:id/payment` | `/api/client/reservations/:id/payment` | C |
| POST | `/api/reservations/payment/confirm` | `/api/webhooks/reservations/confirm` (ou `/api/internal/...`) | token |
| GET | `/api/reservations/gerant-pending` | `/api/gerant/reservations/pending` | G |
| GET | `/api/reservations/check` | `/api/public/reservations/check` | P |
| GET | `/api/reservations/:id` | `/api/client/reservations/:id` **et** `/api/admin/reservations/:id` | C/A |

> `GET /mine` et `GET /client` font presque la même chose. La migration est
> l'occasion de n'en garder qu'un (`/client/reservations`), avec un paramètre
> `?view=full|summary` si le payload diffère vraiment.

### 4.5 `notifications.ts`

| Méthode | Route actuelle | Cible | Acteur |
|---|---|---|---|
| GET | `/api/notifications` | `/api/gerant/notifications` | G |
| PATCH | `/api/notifications/:id/read` | `/api/gerant/notifications/:id/read` | G |
| GET | `/api/notifications/client` | `/api/client/notifications` | C |
| POST | `/api/notifications/client` | action gérant (notification manuelle d’un client) — non exposée côté client | G |
| PATCH | `/api/notifications/client/:id/read` | `/api/client/notifications/:id/read` | C |

> Le nommage actuel est inversé : la route « générique » est en réalité
> **gérant**, et le suffixe `/client` est la route client. À corriger.

### 4.6 `messages.ts`

| Méthode | Route actuelle | Cible | Acteur |
|---|---|---|---|
| GET | `/api/messages/mission/:missionId` | `/api/chauffeur/messages/mission/:id` + `/api/client/messages/mission/:id` | D/C |
| POST | `/api/messages/mission/:missionId` | idem | D/C |
| PATCH | `/api/messages/mission/:missionId/read` | idem | D/C |
| GET | `/api/messages/conversations` | `/api/client/messages/conversations` | C |
| POST | `/api/messages/conversations` | `/api/client/messages/conversations` | C |
| GET | `/api/messages/unread` | `/api/client/messages/unread` | C |
| GET | `/api/messages/gerant/conversations` | `/api/gerant/messages/conversations` | G |
| GET | `/api/messages/gerant/unread` | `/api/gerant/messages/unread` | G |
| GET | `/api/messages/conversations/:id` | client **et** gérant (même handler, ownership) | C/G |
| GET | `/api/messages/conversations/:id/messages` | idem | C/G |
| POST | `/api/messages/conversations/:id/messages` | idem | C/G |
| POST | `/api/messages/conversations/:id/read` | idem | C/G |

### 4.7 `favorites.ts`, `clients.ts`, `gerants.ts`

| Fichier | Routes actuelles | Cible | Acteur |
|---|---|---|---|
| `favorites.ts` | GET `/`, POST/DELETE `/:id` | `/api/client/favorites`, `/:roomId` | C |
| `clients.ts` | GET/PATCH `/me`, POST `/` | `/api/client/profile` | C |
| `gerants.ts` | GET/PATCH `/me` | `/api/gerant/profile` | G |
| `gerants.ts` | POST `/` | `/api/auth/bootstrap` (déjà) ou `/api/gerant/profile` | G |
| `gerants.ts` | POST `/:id/documents`, GET `/:id/documents`, DELETE `/:id/documents/:docId` | `/api/gerant/profile/documents` | G |
| `gerants.ts` | PATCH `/:id/property-address` | `/api/gerant/profile/property-address` | G |
| `gerants.ts` | POST `/:id/submit-verification` | `/api/gerant/profile/verification/submit` | G |
| `gerants.ts` | GET `/:id/verification-status` | `/api/gerant/profile/verification/status` | G |

> Les routes `gerants/:id/*` vérifient déjà l'ownership (`clerk_user_id === authUserId`).
> En passant au namespace gérant, l'`id` devient inutile : l'acteur est résolu
> par le guard. C'est une simplification de sécurité, pas juste cosmétique.

### 4.8 `premium.ts`, `payouts.ts`, `partners.ts`, `upload.ts`

| Fichier | Routes actuelles | Cible | Acteur |
|---|---|---|---|
| `premium.ts` | POST `/initiate`, POST `/confirm`, GET `/status` | `/api/gerant/premium/*` | G |
| `payouts.ts` | GET/PUT `/settings`, GET `/mine`, GET `/balance`, POST `/withdrawals` | `/api/gerant/payouts/*` | G |
| `partners.ts` | GET `/`, POST `/`, GET/PATCH/DELETE `/:id` | `/api/gerant/partners` | G |
| `upload.ts` | POST `/` | `/api/gerant/uploads` + `/api/admin/uploads` | G/A |

### 4.9 `auth.ts`, `payments.ts`, `receipts.ts`, `media.ts`

| Fichier | Routes actuelles | Cible | Acteur |
|---|---|---|---|
| `auth.ts` | GET `/me`, POST `/bootstrap` | `/api/auth/me`, `/api/auth/bootstrap` | S |
| `payments.ts` | GET `/:reference` | `/api/client/payments/:ref` + `/api/gerant/payments/:ref` | C/G |
| `receipts.ts` | GET `/:token` | `/api/public/receipts/:token` | P (capability) |
| `media.ts` | GET `/images/*`, GET `/verification-docs/*` | `/api/media/*` (inchangé) | P |

### 4.10 Taxi — `taxi-bookings.ts`

| Méthode | Route actuelle | Cible | Acteur |
|---|---|---|---|
| GET | `/api/taxi-bookings/available-vehicles` | `/api/client/taxi/vehicles` | C |
| GET | `/api/taxi-bookings/vehicle/:vehicleId` | `/api/client/taxi/vehicles/:id` | C |
| POST | `/api/taxi-bookings/create-mission` | `/api/client/taxi/missions` | C |
| GET | `/api/taxi-bookings/client-missions` | `/api/client/taxi/missions` | C |
| GET | `/api/taxi-bookings/missions/:id/summary` | `/api/client/taxi/missions/:id/summary` | C |
| POST | `/api/taxi-bookings/missions/:id/payment-session` | `/api/client/taxi/missions/:id/payment-session` | C |
| POST | `/api/taxi-bookings/missions/:id/rating` | `/api/client/taxi/missions/:id/rating` | C |
| PATCH | `/api/taxi-bookings/missions/:id/action` | `/api/chauffeur/missions/:id/action` | D |
| GET | `/api/taxi-bookings/drivers/:driverId/ratings` | `/api/public/taxi/drivers/:id/ratings` | P |

⚠️ Voir §5.1 : trois routes client sont aujourd'hui **sans authentification**.

### 4.11 Chauffeur

| Fichier | Routes actuelles | Cible | Acteur |
|---|---|---|---|
| `drivers.ts` | POST `/register-step-1/2/3` | `/api/chauffeur/auth/register` (étapes) | P |
| `drivers.ts` | POST `/login`, `/login/phone` | `/api/chauffeur/auth/login` | P |
| `drivers.ts` | GET `/profile`, PATCH `/device-token`, PATCH `/availability` | `/api/chauffeur/profile*` | D |
| `drivers.ts` | GET `/missions`, PATCH `/missions/:id/accept` | `/api/chauffeur/missions*` | D |
| `drivers.ts` | GET `/:driverId/location` | `/api/client/tracking/drivers/:id/location` | C/D |
| `location-tracking.ts` | POST `/update-location` | `/api/chauffeur/location` | D |
| `location-tracking.ts` | GET `/driver-location`, `/driver-location-history` | `/api/chauffeur/location`, `/history` (+ variante client) | D/C |
| `location-tracking.ts` | PATCH `/availability`, GET `/driver-status` | `/api/chauffeur/location/availability`, `/status` | D |
| `location-tracking.ts` | GET `/stats`, DELETE `/cleanup` | `/api/admin/location/stats`, `/cleanup` | A |
| `missionTracking.ts` | GET `/:missionId` | `/api/client/tracking/:missionId` + `/api/chauffeur/tracking/:missionId` | C/D |
| `missionTracking.ts` | POST `/:missionId/location` | `/api/chauffeur/tracking/:missionId/location` | D |
| `driverPayouts.ts` | GET `/markets`, GET/PUT `/settings`, GET `/balance`, GET `/`, POST `/withdrawals` | `/api/chauffeur/payouts/*` | D |

### 4.12 Admin

`admin.ts` est déjà sous `/api/admin`. Le travail est un **nettoyage**, pas un
déplacement massif :

| Constat | Action |
|---|---|
| Sous-routeur monté deux fois ? | Non, un seul montage `/drivers` |
| `admin-drivers.ts` contient `PATCH '/drivers/:id/documents/:docId/review'` alors qu'il est monté sous `/drivers` | **Corriger en `/:id/documents/:docId/review`** (voir §5.2) |
| Écritures contenus (`banners`, `events`, `tourism`, `escapades`, `categories`) hors admin | Déplacer sous `/api/admin/*` |
| `GET /admin/refunds`, `/admin/payouts`, `/admin/notifications` | Conserver, éventuellement regrouper sous `/admin/finance/*` |
| `GET /admin/stats`, `/admin/translations/*` | Conserver |

### 4.13 Routes techniques / legacy à surveiller

| Fichier | Route | Problème |
|---|---|---|
| `promotionRoutes.ts` | `/api/promotion/*` | **Données factices en mémoire** (create/apply/validate renvoient des objets inventés) |
| `piiRoutes.ts` | `/api/pii/*` | Magasin PII en mémoire, pas la base réelle |
| `reservations.ts` | `POST /payment/confirm` | Route token publique ; à déplacer côté webhook/interne |
| `receipts.ts` | `GET /:token` | OK si le token est non devinable et à durée limitée |

---

## 5. Anomalies détectées pendant l'inventaire

Ces points ne sont pas cosmétiques : la migration par acteur est justement
l'occasion de les corriger.

### 5.1 Taxi — IDOR client (critique)

- `POST /api/taxi-bookings/create-mission` : **aucune authentification**.
  Le `clientId` vient du corps de requête. N'importe qui peut créer une mission
  au nom d'un autre client.
- `GET /api/taxi-bookings/client-missions?clientId=...` : **aucune
  authentification**. Renvoie les missions d'un client quelconque, y compris
  `client_phone_number` et les coordonnées du chauffeur.
- `GET /api/taxi-bookings/available-vehicles` : public, expose plaques,
  photos et positions de chauffeurs. Acceptable en lecture publique, mais à
  décider explicitement.

**Correctif** : `/api/client/taxi/*` avec `requireClient`, et `clientId`
**résolu depuis Clerk**, jamais lu dans le body/query. C'est exactement le
bénéfice d'une surface par acteur.

### 5.2 Admin — route de review de document inaccessible

`admin-drivers.ts` déclare :

```ts
router.patch('/drivers/:id/documents/:docId/review', ...)
```

alors que le routeur est monté dans `admin.ts` via :

```ts
router.use('/drivers', adminDriversRoutes);
```

L'URL réelle devient `/api/admin/drivers/drivers/:id/documents/:docId/review`,
alors que le frontend appelle `/api/admin/drivers/:id/documents/:docId/review`.
La route est donc **inatteignable** à l'URL attendue.

**Correctif** : `router.patch('/:id/documents/:docId/review', ...)`.

### 5.3 Location tracking — routes non protégées

- `GET /api/location-tracking/stats`
- `DELETE /api/location-tracking/cleanup`

Aucun guard. `DELETE /cleanup` est destructif. À déplacer sous
`/api/admin/location/*` avec `requireAdminAuth`.

### 5.4 Catégories — écriture trop permissive

`POST/PUT/DELETE /api/categories` ne demandent que `requireClerkAuth`.
Tout client connecté peut modifier le référentiel. À passer sous admin.

### 5.5 Nommage ambigu des notifications

`GET /api/notifications` = gérant ; `GET /api/notifications/client` = client.
Une surface par acteur supprime l'ambiguïté par construction.

### 5.6 Duplication réservations client

`GET /api/reservations/mine` et `GET /api/reservations/client` renvoient des
projections différentes de la même donnée. À unifier avant de geler le contrat
`/api/client/reservations`.

### 5.7 Code de démonstration exposé

`promotionRoutes.ts` et `piiRoutes.ts` sont des implémentations en mémoire
(commentaires « Ici, vous créez… »). Ils ne doivent pas être présentés comme
des API de production. Soit on les implémente réellement, soit on les retire
du montage.

---

## 6. Architecture de code cible

```
backend/src/
├── http/
│   ├── surfaces/
│   │   ├── public.ts
│   │   ├── client.ts
│   │   ├── gerant.ts
│   │   ├── admin.ts
│   │   └── chauffeur.ts
│   └── legacy.ts            # anciens montages + en-tête Deprecation
├── middleware/
│   ├── actor.ts             # resolveActor + requireActor('client'|...)
│   └── ...                  # guards existants conservés
├── routes/                  # handlers/routeurs par ressource (réutilisés)
│   ├── rooms.ts
│   ├── reservations.ts
│   └── ...
├── services/                # logique métier partagée (déjà présente)
│   ├── reservations/
│   ├── payments/
│   └── ...
└── docs/
    └── openapi/
        ├── public.yaml
        ├── client.yaml
        ├── gerant.yaml
        ├── admin.yaml
        └── chauffeur.yaml
```

### Guard d'acteur proposé

```ts
// middleware/actor.ts
export type ActorType = 'client' | 'gerant' | 'admin' | 'chauffeur';

export function requireActor(type: ActorType) {
  return async (req: Request, res: Response, next: NextFunction) => {
    // 1. Authentifier (Clerk / admin JWT / driver JWT selon la surface)
    // 2. Résoudre le profil en base (clients / gerants / admins / drivers)
    // 3. Poser req.actor = { type, id, clerkUserId, market }
    // 4. 401 si pas de jeton, 403 si le profil du bon type n'existe pas
  };
}
```

Le point important : **le rôle n'est jamais lu depuis le client**. Il est
résolu côté serveur à partir du jeton et de la base.

### Montage

```ts
// http/surfaces/client.ts
const router = Router();
router.use(requireActor('client'));

router.use('/profile', clientProfileRouter);
router.use('/favorites', favoritesRouter);
router.use('/reservations', clientReservationsRouter);
router.use('/notifications', clientNotificationsRouter);
router.use('/messages', clientMessagesRouter);
router.use('/taxi', clientTaxiRouter);
router.use('/tracking', clientTrackingRouter);

export default router;
```

```ts
// index.ts
app.use('/api/public', publicSurface);
app.use('/api/client', clientSurface);
app.use('/api/gerant', gerantSurface);
app.use('/api/admin', adminSurface);
app.use('/api/chauffeur', chauffeurSurface);
app.use('/api', legacySurface); // alias temporaire
```

---

## 7. Plan de migration

### Phase 0 — Geler le contrat actuel

- [ ] Générer un inventaire automatique des routes (`app._router.stack`) et le
      committer comme snapshot.
- [ ] Ajouter un test qui échoue si une route disparaît sans alias.
- [ ] Vérifier que `npx tsc --noEmit` et la suite backend passent.

### Phase 1 — Socle (aucun changement d'URL)

- [ ] Créer `middleware/actor.ts` (`resolveActor`, `requireActor`).
- [ ] Ajouter `requireClient` / `requireGerant` comme wrappers de
      `requireProfile` (compatibilité).
- [ ] Créer `http/surfaces/*.ts` vides + helper de montage.
- [ ] Créer `http/legacy.ts` qui remonte les routeurs actuels à l'identique,
      avec en-têtes `Deprecation: true` et `Sunset`.
- [ ] Tests : les anciennes URLs répondent exactement comme avant.

### Phase 2 — Surface publique

Fichiers : `rooms.ts` (lectures), `categories.ts` (GET), `banners.ts` (GET),
`events.ts` (GET), `tourism.ts` (GET), `escapades.ts` (GET), `discover.ts`,
`reviews.ts` (GET), `reservations.ts` (`/check`), `receipts.ts`, `geocode.ts`,
`newsletter.ts`, `contact.ts`, `translations.ts`, `media.ts` (inchangé).

- [x] Extraire les handlers de lecture dans des fonctions exportées.
- [x] Monter `/api/public/*`.
- [x] Conserver les alias.
- [x] Tests de non-régression sur les payloads (snapshot JSON).

### Phase 3 — Surface client (priorité mobile)

Fichiers : `clients.ts`, `favorites.ts`, `reservations.ts` (client),
`reviews.ts` (client), `notifications.ts` (client), `messages.ts` (client),
`taxi-bookings.ts` (client), `missionTracking.ts` (lecture), `piiRoutes.ts`.

- [x] Créer `clientReservationsRouter` à partir des handlers existants.
- [x] Fusionner `/mine` et `/client` (`GET /api/client/reservations`,
      `?view=summary` pour l'ancienne projection courte).
- [x] **Taxi** : ajouter `requireClient` et supprimer `clientId` du body/query
      (résolu via `req.actor`) ; `create-mission` et `client-missions` exigent
      désormais Clerk.
- [x] Tests de contrat surface client (`src/http/surfaces/client.test.ts` :
      401/403, non-fuite, IDOR réservations/messages/paiements/taxi/suivi,
      `clientId` ignoré).
- [ ] Mettre à jour `mobile-client/src/services/*` :
      `api.ts`, `rooms.ts`, `reservations.ts`, `favorites.ts`, `discover.ts`,
      `home.ts`, `promo.ts`, `auth.ts`.
- [ ] Tests : parcours mobile réservation + paiement + notifications (à faire
      une fois le réseau/appareil rétabli).

### Phase 4 - Surface g�rant (en cours)

Fichiers : `gerants.ts`, `rooms.ts` (�critures), `reservations.ts` (g�rant),
`notifications.ts` (g�rant), `messages.ts` (g�rant), `premium.ts`,
`payouts.ts`, `partners.ts`, `upload.ts`, `promotionRoutes.ts`.

- [x] Surface g�rant mont�e sous `/api/gerant/{profile,payouts,premium,partners,uploads,rooms,notifications,messages,reservations}` (`requireActor('gerant')`).
- [x] Profil g�rant sans `:id` redondant expos� : `GET/PATCH /profile`, `GET /profile/verification-status`, `PATCH /profile/property-address`, `POST /profile/submit-verification`, `GET/POST /profile/documents`, `DELETE /profile/documents/:docId` (acteur r�solu via `req.actor`).
- [x] Alias legacy g�rant d�pr�ci�s (successeurs dynamiques) pour profil/payouts/premium/partners/rooms/notifications/messages/r�servations ; routes partag�es non d�pr�ci�es.
- [x] Tests contrat g�rant (`src/http/surfaces/gerant.test.ts` : 401/403, profil, rooms/mine, liste r�servations, isolation PATCH r�servation autre g�rant).
- [ ] D�placer les �critures de contenus sous admin (voir phase 6).
- [ ] Mettre � jour `frontend/src/lib/api.ts`, `adminApi.ts`, `frontend/src/services/taxi.ts` selon les routes concern�es.
- [ ] Reste : compl�ter la migration frontend g�rant vers `/api/gerant/*` ; `promotionRoutes` reste non mont� c�t� g�rant (d�mo/m�moire).

### Phase 5 - Surface chauffeur (backend termin�e)

Fichiers : `drivers.ts`, `driverPayouts.ts`, `location-tracking.ts`,
`missionTracking.ts`, `taxi-bookings.ts` (action), `messages.ts` (mission).

- [x] Surface chauffeur mont�e : `/api/chauffeur/auth/*` (register/login, public/jeton inscription) + routes prot�g�es `requireActor('chauffeur')`.
- [x] Profil/missions chauffeurs align�s : `/profile`, `/profile/device-token`, `/profile/availability`, `/missions`, `/missions/:id/accept`, `/missions/:id/action`.
- [x] Payouts/tracking/messages mission align�s : `/payouts/*`, `/tracking/:missionId` (+ POST location), `/messages/mission/:missionId*`.
- [x] Location chauffeur align�e : `/location` (POST position), `/location` (GET), `/location/history`, `/location/status`, `/location/availability` (driverId r�solu depuis l'acteur).
- [x] Stats/cleanup location d�plac�s sous admin : `/api/admin/location/stats` + `/api/admin/location/cleanup` (legacy prot�g� par admin auth).
- [x] Alias legacy d�pr�ci�s (cibl�s) : drivers auth/profil/missions/accept/location-client, taxi action, driver-payouts, mission-tracking POST location, location-tracking update/availability/stats/cleanup. Routes mixtes (lecture location client/chauffeur, mission-tracking GET) non d�pr�ci�es vers chauffeur seul.
- [x] S�paration effective : canonique chauffeur derri�re `requireActor('chauffeur')`; routes mixtes legacy conservent `requireDriverOrClerkAuth`.
- [x] Test contrat surface chauffeur (`src/http/surfaces/chauffeur.test.ts`).
- [ ] V�rifier l'app mobile chauffeur (hors repo).

### Phase 6 � Admin (en cours)

Fichiers : `admin.ts`, routes contenus (`categories.ts`, `banners.ts`, `events.ts`, `tourism.ts`, `escapades.ts`), `upload.ts`.

- [~] Surface `/api/admin/*` existante consolid�e : `/api/admin/uploads`, `/api/admin/location/*` (stats/cleanup), �critures contenus sous `/api/admin/{categories,banners,events,tourism,escapades}` (requireAdminAuth + permissions).
- [x] �critures contenus d�plac�es vers admin ; lectures restent sur `/api/public/*`. Alias legacy POST/PUT/DELETE cat�gories/banni�res/�v�nements/destinations/escapades d�pr�ci�s vers `/api/admin/*`.
- [x] Frontend admin branch� sur les endpoints admin canoniques pour les �critures contenus ; lectures admin via `/api/public/*`.
- [x] Endpoints demand�s branch�s c�t� frontend : `/api/client/register`, `/api/client/reservations/payment/confirm`, `/api/gerant/notifications/client`, `/api/upload` canonique technique (+ `/api/admin/uploads`, `/api/gerant/uploads`).
- [x] PII : stockage/lecture persistants PostgreSQL (`pii_records`, `pii_privacy_preferences`, migration `20261218000000_pii_storage.sql`) via `PIIDataManager` (chiffrement conserv�).
- [x] Promotions : CRUD admin persistant PostgreSQL (`promotions`, migration `20261218001000_promotions.sql`) expos� sur `/api/admin/promotions/*` (legacy `/api/promotion/*` d�pr�ci�). L'action `apply` reste `501` tant que non int�gr�e au pricing r�servation.
- [~] Reste : revue/normalisation contrat admin restante, d�cisions routes mixtes (conserv�es volontairement).

### Phase 7 — Retrait des alias

- [ ] Instrumenter chaque alias (compteur par route + `User-Agent`).
- [ ] Attendre une fenêtre sans trafic (2–4 semaines).
- [ ] Supprimer `http/legacy.ts`.
- [ ] Publier les OpenAPI par surface.
- [ ] Mettre à jour `backend/README-*` et la doc mobile.

---

## 8. Stratégie de compatibilité

Pendant toute la migration, **les deux URLs fonctionnent** :

```ts
// Ancien
app.use('/api/rooms', roomsRouter);

// Nouveau
app.use('/api/public/rooms', publicRoomsRouter);

// Alias déprécié
app.use('/api/rooms', deprecate('2026-06-30'), roomsRouter);
```

En-têtes renvoyés sur les alias :

```
Deprecation: true
Sunset: Wed, 30 Jun 2026 23:59:59 GMT
Link: </api/public/rooms>; rel="successor-version"
```

Cela permet de migrer le web et le mobile séparément, sans big bang.

---

## 9. Tests à ajouter

- **Contrat par surface** : un test qui vérifie que `/api/client/*` refuse un
  gérant (403), qu'un client ne voit jamais `client_phone_number` côté gérant,
  etc.
- **Matrice d'accès** : pour chaque route, `(acteur, attendu)`.
- **Non-régression** : snapshot des payloads publics.
- **Sécurité taxi** : un client A ne peut pas lire les missions du client B.
- **Sécurité admin** : `/api/admin/drivers/:id/documents/:docId/review`
  répond bien (test de la correction §5.2).

---

## 10. Décisions validées

1. **Cinquième acteur** : `/api/chauffeur` (acteur `chauffeur` dans `requireActor`).
2. **Écritures de contenus** : déplacées sous `/api/admin/*` avec guards admin
   dédiés (`/api/admin/categories`, `/api/admin/banners`, `/api/admin/events`,
   `/api/admin/tourism`, `/api/admin/escapades`). Les lectures restent
   `/api/public/*`.
3. **`/api/public/reservations/check`** : public (calcul de disponibilité).
4. **Paiements** : dupliqués par surface → `/api/client/payments/:ref` et
   `/api/gerant/payments/:ref` (même service partagé derrière).
5. **`promotionRoutes` / `piiRoutes`** : implémentation réelle en base, pas de
   retrait du montage.
6. **Fenêtre de dépréciation des alias** : 4 semaines après mise en service des
   surfaces canoniques.

### État d'avancement

- [x] **Phase 0** — snapshot de l'inventaire des routes
      (`src/tests/route-inventory.snapshot.json`) + test dans `src/index.test.ts`.
- [x] **Phase 1** — `src/middleware/actor.ts` (`requireActor`, `getActor`),
      surfaces `src/http/surfaces/*`, montage historique isolé dans
      `src/http/legacy.ts`, test `src/middleware/actor.test.ts`.
- [x] **Correctif §5.2** — route review documents chauffeur corrigée en
      `/:id/documents/:docId/review` (elle était inaccessible).
- [x] **Phase 2** — surface publique : `/api/public/{rooms,categories,banners,events,tourism,escapades,discover,reviews,reservations/check,receipts,geocode,newsletter,contact,translations}` montée, alias historiques conservés et marqués dépréciés (`Deprecation`, `Sunset`, `Link`) quand la route canonique existe. Tests `src/http/surfaces/public.test.ts` + `src/index.test.ts` (accès, non-exposition des écritures, en-têtes). `media.ts` reste inchangé sous `/api/media`.
- [x] **Phase 3 (backend)** — surface client montée sous `/api/client/{profile,favorites,reservations,reviews,notifications,messages,taxi,tracking,tracking/drivers,privacy,payments}`. Correctifs : `clientId` taxi supprimé et identité résolue depuis `req.actor` ; `POST /taxi-bookings/create-mission` et `GET /client-missions` exigent Clerk ; `GET /reservations/:id` vérifie l’appartenance (client, sinon 404) ; `GET /client/messages/conversations/:id*` déjà scopé par participant ; `payments` surface strictement limité au payeur ; PII utilise le fallback `req.actor.clerkUserId`. Alias client dépréciés dans `http/legacy.ts` (successeurs dynamiques pour `:id`), routes partagées/non migrées laissées sans en-tête (messages `conversations/:id*`, `/api/payments`, `/api/pii`, tracking, chauffeur, notifications POST gérant, `clients` POST). Tests `src/http/surfaces/client.test.ts` (28) + `src/index.test.ts` (en-têtes dépréciation/non-dépréciation).
- [~] **Phase 4 (backend)** � surface g�rant mont�e (profil sans `:id`, rooms/reservations/notifications/messages/payouts/premium/partners/uploads) + alias legacy d�pr�ci�s + tests contrat. Reste migration frontend g�rant.
- [x] **Phase 5 (backend)** � surface chauffeur compl�te c�t� backend (auth/profil/missions/accept/action/payouts/tracking/messages/location), alias legacy cibl�s d�pr�ci�s, stats/cleanup location s�curis�s sous admin. Reste v�rification app mobile chauffeur (hors repo).
- [ ] Phases 6 � 7 � � venir ; migration des services mobile vers `/api/public/*` et `/api/client/*` � effectuer (validation E2E en attente r�seau/appareil).
