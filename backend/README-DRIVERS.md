# Backend pour les Chauffeurs

Ce document explique comment utiliser le backend pour gérer les chauffeurs de la plateforme Ilehya Taxi.

## Structure

### Modèles de données

Le backend utilise les tables suivantes pour gérer les chauffeurs :

- `drivers` - Informations sur les chauffeurs
- `vehicles` - Informations sur les véhicules des chauffeurs
- `driver_verification_documents` - Documents de vérification (photo visage, permis de conduire)
- `missions` - Missions de taxi
- `driver_payouts` - Retraits / solde chauffeur (PawaPay)
- `mission_location_points` - Historique des positions GPS des missions

### Routes API

#### Chauffeurs

- `POST /api/drivers/register-step-1` - Inscription étape 1 (informations personnelles)
- `POST /api/drivers/register-step-2` - Inscription étape 2 (documents de vérification)
- `POST /api/drivers/register-step-3` - Inscription étape 3 (informations du véhicule)
- `POST /api/drivers/login` - Connexion du chauffeur (email + mot de passe)
- `POST /api/drivers/login/phone` - Connexion du chauffeur (téléphone + mot de passe)
- `GET /api/drivers/profile` - Obtenir le profil du chauffeur
- `PATCH /api/drivers/availability` - Mettre à jour la disponibilité du chauffeur
- `GET /api/drivers/missions` - Obtenir les missions du chauffeur
- `PATCH /api/drivers/missions/:missionId/accept` - Accepter une mission
- `PATCH /api/drivers/missions/:missionId/complete` - Compléter une mission
- `GET /api/drivers/:driverId/location` - Position actuelle du chauffeur (authentifié : chauffeur lui-même ou client en mission)
- `GET /api/driver-payouts/balance` - Solde chauffeur
- `GET /api/driver-payouts/history` - Historique des retraits
- `PATCH /api/driver-payouts/settings` - Paramètres de retrait (mobile money)
- `POST /api/driver-payouts/withdrawals` - Demande de retrait (solde -> PawaPay)

#### Réservations de Taxi

- `GET /api/taxi-bookings/available-vehicles` - Obtenir les véhicules disponibles
- `GET /api/taxi-bookings/vehicle/:vehicleId` - Obtenir les détails d'un véhicule
- `POST /api/taxi-bookings/create-mission` - Créer une mission de taxi
- `GET /api/taxi-bookings/client-missions` - Obtenir les missions d'un client
- `PATCH /api/taxi-bookings/missions/:missionId/action` - Mettre à jour l'action d'une mission (crédit chauffeur)

#### Paiement d'une course de taxi (PawaPay)

- `POST /api/taxi-bookings/create-mission` crée la mission puis un checkout
  PawaPay (purpose `taxi`) pour le prix estimé. La réponse expose le paiement :
  `{ state: 'checkout', session }` ou `{ state: 'unavailable', reason }`.
- Le webhook PawaPay (succès) marque la mission `is_paid = true`
  (`missions.payment_reference` porte la référence externe).
- La finalisation (`action: 'go_to_destination'`) crédite le chauffeur
  (`drivers.balance`) **uniquement si la course a été payée**.

#### Suivi en temps réel (Tracking / ETA)

- `GET /api/mission-tracking/:missionId` - Snapshot tracking + ETA d'une mission (client chauffeur via JWT, chauffeur via JWT)
- `POST /api/mission-tracking/:missionId/location` - Position GPS du chauffeur assigné (anti-replay, plausibility)
- `GET /api/location-tracking/driver-location` - Position brute du chauffeur (route historique)
- WebSocket `ws://<host>/api/chat/ws` - Chat chauffeur/client par mission

## Installation

1. Installez les dépendances :
   ```bash
   npm install
   ```

2. Configurez les variables d'environnement dans `.env` :
   ```
   DATABASE_URL=postgresql://user:password@localhost:5432/ilehya
   FCM_SERVER_KEY=your_fcm_server_key
   APNS_PRIVATE_KEY=your_apns_private_key
   APNS_KEY_ID=your_apns_key_id
   APNS_TEAM_ID=your_apns_team_id
   APNS_BUNDLE_ID=your_apns_bundle_id
   ```

3. Exécutez les migrations pour créer les tables :
   ```bash
   npm run migrate
   ```

4. (Optionnel) Initialisez les données de test :
   ```bash
   node scripts/seed-drivers.mjs
   ```

## Utilisation

### Inscription d'un chauffeur

L'inscription se fait en 3 étapes :

1. **Étape 1** : Informations personnelles
   ```bash
   POST /api/drivers/register-step-1
   ```
   ```json
   {
     "firstName": "John",
     "lastName": "Doe",
     "email": "driver@example.com",
     "phoneNumber": "+2250701234567",
     "password": "securePassword123",
     "address": "123 Test Street, Abidjan"
   }
   ```

2. **Étape 2** : Documents de vérification
   ```bash
   POST /api/drivers/register-step-2
   ```
   Envoyer un formulaire avec les champs `facePhoto` et `driverLicense` contenant les fichiers.

3. **Étape 3** : Informations du véhicule
   ```bash
   POST /api/drivers/register-step-3
   ```
   ```json
   {
     "driverId": "driver_id_from_step_1",
     "brand": "Toyota",
     "model": "Corolla",
     "year": 2020,
     "type": "sedan",
     "hasAC": true,
     "hasWiFi": false,
     "licensePlate": "AB123CD"
   }
   ```
   Envoyer un formulaire avec le champ `vehiclePhotos` contenant les fichiers des photos du véhicule.

### Connexion d'un chauffeur

```bash
POST /api/drivers/login
```
```json
{
  "email": "driver@example.com",
  "password": "securePassword123"
}
```

Par téléphone (normalisé : `+225 07 00 00 00` == `+22507000000`) :

```bash
POST /api/drivers/login/phone
```
```json
{
  "phoneNumber": "+2250701234567",
  "password": "securePassword123"
}
```

La réponse renvoie un JWT maison :

```json
{
  "token": "<JWT avec role: 'driver'>",
  "driver": { "id": "...", "status": "verified", "currentStep": "completed" }
}
```

Le token chauffeur est signé avec `DRIVER_JWT_SECRET` (secret dédié chauffeur,
jamais partagé avec l'admin). Les clients utilisent quant à eux leurs tokens
Clerk.

### Retraits chauffeur (PawaPay)

- Création d'un retrait : `POST /api/driver-payouts/withdrawals` (solde ->
  mobile money via PawaPay).
- Vérification de la destination par l'admin : `PATCH /api/admin/drivers/:id/payout-verification`
  (obligatoire avant tout retrait).
- Réconciliation : `npm run pawapay:check` puis jobs de paiement
  (`npm run pawapay:payout:smoke` pour un retrait sandbox).

### Gestion des missions

1. **Obtenir les missions disponibles** :
   ```bash
   GET /api/taxi-bookings/available-vehicles?clientId=client_id&pickupTime=2024-01-01T10:00:00&pickupLocation=location&destinationLocation=destination
   ```

2. **Créer une mission** :
   ```bash
   POST /api/taxi-bookings/create-mission
   ```
   ```json
   {
     "clientId": "client_id",
     "vehicleId": "vehicle_id",
     "pickupAddress": "Plateau, Abidjan",
     "destinationAddress": "Cocody, Abidjan",
     "pickupTime": "2024-01-01T10:00:00",
     "clientPhoneNumber": "+2250701234567",
     "airport": "Felix Houphouet Boigny Airport",
     "flightNumber": "AF1234",
     "arrivalTime": "2024-01-01T09:00:00"
   }
   ```

3. **Accepter une mission** :
   ```bash
   PATCH /api/drivers/missions/mission_id/accept
   ```
   ```json
   {
     "driverId": "driver_id"
   }
   ```

4. **Compléter une mission** :
   ```bash
   PATCH /api/drivers/missions/mission_id/complete
   ```
   ```json
   {
     "driverId": "driver_id"
   }
   ```

## Notifications

Le backend supporte les notifications push via FCM (Firebase Cloud Messaging) et APNS (Apple Push Notification Service).

Pour activer les notifications, configurez les variables d'environnement :

- `FCM_SERVER_KEY` - Clé serveur FCM
- `APNS_PRIVATE_KEY` - Clé privée APNS
- `APNS_KEY_ID` - ID de clé APNS
- `APNS_TEAM_ID` - ID d'équipe APNS
- `APNS_BUNDLE_ID` - ID de bundle APNS

## Sécurité

- Les mots de passe sont hachés avec bcrypt
- Les tokens JWT sont utilisés pour l'authentification :
  - Admin : `ADMIN_JWT_SECRET`
  - Chauffeur : `DRIVER_JWT_SECRET` (dédié, 0% Clerk)
- Les fichiers sont validés avant téléchargement
- Les requêtes sont limitées avec rate limiting
- Le suivi chauffeur est authentifié (JWT chauffeur ou token client via mission) ;
  pas d'accès public à la position GPS
- Les webhooks PawaPay sont signés (RFC 9421) en production ; en sandbox
  `PAWAPAY_VERIFY_CALLBACKS=true` peut être activé

## Développement

Pour exécuter le serveur en mode développement :

```bash
npm run dev
```

Pour exécuter les tests :

```bash
npm test
```

Pour vérifier la qualité du code :

```bash
npm run lint
npm run typecheck
```