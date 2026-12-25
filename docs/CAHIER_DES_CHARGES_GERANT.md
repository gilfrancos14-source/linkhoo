# Cahier des charges — Espace Gérant (plateforme Linkhoo / Ilehya)

| | |
|---|---|
| **Version** | 1.0 |
| **Date** | 25 décembre 2026 |
| **Statut** | Document de référence — rédigé à partir de l'état réel du code (commit `cd70ddf`) |
| **Périmètre** | Toutes les fonctionnalités réservées au rôle **gérant** (propriétaire / bailleur) de la plateforme |

---

## 1. Présentation générale

### 1.1 La plateforme

Linkhoo est une plateforme de **mise en relation entre voyageurs et gérants** d'hébergements (chambres, appartements), avec en complément un service de **taxi**. Le gérant y publie des chambres, reçoit des demandes de réservation, les confirme ou refuse, encaisse via la plateforme et gère la relation avec ses voyageurs.

### 1.2 Le rôle « gérant »

Le gérant est un utilisateur authentifié dont le compte est typé `gerant`. Il dispose d'un espace dédié accessible depuis **`/gerant`** (route protégée : tout utilisateur non gérant y est redirigé). Il est distinct :

- du **client** (voyageur, espace `/compte`) ;
- du **chauffeur** (espace taxi) ;
- de l'**administrateur** plateforme (espace `/admin`, hors périmètre de ce document).

### 1.3 Objectifs du cahier des charges

Décrire de façon exhaustive et compréhensible **ce que l'espace gérant doit permettre de faire**, module par module, avec les règles de gestion associées. Ce document sert de référence pour :

1. valider que le produit correspond au besoin métier ;
2. servir de base à l'évolution (nouveaux modules, modifications) ;
3. accueillir la recette (tests d'acceptation).

---

## 2. Acteurs et périmètre

| Acteur | Rôle dans le périmètre gérant |
|---|---|
| **Gérant** | Utilisateur principal de l'espace `/gerant`. Publie et gère ses chambres, traite les réservations, encaisse, discute avec les voyageurs. |
| **Client (voyageur)** | Crée des réservations sur les chambres du gérant, lui envoie des messages, paie, laisse des avis. |
| **Administrateur plateforme** | Vérifie les documents d'identité du gérant (KYC), valide/refuse ses réservations litigieuses, configure les moyens de paiement. Le gérant est **destinataire** de leurs décisions (notification, statut). |
| **Systèmes de paiement** | **CinetPay** et **pawaPay** : encaissement des réservations et des abonnements Premium, reversements aux gérants. Le fournisseur est routé **par marché** (CinetPay prioritaire sur CI, BJ, SN, CM, BF ; pawaPay sur CG, GA ; marché non couvert : NE). |

**Hors périmètre** : module taxi côté gérant (voir §10), administration plateforme, back-office de modération.

---

## 3. Accès au compte gérant

### 3.1 Inscription

- **GF-01** — Un nouveau visiteur peut créer un compte en choisissant le rôle « gérant » (`/inscription/gerant`).
- **GF-02** — L'inscription s'appuie sur l'authentification **Clerk** (email/mot de passe) avec possibilité de connexion **OAuth** (bouton Google via `/sso-callback`).
- **GF-03** — Le compte gérant est immédiatement en statut « non vérifié » ; la vérification d'identité est faite via le module de vérification (§8).

### 3.2 Connexion

- **GF-04** — Page de connexion dédiée au gérant (`/login/gerant`), distincte de la connexion client, avec le même mécanisme Clerk/OAuth.
- **GF-05** — Toute la zone `/gerant/*` est protégée : sans session gérant valide, l'utilisateur est renvoyé vers la connexion.

---

## 4. Tableau de bord

**Route : `/gerant`** — page d'accueil de l'espace gérant.

- **GF-06** — Indicateurs clés : nombre total de chambres, chambres disponibles / occupées (avec parts en %), 4 dernières réservations (triées par date décroissante), solde de reversement disponible.
- **GF-07** — Répartition des chambres par catégorie (nombre et disponibilité par catégorie du marché). Résilience : chaque source de données (chambres, réservations, solde) se charge indépendamment ; l'échec d'une source n'empêche pas l'affichage des autres, et le solde indisponible n'affiche jamais « 0 » à tort (un état d'erreur dédié est prévu).
- **GF-08** — Accès rapide (menu latéral / navigation) vers tous les autres modules : chambres, réservations, reversements, partenaires, premium, vérification, messagerie, profil.

---

## 5. Gestion des chambres

**Routes : `/gerant/chambres`, `/gerant/chambres/ajouter`, `/gerant/chambres/:id/modifier`**

### 5.1 Liste des chambres

- **GF-09** — Le gérant voit la liste de **ses** chambres uniquement, avec un résumé (chiffres clés : chambres publiées, etc.).
- **GF-10** — Recherche par titre dans la liste.
- **GF-11** — Chaque chambre est présentée sous forme de carte (photo, titre, ville, statut).

### 5.2 Création / modification d'une chambre

Le formulaire d'ajout et de modification est un **formulaire en 3 étapes** :

1. **Identification** — titre de l'annonce, ville, quartier, lien Google Maps de localisation, description courte, nom et téléphone du contact sur place.
2. **Détails** — prix (avec affichage formaté), conditions (caution, durée minimale, charges comprises…), durée/unité, catégorie.
3. **Photos** — ajout de photos (stockées côté serveur), avec aperçu.

- **GF-12** — Création d'une chambre (`POST /api/gerant/rooms`).
- **GF-13** — Modification d'une chambre existante (`PUT /api/gerant/rooms/:id`).
- **GF-14** — Suppression d'une chambre (`DELETE /api/gerant/rooms/:id`).
- **GF-15** — Activation / désactivation (publication) d'une chambre par bascule (`PATCH /api/gerant/rooms/:id/toggle`) : une chambre désactivée n'est pas visible par les clients.
- **GF-16** — Le gérant ne voit et ne gère que ses chambres (`GET /api/gerant/rooms/mine`).

---

## 6. Réservations

**Routes : `/gerant/reservations`, `/gerant/reservations/demandes`, `/gerant/reservations/calendrier`**

### 6.1 Cycle de vie d'une réservation

Deux axes sont **distincts** :

1. **La décision du gérant** : `en attente` → `confirmée` ou `annulée`.
2. **La vie financière** (gérée par la plateforme) : `paiement à effectuer`, `paiement en cours`, `acompte versé`, `payée`, `remboursement en cours`, `partiellement remboursée`, `remboursée`, `paiement échoué`.

- **GF-17** — Le client crée une réservation (dates de début/fin, durée). Elle arrive chez le gérant au statut **`en attente`**.
- **GF-18** — Le gérant **accepte** ou **refuse** une demande en attente (`PATCH /api/gerant/reservations/:id`), avec horodatage de la réponse.
- **GF-19** — Le gérant peut **annuler** une réservation : l'écran actuel passe par `PATCH /api/gerant/reservations/:id` (statut `annulee`) ; l'API expose aussi des endpoints dédiés `POST /api/gerant/reservations/:id/gerant-cancel` et **no-show** `POST /api/gerant/reservations/:id/no-show` (marquage « client absent »). L'annulation reste soumise à la politique de remboursement gérée par la plateforme.
- **GF-20** — Le client ne peut payer qu'une réservation **confirmée** par le gérant ; le paiement est encaissé via la plateforme (CinetPay ou pawaPay selon le marché) puis la vie financière est mise à jour par webhooks.

### 6.2 Écrans

- **GF-21** — **Liste des réservations** avec filtres et recherche par chambre ; chaque ligne affiche : client, chambre, dates, durée, montant, statut décision + statut paiement.
- **GF-22** — **Page dédiée « Demandes »** (`/gerant/reservations/demandes`) : les demandes en attente de réponse, avec compteur global (badge) pour inciter à traiter rapidement (`GET /api/gerant/reservations/pending`).
- **GF-23** — **Calendrier de disponibilité** (`/gerant/reservations/calendrier`) : visualisation des réservations par chambre sur un calendrier ; vérification de disponibilité avant réservation côté client (`GET /api/public/reservations/check`, route publique).

### 6.3 Règles de confidentialité

- **GF-24** — Le **numéro de téléphone du client n'est jamais renvoyé** à l'API gérant (masquage volontaire) ; le gérant communique via la messagerie de la plateforme (§7).

---

## 7. Messagerie

**Route : `/gerant/messages/boite-reception` (et `/:conversationId`)**

- **GF-25** — Boîte de réception dédiée listant les conversations avec les voyageurs (`GET /api/gerant/messages/conversations`, paginée ; recherche par nom de voyageur).
- **GF-26** — Envoi / réception de messages dans une conversation (`GET /api/gerant/messages/conversations/:id/messages`, `POST /api/gerant/messages/conversations/:id/messages`).
- **GF-27** — Compteur de messages non lus (badge dans la navigation) (`GET /api/gerant/messages/unread`).
- **GF-28** — Marquage « lu » d'une conversation (`POST /api/gerant/messages/conversations/:id/read`).
- **GF-29** — Les échanges sont horodatés ; le gérant peut discuter **avant** comme **après** confirmation de la réservation.

---

## 8. Vérification d'identité (KYC)

**Routes : `/gerant/verification`, `/gerant/verification/suivi`**

But : établir la confiance des voyageurs vis-à-vis du gérant (badge « vérifié »).

### 8.1 Statuts

Statut global : `none` (non commencé) → `pending` / `under_review` (en cours d'examen) → `approved` (approuvé) ou `rejected` (refusé). Chaque document est examiné individuellement avec le même triplet `pending / approved / rejected`.

### 8.2 Fonctionnalités

- **GF-30** — Le gérant renseigne ses informations personnelles (identité, adresse) dans un formulaire dédié (`GET/PATCH /api/gerant/profile`).
- **GF-31** — Upload de documents d'identité (`POST /api/gerant/profile/documents`), consultation (`GET /api/gerant/profile/documents`), suppression (`DELETE /api/gerant/profile/documents/:docId`).
- **GF-32** — Soumission du dossier de vérification (`POST /api/gerant/profile/submit-verification`, protégé par limitation de débit).
- **GF-33** — Suivi du dossier (`GET /api/gerant/profile/verification-status`) : frise d'avancement (dossier → examen → activation), statut par document (Validé / Refusé / En cours), date de dernière mise à jour.
- **GF-34** — En cas de refus, le motif est affiché au gérant et permet de corriger et re-soumettre.
- **GF-35** — L'adresse du bien peut être mise à jour (`PATCH /api/gerant/profile/property-address`, avec lien Google Maps et coordonnées GPS optionnelles).

---

## 9. Paiements, reversements et premium

### 9.1 Reversements (encaissement du gérant)

**Route : `/gerant/reversements`**

- **GF-36** — Consultation du **solde disponible** du gérant (`GET /api/gerant/payouts/balance`).
- **GF-37** — Historique des mouvements / reversements (`GET /api/gerant/payouts/mine`).
- **GF-38** — **Demande de retrait** vers un compte Mobile Money (numéro de type `+225…`) ou bancaire (`POST /api/gerant/payouts/withdrawals`) ; sans montant, la demande porte sur la totalité du solde disponible.
- **GF-39** — Paramètres de reversement du gérant (fournisseur de paiement, compte de destination) : lecture et mise à jour (`GET/PUT /api/gerant/payouts/settings`).
- **GF-40** — Les encaissements des réservations sont calculés et reversés selon la politique de la plateforme (commission), avec webhooks de confirmation des prestataires (webhooks Pawapay, webhooks CinetPay dont le webhook de virement `CinetPay Transfer` utilisé pour les reversements).

### 9.2 Premium (visibilité)

**Routes : `/gerant/premium`, `/gerant/premium/success`**

- **GF-41** — Présentation des offres Premium : trois formules périodiques (`monthly`, `quarterly`, `yearly`) avec prix barrés / économie affichée et une offre « populaire » ; promesse : « +3× de visibilité, +60 % de réservations, badge de confiance ».
- **GF-42** — Souscription : ouverture d'un checkout de paiement (`POST /api/gerant/premium/initiate` avec le marché et la formule ; **le montant n'est jamais envoyé**, le serveur résout prix et durée), puis confirmation du retour (`POST /api/gerant/premium/confirm`), avec retour sur la page de succès.
- **GF-43** — État de l'abonnement : le client calcule l'activité Premium à partir des drapeaux du profil (`is_premium` + `premium_expires_at`, règle unique `lib/premium.ts` miroir du backend — un abonnement expiré ne doit jamais s'afficher comme actif) ; l'API expose aussi `GET /api/gerant/premium/status`.
- **GF-44** — Le badge Premium est visible par les clients (mentions `gerantIsPremium` sur les réservations/fiches).

### 9.3 Notifications

- **GF-45** — Le gérant reçoit des notifications (nouvelles réservations, décisions de vérification, etc.) avec marquage lecture (`GET /api/gerant/notifications`, `PATCH /api/gerant/notifications/:id/read`).

---

## 10. Partenaires

**Route : `/gerant/partenaires`**

- **GF-46** — Le gérant gère un carnet de **contacts partenaires** (nom, prénom, téléphone, email) : ajout (`POST /api/gerant/partners`), liste (`GET /api/gerant/partners`), détail (`GET /api/gerant/partners/:id`), modification (`PATCH /api/gerant/partners/:id`), suppression (`DELETE /api/gerant/partners/:id`).
- **GF-47** — Objectif métier : centraliser ses collaborateurs (conciergerie, maintenance…) pour l'organisation sur place. Un partenaire n'est **pas** un compte utilisateur : c'est un simple contact enregistré par le gérant ; son téléphone est une donnée privée, jamais exposée hors de l'espace gérant.

---

## 11. Profil du gérant

**Route : `/gerant/profil`**

- **GF-48** — Consultation et mise à jour des informations du compte gérant (`GET/PATCH /api/gerant/profile`) : nom, prénom, téléphone, adresse, date de naissance, nationalité.

---

## 12. Avis

- **GF-49** — Les clients déposent des avis sur les chambres après leur séjour (`POST /api/client/reviews`) ; les avis sont publiés sur les pages publiques (fiches chambres, avis en vitrine `GET /api/public/reviews/featured`).
- Le gérant **ne consulte ni ne modère pas les avis depuis son espace** (aucun écran « avis » côté gérant) : ils alimentent sa réputation publique et servent d'argument de vente, mis en valeur par l'offre Premium. La modération relève de l'administrateur plateforme.

---

## 13. Exigences non fonctionnelles

| Exigence | Description |
|---|---|
| **Sécurité** | Authentification Clerk ; surface API gérant `/api/gerant/*` protégée par le guard d'acteur `requireActor('gerant')` ; limitation de débit sur les actions sensibles (réservations, paiements, soumission KYC, écriture messages) ; idempotence côté client (clés anti-doublon sur les réservations) ; montants de paiement jamais envoyés par le client (résolus côté serveur). |
| **Confidentialité** | Numéro de client masqué au gérant (GF-24) ; documents d'identité stockés côté serveur et non exposés publiquement. |
| **Responsive / PWA** | Interface utilisable sur mobile et desktop ; l'application est une PWA (installation, mode hors-ligne partiel). |
| **Thèmes** | Mode clair et sombre ; interface en français. |
| **Accessibilité** | Navigation clavier, libellés ARIA sur les composants interactifs. |
| **Performance** | Chargement paresseux des pages (`Suspense`), appel groupé des données du tableau de bord. |

---

## 14. Limites connues et hors périmètre

1. **Pas de module taxi côté gérant** : la gestion des véhicules et des missions taxi relève des chauffeurs, des clients et de l'admin. Si un besoin « gérant de flotte » apparaît, ce sera un module à créer.
2. **Pas de statistiques avancées** (revenus mensuels, taux d'occupation, graphiques) : le tableau de bord se limite aux indicateurs courants (GF-06). Évolution candidate.
3. **Pas de modération d'avis par le gérant** (choix produit : intégrité des avis).
4. **Politique de remboursement** gérée par la plateforme et l'admin, pas par le gérant seul.

---

## Annexe A — Carte des routes front

| Route | Module |
|---|---|
| `/login/gerant/*` | Connexion gérant |
| `/inscription/gerant/*` | Inscription gérant |
| `/gerant` | Tableau de bord |
| `/gerant/chambres` | Liste des chambres |
| `/gerant/chambres/ajouter` | Ajouter une chambre |
| `/gerant/chambres/:id/modifier` | Modifier une chambre |
| `/gerant/reservations` | Réservations |
| `/gerant/reservations/demandes` | Demandes en attente |
| `/gerant/reservations/calendrier` | Calendrier |
| `/gerant/reversements` | Reversements |
| `/gerant/partenaires` | Partenaires |
| `/gerant/premium` (+ `/success`) | Premium |
| `/gerant/verification` (+ `/suivi`) | Vérification KYC |
| `/gerant/messages/boite-reception` | Messagerie |
| `/gerant/profil` | Profil |

## Annexe B — Principaux endpoints API utilisés par le gérant

Chaque routeur métier est exposé via la **surface gérant canonique** `/api/gerant/*` (protégée par le guard d'acteur `requireActor('gerant')`), et — par compatibilité — via des **routes legacy** `/api/*` (ex. `/api/rooms`, `/api/messages/gerant/*`, `/api/reservations/gerant-pending`). Le front consomme la surface canonique. Chemins ci-dessous, préfixe `/api/gerant` omis pour la lisibilité :

| Groupe | Endpoints |
|---|---|
| Profil | `GET/PATCH /profile`, `PATCH /profile/property-address` |
| KYC | `GET/POST /profile/documents`, `DELETE /profile/documents/:docId`, `POST /profile/submit-verification`, `GET /profile/verification-status` |
| Chambres | `GET /rooms/mine`, `POST /rooms`, `PUT/DELETE /rooms/:id`, `PATCH /rooms/:id/toggle` |
| Réservations | `GET /reservations`, `GET /reservations/pending` (compteur), `PATCH /reservations/:id` (accepter/refuser/annuler), `POST /reservations/:id/gerant-cancel`, `POST /reservations/:id/no-show` |
| Vérification de disponibilité | `GET /api/public/reservations/check` (route publique) |
| Paiements / reversements | `GET/PUT /payouts/settings`, `GET /payouts/balance`, `GET /payouts/mine`, `POST /payouts/withdrawals` |
| Premium | `POST /premium/initiate`, `POST /premium/confirm`, `GET /premium/status` |
| Messagerie | `GET /messages/conversations` (+ `/:id`, `/:id/messages`), `GET /messages/unread`, `POST /messages/conversations/:id/messages`, `POST /messages/conversations/:id/read` |
| Notifications | `GET /notifications`, `PATCH /notifications/:id/read` |
| Partenaires | `GET/POST /partners`, `GET/PATCH/DELETE /partners/:id` |
| Uploads (photos, documents) | `POST /uploads` (monté aussi en `/api/upload`) |
| Avis (publics) | `GET /api/public/reviews`, `GET /api/public/reviews/featured` |

> **Note technique** : les routeurs `rooms`, `reservations`, `notifications` et `messages` sont historiquement « mixtes » (utilisés par plusieurs acteurs) ; leur isolation complète derrière la surface gérant est engagée (phase 4 de l'architecture, cf. commentaire dans `backend/src/http/surfaces/gerant.ts`). Le guard `requireActor('gerant')` sur la surface garantit dès aujourd'hui que seuls les gérants y accèdent.

---

*Document généré le 25/12/2026 à partir de l'analyse du code (`frontend/src/pages/gerant/`, `frontend/src/App.tsx`, `backend/src/routes/`). Toute évolution du produit doit mettre à jour ce cahier des charges.*