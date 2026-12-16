# 📱 Handoff Mobile — Chauffeur (API backend)

Ce document décrit **précisément** ce que l'application mobile chauffeur (et le
back-office mobile chauffeur) doit consommer du backend pour le périmètre taxi.

> Périmètre backend livré (branche courante) : chat temps réel, auth chauffeur,
> crédit chauffeur, retraits PawaPay, tracking/ETA, paiement course en ligne.

---

## 1. Base & conventions

- Base URL : `${API_URL}` (ex. `http://localhost:3001` en local, `https://api.ilehya.com` en prod).
- Préfixe : `/api`.
- Content-Type : `application/json` (multipart pour les uploads documents/vehicule).
- Erreurs : `{ "error": "<code/message>" }` avec code HTTP 400/401/403/404/409/422/500.
- Auth : `Authorization: Bearer <JWT>` (REST) ou `?token=<JWT>` (WebSocket chat).

---

## 2. Authentification chauffeur (JWT maison — 0 % Clerk)

Les chauffeurs n'utilisent **pas Clerk** : auth home-grown JWT avec `role: 'driver'`.
Les clients utilisent Clerk (tokens `clerk_*`).

### 2.1 Connexion chauffeur

```
POST /api/drivers/login
{ "email": "driver@example.com", "password": "…" }
→ 200 { "message": "Login successful", "token": "<JWT>", "driver": { "id", "firstName", "lastName", "email", "status", "currentStep" } }

POST /api/drivers/login/phone
{ "phoneNumber": "+2250701234567", "password": "…" }   // normalisé : 2250701234567 == +225 07 01 23 45 67
→ 200 { …même shape… }
```

- `drivers.status` doit être `verified` ou `active` (sinon 403 `Account not Verified`).
- Rate limit : `driverLoginLimiter` sur `/api/drivers/login`.

### 2.2 JWT chauffeur

- Claims : `{ id: <driver uuid>, email?: <string>, role: 'driver' }` (rôle `driver_registration`
  pendant les étapes 2/3).
- Expire : 24 h. Refresh tokens disponibles côté admin mais **pas encore pour le chauffeur**.
- Secrets : `ADMIN_JWT_SECRET` (admin) et `DRIVER_JWT_SECRET` (**dédié chauffeur**, distinct).
- Vérifié via `verifyTokenSync` (middleware/WS synchrones) ; rôle exigé par middleware :
  - `requireDriverAuth` → `role === 'driver'`
  - `requireDriverRegistrationAuth` → `role === 'driver_registration'`
  - `requireDriverOrClerkAuth` → driver **ou** client Clerk.
- Le WebSocket de position `/api/location/tracking` exige ce token
  (`?token=<JWT>`), voir §4.4.

### 2.3 Inscription chauffeur (3 étapes)

| Étape | Route | Auth | Body / Upload |
|---|---|---|---|
| 1 | `POST /api/drivers/register-step-1` | publique | `{firstName,lastName,email,phoneNumber,password,address}` → 201 `{driver, registrationToken}` |
| 2 | `POST /api/drivers/register-step-2` | `driver_registration` | multipart `facePhoto` + `driverLicense` |
| 3 | `POST /api/drivers/register-step-3` | `driver_registration` | multipart `vehiclePhotos` + JSON body `{driverId, brand, model, year, type, hasAC, hasWiFi, licensePlate}` |

Table dédiée : `driver_verification_documents` (type `face_photo` | `driver_license`).

---

## 3. Chat chauffeur ↔ client (temps réel)

### 3.1 WebSocket

```
WS /api/chat/ws?token=<driver JWT>&missionId=<missionId>
```

- `verifyClient` : token JWT chauffeur (via `DRIVER_JWT_SECRET`) **ou** token Clerk client.
- Sur message `{ type: 'auth', missionId }` → vérification d'accès mission (`verifyMissionAccess`).
- Events **client → serveur** : `{ type: 'auth', missionId? }`, `{ type: 'chat_message', missionId, senderId, senderType, content }`, `{ type: 'typing_start' | 'typing_stop', missionId, senderId, senderType }`, `{ type: 'message_read', missionId, messageId, readerId, readerType }`.
- Events **serveur → client** : `{ type: 'chat_message', ... }`, `{ type: 'typing_start' | 'typing_stop', ... }`, `{ type: 'message_read', ... }`, `{ type: 'auth_success', userId }`, `{ type: 'error', error }`.

### 3.2 REST messages

- `GET /api/messages/mission/:missionId` — messages d'une mission (auth chauffeur/client).
- `POST /api/messages/mission/:missionId` — envoi (acteur vérifié via `requireChatActor`).
- `PATCH /api/messages/mission/:missionId/read` — marquer les messages lus.

### 3.3 Messages (même routes, usage historique)

- `GET /api/messages/mission/:missionId` (historique), `POST`, `PATCH /mission/:missionId/read`.

---

## 4. Tracking / ETA (chauffeur)

### 4.1 Position GPS

```
POST /api/mission-tracking/:missionId/location
Authorization: Bearer <driver JWT>
{ "lat": 5.35, "lng": -4.01, "accuracy": 42, "speed": 12.5, "heading": 90, "timestamp": "ISO8601" }
→ 200 { ok: true, tracking: { …snapshot… } }
```

- Middleware : `requireDriverAuth` + le chauffeur doit être **assigné** à la mission.
- Anti-replay (`last_driver_location_at`), plausibility (speed/coord), stale, ETA source.
- Snapshot : position + ETA (OSRM : `osrmProvider`, routing configurable via `OSRM_*`, timeouts).

### 4.2 Lecture mission

```
GET /api/mission-tracking/:missionId
Authorization: Bearer <driver JWT | Clerk client>
→ 200 { …tracking snapshot + ETA… }
```

### 4.3 Position brute

```
GET /api/drivers/:driverId/location        (protégé : chauffeur lui-même OU client en mission)
GET /api/location-tracking/driver-location?driverId=...          (mêmes règles)
GET /api/location-tracking/driver-location-history?driverId=...  (mêmes règles)
PATCH /api/location-tracking/availability {isAvailable}          (JWT chauffeur, sa propre dispo)
GET  /api/location-tracking/driver-status?driverId=...            (mêmes règles)
```

### 4.4 Broadcast temps réel

- WS `/api/location/tracking` (broadcast driver position / mission lifecycle) — voir
  `src/services/locationTracking.ts`.
- **Chauffeur** : `?token=<driver JWT>` (signé `DRIVER_JWT_SECRET`). Le
  `driverId` en query est toléré s'il **correspond** au token ; sans token
  valide ou en cas d'identité différente, le serveur ferme le socket (code
  `1008`). Aucune position ne peut donc être publiée sous l'identité d'un autre
  chauffeur.
- **Client** : `?token=<Clerk JWT>` (obligatoire). Le serveur vérifie le token
  et résout `clients.id` depuis `clerk_user_id` ; c'est **cette** identité qui
  filtre les positions diffusées. `?clientId=<uuid>` est ignoré quand un token
  est fourni et n'est accepté seul qu'avec
  `LOCATION_WS_CLIENT_AUTH=optional` (migration).
- **`location_request`** (serveur → chauffeur) : quand le backend a besoin d'une
  position fraîche (acceptation d'une course), il envoie
  `{ "type": "location_request", "reason": "mission_accept" }`. L'app doit
  répondre **immédiatement** par son message de position habituel
  (`{ latitude, longitude }`) sur le même socket.

---

## 5. Missions taxi & crédit chauffeur

### 5.1 Disponibilité véhicules

```
GET /api/taxi-bookings/available-vehicles?clientId=...&pickupTime=...&pickupLocation=...&destinationLocation=...
```

### 5.2 Création de mission (demande client)

```
POST /api/taxi-bookings/create-mission
{
  "clientId": "<uuid client>",
  "vehicleId": "<uuid vehicle>",
  "pickupAddress": "…", "destinationAddress": "…",
  "pickupTime": "ISO8601", "clientPhoneNumber": "+225…",
  "airport": "…", "flightNumber": "…", "arrivalTime": "ISO8601",
  "pickupLat": 5.35, "pickupLng": -4.01, "destinationLat": 5.4, "destinationLng": -3.9,
  "market": "CI"
}
→ 200 { "missionId", "estimatedPrice", "pricing": {...}, "priceFinalized": false,
        "payment": { "state": "awaiting_acceptance" } }
```

- `estimatedPrice` est une **estimation** (position connue du chauffeur au moment
  de la demande). Aucun paiement n'est créé ici.
- La mission part en `pending` ; le chauffeur reçoit une notification.

### 5.3 Acceptation chauffeur = prix définitif

```
PATCH /api/drivers/missions/:missionId/accept   // requireDriverAuth (chauffeur assigné)
{ "lat": 6.368, "lng": 2.425 }                  // optionnel mais recommandé
→ 200 {
    "price": 1750, "priceFinalized": true,
    "pricing": { "pricePerKm": 500, "approachDistanceMeters": 900, ... },
    "locationRefreshed": true,
    "approachBilled": true,
    "paymentState": "checkout" | "pending_client"
  }
```

- À l'acceptation, le backend calcule le prix **définitif** :
  approche (position réelle du chauffeur → client, OSRM) + trajet (client →
  destination), × prix/km.
- **Envoyez `lat`/`lng` avec l'acceptation** : c'est la position lue au moment
  exact de l'acceptation, donc la plus fiable. Elle est enregistrée dans
  l'historique du chauffeur.
- Sans coordonnées, le backend utilise la dernière position connue si elle a
  moins de `TAXI_DRIVER_LOCATION_MAX_AGE_MS` (défaut 15 min).
- Si elle est plus ancienne, il envoie `location_request` au chauffeur connecté
  en WebSocket et attend jusqu'à `TAXI_DRIVER_LOCATION_REFETCH_TIMEOUT_MS`
  (défaut 5 s ; `0` désactive la relance). Une position obtenue → approche
  facturée.
- Si aucune position fraîche n'est obtenue, l'approche n'est pas facturée
  (`approachBilled: false`) : le client ne paie pas un trajet fantôme.
- La session PawaPay du prix définitif est créée automatiquement
  (`paymentState: 'checkout'`). Si PawaPay échoue, l'acceptation reste valide :
  le client peut relancer via `payment-session` (`pending_client`).
- `missions.price_finalized_at` est renseigné, le client est notifié (push + WS
  `mission_accepted` avec `price`).
- Appel idempotent : ré-accepter renvoie le prix déjà figé.

Côté client (Clerk), une fois le prix figé :

```
GET  /api/taxi-bookings/missions/:missionId/summary
POST /api/taxi-bookings/missions/:missionId/payment-session
→ { "state": "checkout", "session": { reference, checkoutUrl, ... } }
```

- `summary` : `status`, `price`, `priceFinalized`, `isPaid`, `canPay`, `payment`.
- `payment-session` : 409 `PRICE_NOT_FINALIZED` avant l'acceptation, `state:
  'paid'` si déjà réglée, sinon crée/réutilise la session PawaPay (`purpose:
  'taxi'`) sur le **prix définitif**.

### 5.4 Finalisation & crédit

```
PATCH /api/taxi-bookings/missions/:missionId/action
{ "action": "arrived_at_pickup" | "pickup_client" | "go_to_destination" }   // requireDriverAuth (chauffeur assigné)
```

- `pickup_client` → mission `in_progress` — **refusé (409 `MISSION_NOT_PAID`)**
  tant que le client n'a pas payé.
- `go_to_destination` → mission `completed` + **crédit chauffeur** (`drivers.balance += missions.price`)
  — **uniquement si la course a été payée** (`is_paid`, posé par le webhook PawaPay sur paiement réussi).

---

## 6. Wallet chauffeur & retrait PawaPay

Base : `/api/driver-payouts` (toutes routes chauffeur protégées `requireDriverAuth`).

| Méthode | Route | Description |
|---|---|---|
| GET | `/api/driver-payouts/balance` | Solde (`balance`, `market`, …) |
| GET | `/api/driver-payouts/history` | Historique payouts/retraits |
| PATCH | `/api/driver-payouts/settings` | Paramètres retrait (`mobile_money`, phone, provider, holder) |
| POST | `/api/driver-payouts/withdrawals` | Demande de retrait (body `{amount?, method, phone, provider, holderName}`) |

- Retrait : mobile money uniquement; vérification admin obligatoire avant retrait
  (`PATCH /api/admin/drivers/:id/payout-verification {verified: true}`).
- Transactionnelle : décrément du solde + création payout (23505 → 409).

---

## 7. Config backend (variables clés pour le mobile)

- `ADMIN_JWT_SECRET`, `DRIVER_JWT_SECRET`, `CLERK_SECRET_KEY`
- `PAWAPAY_API_KEY`, `PAWAPAY_MERCHANT_ID`, `PAWAPAY_ENV`, `PAWAPAY_BASE_URL`, `PAWAPAY_TIMEOUT_MS`, `PAWAPAY_CHECKOUT_TTL_MINUTES`, `PAYMENTS_APPLY_EVENTS`, `PAYMENTS_RETURN_BASE_URL`
- `OSRM_BASE_URL`, `OSRM_BASE_URL_<MARKET>`, `ROUTING_TIMEOUT_MS`, `ROUTING_RECOMPUTE_AFTER_MS`
  (préparation des instances par marché : `deploy/osrm/README.md`)
- Taxi : `TAXI_PRICE_PER_KM[_<MARKET>]`, `TAXI_DRIVER_LOCATION_MAX_AGE_MS`
  (défaut 15 min), `TAXI_DRIVER_LOCATION_REFETCH_TIMEOUT_MS` (défaut 5 s)
- Tracking : `TRACKING_STALE_AFTER_MS`, `TRACKING_MAX_ACCURACY_M`, `TRACKING_MAX_SPEED_MPS`,
  `LOCATION_WS_CLIENT_AUTH` (`required` par défaut ; `optional` = tolère
  temporairement `?clientId=` sans token Clerk)
- `DATABASE_URL`

---

## 8. Smoke & tests backend (pour valider le contrat mobile)

```bash
cd backend
npm test                       # suite complète
npm run typecheck
npm run migrate -- --check    # état migrations
npm run pawapay:check          # readiness PawaPay (sans état modifié)
npm run pawapay:payout:smoke -- --phone=+2250700000000 --amount=5000 --yes   # retrait sandbox
```

---

## 9. Points d'attention pour l'app mobile chauffeur

1. **Token** : rafraîchir avant 24 h ; l'expiry est court → flow de refresh à prévoir côté mobile.
2. **Chat** : l'identité vient **toujours du token** ; ne jamais envoyer d'identité côté client WS.
3. **Tracking** : le chauffeur envoie ses positions via `mission-tracking`; le client lit via
   mission/clerk. L'endpoint public `/api/drivers/:driverId/location` est désormais protégé.
4. **Paiement** : le crédit chauffeur n'est crédible que si `payment.state === 'checkout'` a abouti
   (webhook → `is_paid`).
5. **Retrait** : solde crédité uniquement après mission payée → puis retrait via PawaPay.
