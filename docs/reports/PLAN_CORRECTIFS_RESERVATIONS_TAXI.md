# Plan de correctifs — réservations chambre & taxi (P0 / P1 / P2)

> Suite de l'analyse `ANALYSE_DYSFONCTIONNEMENTS.md` et des plans A→D.
> Objectif : sécuriser l'argent, puis fiabiliser le dispatch et les cycles de vie, puis améliorer l'UX et l'observabilité.
> Format : chaque lot est indépendant, testable et validable par `tsc` + `lint` + tests ciblés.

---

## 0. Principes directeurs

1. **L'argent d'abord** : aucun paiement encaissé sans prestation ne doit rester sans remboursement possible.
2. **Une seule source de vérité par état** : les transitions de statut doivent être conditionnelles en SQL (`WHERE status = ...`), pas seulement vérifiées en JS.
3. **Idempotence partout** : webhooks, rejeux mobile, doubles clics, files offline.
4. **Pas de régression des surfaces canoniques** : `/api/client/...`, `/api/chauffeur/...`, `/api/gerant/...` ; les alias legacy restent des alias.
5. **Chaque lot = migration + code + tests + snapshot de routes si nouvelle route**.
6. **Feature flags** pour les comportements sensibles : `TAXI_REFUNDS_ENABLED`, `TAXI_PAYMENT_TIMEOUT_ENABLED`, `TAXI_SCHEDULED_RIDES_ENABLED`.

---

## 1. Tableau de synthèse

| Priorité | Lot | Risque couvert | Effort | Dépend de |
|---|---|---|---|---|
| **P0** | P0.1 Remboursement taxi générique | Client débité sans course, aucun refund possible | Élevé | — |
| **P0** | P0.2 Annulation client taxi + annulation chauffeur | Client bloqué, chauffeur bloqué, argent sans issue | Moyen | P0.1 |
| **P0** | P0.3 Unicité + expiration des checkouts taxi | Double débit, liens morts, paiements zombies | Moyen | — |
| **P0** | P0.4 Garde dates/statut réservation chambre | Ghost booking, payout sur séjour passé | Faible | — |
| **P0** | P0.5 Reprise automatique des remboursements échoués | `annulee + paid` sans refund, perte silencieuse | Moyen | P0.1 |
| **P1** | P1.1 Anti double-booking chauffeur à la création | Deux courses simultanées pour un chauffeur | Faible | — |
| **P1** | P1.2 Dispatch : `dispatched_at`, expiration glissante, notifications | Mission qui expire sans prévenir, compteur figé | Moyen | P1.1 |
| **P1** | P1.3 Timeout des missions `accepted` non payées | Chauffeur immobilisé indéfiniment | Moyen | P0.1 |
| **P1** | P1.4 Crédit chauffeur unique (`driver_credited_at`) | Double crédit ou crédit manquant | Faible | — |
| **P1** | P1.5 Validation marché + `pickupTime` | Tarif/devise incohérents, courses planifiées fantômes | Faible | — |
| **P1** | P1.6 Annulation chauffeur → réassignation si non payé | Client annulé alors qu'un autre chauffeur pouvait prendre | Moyen | P1.1 |
| **P1** | P1.7 Cohérence disponibilité chambre + annulation `en_attente` | Chambre invisible, client bloqué sur une demande non engagée | Faible | — |
| **P1** | P1.8 Notifications réelles d'expiration + relances | Clients qui découvrent l'annulation trop tard | Moyen | — |
| **P1** | P1.9 Annulation gérant / no-show (cadrage + MVP) | Gérant bloqué, litiges, payout sans séjour | Élevé | Décision métier |
| **P2** | P2.1 Géofencing / OTP / arrivée idempotente | Chauffeur peut marquer arrivé/terminé à distance | Moyen | — |
| **P2** | P2.2 Check-in/out horaires + fuseau + modification séjour | Fenêtre d'annulation imprécise, pas de prolongation | Élevé | — |
| **P2** | P2.3 Clawback / dette gérant + snapshot commission | Perte plateforme après refund post-payout | Élevé | Décision métier |
| **P2** | P2.4 Idempotence `client_key` avec hash de payload | Rejeu avec une autre chambre/date | Faible | — |
| **P2** | P2.5 Observabilité : événements réservation + métriques | Expirations et refunds non auditables | Moyen | — |
| **P2** | P2.6 UX mobile/front (annulation, compte à rebours, refund) | Parcours incomplets | Moyen | P0/P1 |

---

# PLAN E — P0 : sécuriser l'argent

## P0.1 — Remboursement taxi générique

### Objectif
Permettre le remboursement d'un paiement `purpose = 'taxi'`, que la mission soit annulée par le chauffeur, le client, la plateforme, ou qu'un paiement tardif arrive sur une mission déjà annulée/expirée.

### Modifications
- `backend/src/payments/service/refund.ts`
  - Extraire une fonction générique :
    ```ts
    requestPaymentRefund({
      paymentId,
      amount?,
      reason,
      requestedBy,
      missionId?,
      reservationId?,
    })
    ```
  - `requestReservationRefund` devient un wrapper qui résout la réservation puis appelle la fonction générique.
  - `processCinetpayRefund` : accepter un contexte mission (téléphone client via `missions.client_phone_number` ou `clients`, market via `payments.market`) au lieu d'exiger `metadata.reservation_id`.
- `backend/src/services/taxiRefund.ts` (nouveau)
  - `requestTaxiMissionRefund(missionId, { reason, requestedBy, amount? })`
  - Résout le paiement réussi via `missions.payment_reference` **et** via `payments.mission_id` (après migration), calcule le restant remboursable, appelle `requestPaymentRefund`.
  - Met à jour `missions.refund_status`, `missions.refunded_amount`, `missions.refunded_at`.
- `backend/src/routes/drivers.ts`
  - `cancelMissionHandler` : charger `is_paid`, `payment_reference`, `price` ; après passage en `cancelled`, appeler le refund si payé ; renvoyer l'état du refund dans la réponse.
- `backend/src/routes/taxi-bookings.ts`
  - Nouveau handler `clientCancelMissionHandler` (voir P0.2) avec refund si payé.
- `backend/src/payments/service/applyEvent.ts`
  - Dans la branche `taxi`, lire la mission **avant** de marquer payé.
  - Si `status IN ('cancelled','expired')` : ne pas passer `is_paid = true`, appeler `requestTaxiMissionRefund` (`reason: 'platform_cancellation'` ou `'auto_expiry'`), notifier le client.
  - Si `status = 'completed'` et `driver_credited_at IS NULL` : marquer payé **et** créditer le chauffeur une seule fois.
  - Sinon : transition `is_paid` idempotente comme aujourd'hui.
- `backend/src/payments/service/refundAdmin.ts`
  - `retryAdminRefund` / `syncAdminRefund` : si `payment_refunds.mission_id` est renseigné, utiliser le chemin taxi au lieu d'exiger une réservation.
- `backend/src/routes/admin.ts`
  - Exposer les refunds taxi dans la liste back-office (mission, client, montant, statut).

### Migration
`backend/migrations/20261221090000_taxi_refunds.sql`
```sql
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS mission_id TEXT REFERENCES public.missions(id) ON DELETE SET NULL;

ALTER TABLE public.payment_refunds
  ADD COLUMN IF NOT EXISTS mission_id TEXT REFERENCES public.missions(id) ON DELETE SET NULL;

ALTER TABLE public.missions
  ADD COLUMN IF NOT EXISTS refund_status TEXT,
  ADD COLUMN IF NOT EXISTS refunded_amount BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ;

-- Backfill des paiements taxi existants depuis metadata.
UPDATE public.payments
   SET mission_id = NULLIF(metadata->>'mission_id', '')
 WHERE purpose = 'taxi' AND mission_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_payments_mission ON public.payments(mission_id);
CREATE INDEX IF NOT EXISTS idx_payment_refunds_mission ON public.payment_refunds(mission_id);
```

### Tests
- `backend/src/tests/taxi-mission-refund.test.ts` (nouveau)
  1. Annulation chauffeur sur mission `accepted` payée → refund demandé, mission `refund_status = requested`, push client.
  2. Annulation client sur mission `accepted` payée → idem.
  3. Webhook tardif sur mission `cancelled` → `is_paid` reste faux, refund demandé, pas de double refund.
  4. Rejeu du webhook → aucun second refund (`REFUND_EXCEEDS_PAYMENT` absorbé).
  5. Refund provider en échec → `manual_required`/`failed`, mission expose l'état, job P0.5 reprend.
- Étendre `src/payments/service/applyEvent.test.ts` : mission `cancelled` + webhook succès.
- Étendre `src/tests/taxi-mission-actions.test.ts` : complétion payée → crédit une seule fois.

### Critères d'acceptation
- Aucune mission taxi payée puis annulée ne reste sans refund demandé.
- Un paiement tardif ne peut pas rendre `is_paid = true` une mission annulée.
- Le back-office voit et peut relancer un refund taxi.

### Décisions métier à trancher
- Annulation **en cours de course** (`in_progress`) : remboursement total, partiel, ou aucun ? Recommandation : total si le chauffeur annule, aucun si le client annule après départ, avec escalade support.
- Frais éventuels sur annulation client taxi : aucun pour l'instant.

---

## P0.2 — Annulation client taxi + politique d'annulation chauffeur

### Objectif
Donner au client un moyen d'annuler, et éviter qu'une annulation chauffeur laisse le client sans solution.

### Modifications
- `backend/src/routes/taxi-bookings.ts`
  - `clientCancelMissionHandler` :
    - Vérifie l'appartenance (`client_id = req.actor.client.id`).
    - Statuts autorisés : `pending`, `accepted` (non payé = annulation libre ; payé = refund).
    - `in_progress` : refus self-service (`MISSION_IN_PROGRESS`) → support.
    - Passage conditionnel :
      ```sql
      UPDATE missions
         SET status = 'cancelled',
             cancelled_reason = 'client_cancelled',
             cancelled_at = now(),
             updated_at = now()
       WHERE id = $1 AND client_id = $2
         AND status IN ('pending','accepted')
      ```
    - Libération chauffeur (`is_available = true` si aucune autre mission active).
    - Événement `mission_dispatch_events` (`cancelled`, `by: 'client'`).
    - Push + WS chauffeur et client.
    - Refund si `is_paid` (P0.1).
  - Routes :
    ```ts
    router.patch('/missions/:missionId/cancel', requireClerkAuth, clientCancelMissionHandler);
    clientRouter.patch('/missions/:missionId/cancel', clientCancelMissionHandler);
    ```
    → canonique : `PATCH /api/client/taxi/missions/:missionId/cancel`
    → legacy : `PATCH /api/taxi-bookings/missions/:missionId/cancel`
- `backend/src/routes/drivers.ts`
  - `cancelMissionHandler` :
    - Si `accepted` **non payé** : réassigner (P1.6) plutôt qu'annuler, ou annuler + relancer la recherche.
    - Si payé : annuler + refund (P0.1).
    - Si `in_progress` : annuler + incident + refund selon décision métier.

### Tests
- `backend/src/tests/taxi-client-cancel.test.ts` (nouveau)
  1. Client annule `pending` → 200, chauffeur libéré, événement, push.
  2. Client annule `accepted` non payé → 200.
  3. Client annule `accepted` payé → refund demandé.
  4. Client annule `in_progress` → 409.
  5. Un autre client ne peut pas annuler → 404/403.
  6. Rejeu → idempotent (200 ou 409 stable, pas de double événement/refund).
- Snapshot routes : `UPDATE_ROUTE_SNAPSHOT=1 npx vitest run src/index.test.ts`.

---

## P0.3 — Unicité et expiration des checkouts taxi

### Objectif
Empêcher deux liens de paiement ouverts pour la même mission et fermer proprement les liens expirés.

### Modifications
- `backend/src/payments/service/checkout.ts`
  - `CreateCheckoutInput` : ajouter `missionId?: string`.
  - `findReusablePayment` : si `missionId`, filtrer `.eq('mission_id', missionId)`.
  - Insert : persister `mission_id`.
  - En cas de `23505`, renvoyer le gagnant via `findReusablePayment` (déjà géré pour les réservations).
- `backend/src/services/taxiPayment.ts`
  - `createTaxiMissionPayment` : passer `missionId` à `createCheckout`.
  - Après création/réutilisation : `UPDATE missions SET payment_reference = $1 WHERE id = $2`.
- `backend/src/payments/jobs/expireUnpaidTaxi.ts` (nouveau)
  - Sélectionne les paiements `purpose = 'taxi'`, statut ouvert, `expires_at < now() - 5 min`.
  - Vérifie le provider (`lookupProviderPayment`) :
    - succès → `claimSucceededPayment` (qui gère le cas mission annulée via P0.1) ;
    - sinon → `status = 'expired'`.
  - Notifie le client « lien expiré, relancez le paiement » (push + cloche).
- `backend/src/payments/jobs/index.ts`
  - Ajouter `expire-unpaid-taxi` dans `runPaymentJobs`, après `expire-unpaid`.
- `backend/src/routes/taxi-bookings.ts`
  - `createMissionPaymentSession` : si un paiement existe mais expiré, le marquer `expired` avant d'en créer un nouveau (ce que fera le job ; ajouter un nettoyage opportuniste ici).

### Migration
`backend/migrations/20261221091000_taxi_payment_unique.sql`
```sql
CREATE UNIQUE INDEX IF NOT EXISTS payments_one_open_taxi_mission
  ON public.payments (mission_id, amount_xof)
  WHERE purpose = 'taxi'
    AND status IN ('created','pending','requires_action')
    AND expires_at IS NOT NULL
    AND mission_id IS NOT NULL;
```

### Tests
- `backend/src/tests/taxi-payment-session.test.ts` (nouveau)
  1. Deux appels concurrents → une seule ligne `payments`, même `reference`.
  2. Après expiration, un nouveau checkout est créé et l'ancien est `expired`.
  3. Un webhook de succès sur l'ancien lien après expiration → refund/alerte, pas de double `is_paid`.
  4. `expireUnpaidTaxi` ne touche pas les paiements réservation.
- `src/payments/jobs/index.test.ts` : ordre d'exécution et tolérance aux erreurs.

---

## P0.4 — Garde dates et statut des réservations chambre

### Objectif
Interdire les séjours passés et empêcher la re-confirmation d'une réservation annulée/expirée.

### Modifications
- `backend/src/validations/reservation.ts`
  - `reservationCreateSchema` : `date_debut >= today` (UTC pour l'instant, à raffiner P2.2), message clair.
  - `reservationCheckQuerySchema` : même garde.
- `backend/migrations/20261221092000_reservation_integrity.sql`
  - Remplacer `confirm_reservation_checked` :
    - lire aussi `statut` et `date_debut` ;
    - `IF v_statut <> 'en_attente' THEN RAISE EXCEPTION 'RESERVATION_NOT_PENDING';`
    - `IF v_debut < to_char(current_date, 'YYYY-MM-DD') THEN RAISE EXCEPTION 'DATE_IN_PAST';`
    - conserver les contrôles de conflit et quotas.
  - Option défensive : ajouter le contrôle de date dans `create_reservation_checked` (`DATE_IN_PAST`).
- `backend/src/routes/reservations.ts`
  - Mapper `RESERVATION_NOT_PENDING` → 409, `DATE_IN_PAST` → 400/409.
  - `updateReservationStatus` : si déjà `confirmee`, renvoyer la réservation sans renvoyer une seconde notification (idempotence).
  - Corriger le commentaire « frais de 2 % » → 3 % (cohérence avec `cancellation.ts`).
- `backend/src/routes/admin.ts`
  - Le endpoint `check-availability` doit gérer `RESERVATION_NOT_PENDING` / `DATE_IN_PAST`.

### Tests
- `backend/src/tests/reservation-integrity.test.ts` (nouveau)
  1. Création avec `date_debut` passée → 400.
  2. Confirmation d'une réservation `annulee` → 409 `RESERVATION_NOT_PENDING`.
  3. Confirmation d'une réservation `en_attente` avec date passée → 409 `DATE_IN_PAST`.
  4. Confirmation d'une réservation déjà `confirmee` → idempotente, pas de doublon de notification.
  5. Conflit de dates toujours détecté.
- Étendre `src/routes/reservationsPayment.test.ts` si nécessaire.

### Critères d'acceptation
- Impossible de créer/confirmer un séjour passé via l'API, même avec un ID valide.
- Une réservation annulée ne peut pas redevenir `confirmee`.

---

## P0.5 — Reprise automatique des remboursements échoués

### Objectif
Ne jamais laisser une réservation `annulee` payée sans remboursement, ni un refund `failed`/`manual_required` sans reprise.

### Modifications
- `backend/src/payments/jobs/retryFailedRefunds.ts` (nouveau)
  - Scanne `payment_refunds` avec `status IN ('failed','manual_required')`, `updated_at < now() - 10 min`, `attempts < 5`.
  - Pour une réservation : `requestReservationRefund` avec le motif d'origine.
  - Pour une mission taxi : `requestTaxiMissionRefund` (P0.1).
  - Backoff exponentiel (10 min, 30 min, 2 h, 6 h) stocké dans `policy_snapshot.retry`.
  - Ne jamais retenter un refund `succeeded`.
- `backend/src/payments/jobs/index.ts`
  - Ajouter le job après `expire-paid`.
- `backend/src/routes/reservations.ts`
  - `cancelReservation` : ne plus avaler silencieusement l'échec ; renvoyer
    ```json
    { "refund": { "state": "requested|processing|failed|manual_required", "reason": "..." } }
    ```
  - Même contrat pour l'annulation gérant (P1.9) et l'annulation taxi (P0.2).
- `backend/src/payments/service/refundReconcile.ts`
  - Étendre la réconciliation aux réservations `annulee` + `payment_status = 'paid'` quand un refund `failed` existe (aujourd'hui limité à `en_attente`).

### Migration
`backend/migrations/20261221093000_refund_retry.sql`
```sql
ALTER TABLE public.payment_refunds
  ADD COLUMN IF NOT EXISTS attempts SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_payment_refunds_retry
  ON public.payment_refunds (next_retry_at)
  WHERE status IN ('failed','manual_required');
```

### Tests
- `backend/src/tests/refund-retry-job.test.ts` (nouveau)
  1. Refund `failed` réservation → retenté, `attempts` incrémenté.
  2. Refund `failed` taxi → retenté via mission.
  3. Refund `succeeded` → jamais retenté.
  4. `next_retry_at` respecté (pas de retry avant l'échéance).
  5. Après 5 tentatives → `manual_required` + alerte admin.
- Étendre `src/payments/jobs/index.test.ts`.

---

# PLAN F — P1 : fiabilité opérationnelle

## P1.1 — Anti double-booking chauffeur à la création

### Objectif
Un chauffeur ne peut pas avoir deux missions actives (`pending`, `accepted`, `in_progress`).

### Modifications
- `backend/src/routes/taxi-bookings.ts` — `createMission` :
  - Transaction :
    ```sql
    BEGIN;
    SELECT id, is_available FROM drivers WHERE id = $1 FOR UPDATE;
    SELECT 1 FROM missions
     WHERE driver_id = $1
       AND status IN ('pending','accepted','in_progress')
     LIMIT 1;
    -- si trouvé → ROLLBACK + 409 DRIVER_BUSY
    INSERT INTO missions (...);
    COMMIT;
    ```
  - Vérifier aussi `is_available = true` (sauf mission planifiée, P2).
  - Erreur 409 `DRIVER_BUSY` avec message clair.
- Migration : index
  ```sql
  CREATE INDEX IF NOT EXISTS idx_missions_driver_active
    ON public.missions (driver_id, status)
    WHERE status IN ('pending','accepted','in_progress');
  ```
- `backend/src/routes/drivers.ts` : libérer le chauffeur de façon conditionnelle (ne pas le rendre disponible s'il a une autre mission active).

### Tests
- `backend/src/tests/taxi-booking-creation.test.ts` (nouveau)
  1. Création sur chauffeur disponible → 200.
  2. Deux créations concurrentes → une seule réussit, l'autre 409.
  3. Chauffeur avec mission `accepted` → 409.
  4. Après annulation/expiration, le chauffeur redevient réservable.
- Test de concurrence avec `Promise.all` sur le même `vehicleId`.

---

## P1.2 — Dispatch : `dispatched_at`, expiration glissante, notifications

### Objectif
Le délai de dispatch repart à chaque réassignation, et l'expiration est visible/notifiée.

### Modifications
- Migration :
  ```sql
  ALTER TABLE public.missions
    ADD COLUMN IF NOT EXISTS dispatched_at TIMESTAMPTZ;
  UPDATE public.missions SET dispatched_at = created_at WHERE dispatched_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_missions_pending_dispatch
    ON public.missions (COALESCE(dispatched_at, created_at))
    WHERE status = 'pending';
  ```
- `createMission` : `dispatched_at = now()`.
- `declineMissionHandler` : lors de la réassignation, `dispatched_at = now()`.
- Extraire `expireStalePendingMissions()` dans `backend/src/services/missionDispatch.ts` (une seule implémentation, utilisée par `taxi-bookings.ts` et le cron).
- Requête d'expiration :
  ```sql
  WHERE status = 'pending'
    AND COALESCE(dispatched_at, created_at)
        < now() - make_interval(mins => COALESCE(settings.dispatch_timeout_minutes, 30))
  ```
- Sur expiration :
  - `mission_dispatch_events` (`expired`, meta `{ attempts, lastDriverId }`) ;
  - push client `mission_expired` ;
  - broadcast WS client `mission_expired` ;
  - libération chauffeur conditionnelle.
- Déplacer le cron dans le job leader-elected (`startScheduledJobs` ou `startPaymentJobs`) et supprimer le `setInterval` brut de `index.ts`.

### Tests
- `backend/src/tests/taxi-dispatch-expiry.test.ts` (nouveau)
  1. Mission créée il y a 31 min → expirée.
  2. Réassignée il y a 5 min → non expirée.
  3. Expiration → événement + push + WS + chauffeur libéré.
  4. Deux instances/jobs concurrents → une seule expiration (idempotence SQL).
- Vérifier que `decline` met bien `dispatched_at = now()`.

---

## P1.3 — Timeout des missions `accepted` non payées

### Objectif
Libérer le chauffeur si le client ne paie pas.

### Modifications
- Migration :
  ```sql
  ALTER TABLE public.taxi_market_settings
    ADD COLUMN IF NOT EXISTS payment_timeout_minutes SMALLINT NOT NULL DEFAULT 15;
  ```
- `backend/src/services/missionDispatch.ts` : `expireUnpaidAcceptedMissions(now)`.
  - Sélection : `status = 'accepted'`, `is_paid IS NOT TRUE`, `price_finalized_at < now() - interval`, pas de paiement en cours ? (si checkout encore ouvert, on peut laisser jusqu'à expiration du checkout).
  - Annulation conditionnelle :
    ```sql
    UPDATE missions
       SET status = 'cancelled',
           cancelled_reason = 'payment_timeout',
           cancelled_at = now()
     WHERE id = $1 AND status = 'accepted' AND is_paid IS NOT TRUE
    ```
  - Événement `payment_timeout`, push client, WS, libération chauffeur.
- Job toutes les 2 min dans `startPaymentJobs` (ou `startScheduledJobs`).
- Feature flag `TAXI_PAYMENT_TIMEOUT_ENABLED`.

### Tests
- `backend/src/tests/taxi-payment-timeout.test.ts` (nouveau)
  1. `accepted` non payé depuis 16 min → annulé, chauffeur libéré.
  2. Payé entre-temps → non annulé.
  3. Paiement tardif après annulation → refund (P0.1).
  4. Un client qui a un checkout encore valide n'est pas annulé avant l'expiration du checkout (ou policy explicite).

---

## P1.4 — Crédit chauffeur unique

### Objectif
Éviter double crédit ou crédit manquant lors d'une complétion/paiement tardif.

### Modifications
- Migration :
  ```sql
  ALTER TABLE public.missions
    ADD COLUMN IF NOT EXISTS driver_credited_at TIMESTAMPTZ;
  ```
- `taxi-bookings.ts` (`go_to_destination`) :
  - Transaction : si `is_paid` et `driver_credited_at IS NULL`, créditer puis marquer `driver_credited_at = now()`.
- `applyEvent.ts` (taxi) : si mission `completed` et `driver_credited_at IS NULL`, créditer une seule fois puis marquer.
- Backfill : les missions `completed` + `is_paid` existantes → `driver_credited_at = completed_at` (si le crédit a déjà été fait) ; à vérifier manuellement avant migration.

### Tests
- Complétion payée → un crédit.
- Webhook rejoué → pas de second crédit.
- Mission complétée non payée puis payée → un crédit.

---

## P1.5 — Validation marché + `pickupTime`

### Objectif
Éviter les tarifs/devises incohérents et les courses planifiées fantômes.

### Modifications
- `createMissionValidators` :
  - `market` : `isIn([...MARKETS])` au lieu de `isString()`.
  - `pickupTime` : date future (`>= now + 5 min`), et `<= now + 2 h` tant que le dispatch planifié n'existe pas.
  - `arrivalTime` : cohérent avec `pickupTime` si fourni.
- `createMission` :
  - Ignorer le `market` client s'il diffère du marché du chauffeur/du lieu ; log + 400 `MARKET_MISMATCH`.
  - Vérifier que le véhicule et le chauffeur sont bien du même marché.
- `getVehicleDetail` / `available-vehicles` : même logique de marché.
- Feature flag `TAXI_SCHEDULED_RIDES_ENABLED` (false par défaut) : si false, refuser explicitement `pickupTime > now + 2 h` avec un code dédié.

### Tests
- Marché inconnu → 400.
- Marché différent du chauffeur → 400.
- `pickupTime` passé → 400.
- `pickupTime` à +3 h avec flag false → 409 `SCHEDULED_RIDES_NOT_SUPPORTED`.

---

## P1.6 — Annulation chauffeur → réassignation si non payé

### Objectif
Ne pas annuler une course qu'un autre chauffeur peut prendre.

### Modifications
- Extraire `reassignMission(missionId, { excludeDriverId, reason })` depuis `declineMissionHandler`.
- `cancelMissionHandler` :
  - `accepted` + non payé → réassignation (comme un decline), pas annulation.
  - `accepted` + payé → annulation + refund (P0.1).
  - `in_progress` → annulation + incident + refund selon décision.
  - `pending` → équivalent decline.
- Réutiliser la sélection par proximité et `declined_driver_ids`.
- Événements `reassigned` / `cancelled` cohérents.

### Tests
- Chauffeur annule `accepted` non payé → mission réassignée, client notifié, pas de refund.
- Chauffeur annule `accepted` payé → refund, pas de réassignation.
- Aucun chauffeur disponible → `dispatch_pending` + expiration.

---

## P1.7 — Cohérence disponibilité chambre + annulation `en_attente`

### Objectif
Aligner la recherche et la création, et laisser le client annuler une demande non engagée.

### Modifications
- `backend/src/routes/rooms.ts` — `listAvailableRooms` :
  - Filtrer les chevauchements sur `statut = 'confirmee'` uniquement (aligné sur `has_date_conflict` et `create_reservation_checked`).
  - Option : badge « demande en cours » côté gérant uniquement.
- `backend/src/routes/reservations.ts` — `cancelReservation` :
  - Si `statut = 'en_attente'` : annulation libre, sans frais, sans fenêtre 24 h.
  - Si `statut = 'confirmee'` : appliquer `canCancelReservation` + frais 3 %.
- Tests :
  - Chambre avec `en_attente` → visible dans `/rooms/available` mais création concurrente toujours possible.
  - Client annule `en_attente` à J-1 → 200.
  - Client annule `confirmee` à J-1 → 403.

---

## P1.8 — Notifications réelles d'expiration + relances

### Objectif
Remplace les `TODO` des jobs d'expiration et prévenir avant l'échéance.

### Modifications
- `backend/src/jobs/expireStalePending.ts` et `expireUnpaidConfirmed.ts` :
  - Remplacer le `TODO` par un envoi réel :
    - `client_notifications` (cloche) ;
    - email via `sendClientNotificationEmail` ;
    - push si `clients.device_token`.
  - Idempotence : `id = reservation-expired-${reservationId}` pour éviter les doublons.
- Relances :
  - `pending` : rappel gérant à H+12, client à H+20.
  - `confirmee` non payée : rappel client à H+6 et H+18.
- `expireStalePending` : sélectionner les IDs **avant** l'appel RPC pour notifier précisément (ou faire retourner les lignes par la RPC).
- Tests :
  - Job → une notification par réservation, pas de doublon au rejeu.
  - Email/push en échec → le job ne casse pas.

---

## P1.9 — Annulation gérant / no-show (cadrage + MVP)

### Objectif
Sortir du 403 « seul le client peut annuler une confirmée » tout en protégeant le client.

### Décisions à trancher
- Le gérant peut-il annuler une confirmée avec remboursement total + pénalité/score ?
- Le no-show est-il constaté par le gérant après `date_debut + 24 h` ? Quel remboursement ?
- Le client peut-il contester ?

### MVP recommandé
- Nouvelle route `POST /api/gerant/reservations/:id/gerant-cancel` avec `reason` obligatoire.
  - Remboursement total (`gerant_cancellation`), notification client, événement.
  - Pénalité gérant (compteur, futur score) — commencer par un log/événement.
- Nouveau statut `no_show` ou `annulee_reason = 'no_show'` après `date_debut + 24 h`, avec preuve/commentaire.
  - Payout : maintenir le versement (politique actuelle) ou rembourser partiellement — décision métier.
- Tests :
  - Gérant annule confirmée → refund total + notification.
  - Gérant ne peut pas marquer no-show avant `date_debut + 24 h`.
  - Client contestataire → statut `dispute` (P2).

---

# PLAN G — P2 : UX, observabilité, qualité

## P2.1 — Géofencing / OTP / arrivée idempotente
- `arrived_at_pickup` : n'émettre push/événement qu'une seule fois (vérifier `actions` avant).
- Option géofence : refuser `arrived_at_pickup` si distance > rayon configurable (ex. 300 m), avec override support.
- OTP de départ : code à 4 chiffres généré à l'acceptation, affiché au client, saisi par le chauffeur pour `pickup_client`.
- Tests : double arrivée → un seul push ; hors zone → 409 ; OTP invalide → 409.

## P2.2 — Check-in/out horaires + fuseau + modification séjour
- Ajouter `check_in_time` / `check_out_time` (rooms ou reservations) et `timezone` du marché.
- Calculer la deadline d'annulation avec l'heure locale réelle, pas `00:00 UTC`.
- Routes de modification de dates (avec re-vérification de conflit et re-paiement/remboursement du delta).
- Tests : deadline à 24 h réelles ; modification sans conflit ; delta de prix.

## P2.3 — Clawback / dette gérant + snapshot commission
- Si un refund intervient après payout : enregistrer une dette (`gerant_ledger` ou `payment_payouts` négatif) et l'imputer sur les payouts suivants.
- `computeGerantBalance` : ne plus clamper à 0 sans tracer la dette.
- Figer la commission au moment du séjour (`commission_percent` snapshot sur `payment_payouts` ou `reservations`).
- Tests : refund post-payout → solde négatif/dette ; payout suivant réduit ; commission stable.

## P2.4 — Idempotence `client_key` avec hash de payload
- Ajouter `client_key_hash` (hash stable de `room_id + dates + durée + montant`).
- Dans `create_reservation_checked` : si la clé existe avec un hash différent → `IDEMPOTENCY_KEY_REUSED`.
- Tests : même clé + même payload → même réservation ; même clé + payload différent → 409.

## P2.5 — Observabilité
- Table `reservation_events` (id, reservation_id, event_type, actor, meta, created_at) pour : created, confirmed, refused, cancelled, expired, paid, refunded, no_show.
- Événements mission : `expired`, `payment_timeout`, `refund_requested`, `refund_succeeded`, `refund_failed`.
- Métriques : missions expirées/jour, taux de refus, délai moyen d'acceptation, refunds en échec, payouts bloqués.
- Tests : chaque transition écrit un événement ; aucun événement en double.

## P2.6 — UX mobile / front
- Client taxi :
  - bouton « Annuler la course » (P0.2) ;
  - compte à rebours de paiement (P1.3) ;
  - statut refund visible ;
  - écran « chauffeur en approche » avec ETA (déjà partiellement là).
- Chauffeur :
  - timer « client n'a pas payé » ;
  - bouton « Annuler / Je ne peux plus prendre » avec conséquences claires ;
  - historique des missions annulées/expirées.
- Chambre :
  - afficher la deadline d'annulation réelle (P2.2) ;
  - statut « en attente de paiement » + rappel ;
  - annulation d'une demande `en_attente` sans frais (P1.7).
- Tests : Jest/tsc mobile, build frontend.

---

## 2. Ordre d'exécution recommandé

### Sprint 1 — P0 (1 à 2 semaines)
1. P0.4 (garde dates/statut) — faible effort, stoppe le risque majeur.
2. P0.1 (refund taxi) — socle des autres lots.
3. P0.2 (annulation client/chauffeur).
4. P0.3 (unicité/expiration checkouts).
5. P0.5 (retry refunds).

### Sprint 2 — P1 (2 à 3 semaines)
1. P1.1 (anti double-booking).
2. P1.2 (dispatch glissant + notifications).
3. P1.3 (timeout accepted non payé).
4. P1.4 (crédit unique).
5. P1.6 (annulation → réassignation).
6. P1.7 (cohérence chambre).
7. P1.8 (notifications expiration).
8. P1.5 (marché/pickupTime).
9. P1.9 (cadrage gérant/no-show).

### Sprint 3 — P2 (itérations)
P2.1 → P2.6 selon priorités produit.

---

## 3. Validation à chaque lot

### Backend
```bash
cd backend
npx tsc --noEmit --pretty false
npm run -s lint
npx vitest run src/tests/<lot>.test.ts src/payments/service/applyEvent.test.ts
UPDATE_ROUTE_SNAPSHOT=1 npx vitest run src/index.test.ts   # si nouvelle route
npm run migrate:check
npm run migrate
```

### Mobile chauffeur
```bash
cd stitch_ilehya_taxi_driver_onboarding/mobile
npx tsc --noEmit --pretty false
npm test
```

### Frontend client
```bash
cd frontend
npm run build
npm test        # si script disponible
```

### Règles
- Ne pas lancer la suite backend complète (~6 min) à chaque micro-édition ; ciblée d'abord, complète avant merge.
- Ne pas lancer deux `vitest` lourds en parallèle.
- Toute nouvelle route doit être ajoutée au snapshot `route-inventory.snapshot.json`.

---

## 4. Décisions métier à trancher avant P1/P2

| # | Décision | Recommandation |
|---|---|---|
| 1 | Commission taxi | Introduire 10-15 % ou documenter le 0 % assumé |
| 2 | Annulation client en cours de course | Aucun remboursement self-service, escalade support |
| 3 | Annulation chauffeur en cours de course | Remboursement total + incident |
| 4 | No-show client | Payout gérant maintenu + statut `no_show` + contestation |
| 5 | Courses planifiées | MVP : refuser > 2 h ; P2 : dispatch différé |
| 6 | Commission gérant | Figer au moment du séjour, pas au payout |
| 7 | Pénalités chauffeur | Compteur de refus/annulations, impact futur sur le dispatch |
| 8 | Frais d'annulation chambre | 3 % (code) — corriger les commentaires « 2 % » |

---

## 5. Definition of Done par lot

- [ ] Migration écrite, idempotente, testée sur base vide et base existante.
- [ ] Code backend + types + validation.
- [ ] Routes canoniques + alias legacy si nécessaire.
- [ ] Tests unitaires et d'intégration ciblés.
- [ ] `tsc` + `lint` OK.
- [ ] Snapshot de routes régénéré si route ajoutée.
- [ ] Logs/événements ajoutés (pas de `console.log` silencieux).
- [ ] Documentation mise à jour (`docs/architecture/PAIEMENTS_HUB2.md` si refund/payout).
- [ ] Feature flag si comportement sensible.
- [ ] Test manuel scénario nominal + scénario d'échec.
