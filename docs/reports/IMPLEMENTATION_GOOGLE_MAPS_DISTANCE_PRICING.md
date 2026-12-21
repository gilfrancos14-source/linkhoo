# Implémentation Google Maps (distance réelle) — Plan & coûts

## 1) Objectif
Remplacer le calcul de distance par **Google Maps** pour obtenir une **distance routière réelle** (km) et l’utiliser dans le calcul du prix taxi. Ni OSRM ni estimation locale ne sont utilisés : si Google est indisponible, le calcul échoue explicitement au lieu de produire un prix arbitraire.

## 2) Pourquoi ce changement
- L’exploitation d’OSRM à grande échelle (12 marchés) demandait une infra dédiée (RAM/maintenance, mises à jour cartes), non disponible sur le VPS actuel.
- Sans fournisseur routier actif, le backend ne peut plus garantir un prix juste : l’estimation (vol d’oiseau × 1,3) a été supprimée pour éviter les prix arbitraires.
- Google Maps fournit une distance routière réelle via API managée, sans infrastructure de routage à héberger.

## 3) Périmètre recommandé (phase 1)
### À remplacer en priorité (distance/prix)
- **Distance/itinéraire backend** pour le calcul du prix taxi :
  - appel API Google (Routes API) pour obtenir `distanceMeters` / `durationSeconds`.
- Aucun fallback de distance : en cas d’échec API, l’opération échoue (`DISTANCE_PROVIDER_UNAVAILABLE`, HTTP 503) au lieu de créer une course à prix arbitraire.

### Phase 2 (en cours)
- **Géocodage adresse (backend) : fait** — Google Geocoding API est prioritaire,
  avec la même clé configurée dans l’admin ; Photon/Nominatim restent un repli
  de disponibilité. Nécessite l’activation de l’API **Geocoding** sur la clé.
- **Carte mobile/web : à faire** — OSM/Leaflet → Google Maps SDK (clé Android
  distincte, rebuild APK).

> Recommandation : commencer par **phase 1 (distance/prix)** seulement.

## 4) API Google recommandée
### Option A (recommandée) — Routes API `computeRoutes` (Compute Routes Essentials)
- Bon choix moderne pour calcul d’itinéraire routier point A → B.
- Retourne distance et durée.
- Facturation par **requête** (si fonctionnalités Essentials uniquement).

### Option B — Distance Matrix / Directions (Legacy)
- Fonctionne aussi pour distance routière.
- Distance Matrix (legacy) facturé en **éléments** (`origines × destinations`) — attention au calcul de coût.
- À utiliser seulement si contrainte technique.

## 5) Architecture d’implémentation (phase 1)

### Backend
1. Ajouter une config env :
   - `GOOGLE_MAPS_API_KEY=...`
   - `GOOGLE_MAPS_TIMEOUT_MS=8000`
   - `DISTANCE_CACHE_TTL_SECONDS=86400` (cache Redis, défaut 24 h)
2. Créer un service `distanceProvider` (config DB + clé chiffrée) :
   - `getRouteDistance({ origin, destination, market })`
   - provider unique : `google` (OSRM et estimation locale retirés)
3. Dans le calcul de mission taxi :
   - vérifier le **cache Redis** (clé = coordonnées arrondies, sens conservé) avant tout appel ;
   - sinon utiliser Google et mettre le résultat en cache ;
   - si Google est désactivé/en erreur sur un trajet non mémorisé : lever `DISTANCE_PROVIDER_UNAVAILABLE` (HTTP 503), sans créer de course.
4. Suivi de course : remplacer OSRM par Google Routes dans `missionTrackingService`
   (itinéraire + ETA). Si Google est indisponible, conserver l’itinéraire connu
   ou une estimation ETA locale (jamais utilisée pour le prix).
5. Logger les métriques :
   - provider utilisé
   - latence
   - erreurs API (quota, 4xx/5xx)
6. Sécuriser la clé :
   - clé utilisée **uniquement côté backend**
   - restrictions API + quotas + alertes budget Google Cloud

### Mobile / Frontend
- Aucun changement obligatoire si seule la distance backend change.
- Si on remplace aussi la carte/géocodage : intégration SDK Google + clés séparées (frontend/mobile) avec restrictions.

## 6) Étapes de mise en œuvre (proposées)

### Étape A — Préparation Google Cloud
- Créer projet Google Cloud / sélectionner projet existant.
- Activer facturation.
- Activer API nécessaire (Routes API).
- Créer clé API.
- Restreindre la clé (API autorisées, restrictions réseau/application selon usage).
- Configurer quotas et alertes budget.

### Étape B — Backend (dev)
- Implémenter provider Google (service + tests).
- Brancher dans le calcul prix taxi.
- Ajouter fallback + logs.
- Ajouter variables d’env (`.env.example`, doc).

### Étape C — Tests
- Tests unitaires provider (réponse Google, timeout, erreur quota).
- Tests intégration calcul mission (distance réelle utilisée).
- Tests de refus (Google KO → `DISTANCE_PROVIDER_UNAVAILABLE` / HTTP 503, aucune course créée).
- Vérification sur trajets réels (10–20 cas par marché actif).

### Étape D — Déploiement
- Ajouter clé en `backend/.env.prod` (VPS).
- Déployer backend.
- Surveiller logs/coûts pendant 48h.

## 7) Coûts (tarifs Google consultés)
Source officielle : https://developers.google.com/maps/billing-and-pricing/pricing (consultée)

### Distance réelle (Routes API — Compute Routes Essentials)
- **0 à 10 000 requêtes/mois** : gratuit
- **10 001 à 100 000** : **$5.00 / 1 000 requêtes** ($0.005/requête)
- **100 001 à 500 000** : **$4.00 / 1 000 requêtes**
- paliers dégressifs ensuite

### Autres coûts possibles (si phase 2)
- **Geocoding** : 10 000 gratuits/mois puis **$5.00 / 1 000**
- **Places Autocomplete (New)** : 10 000 gratuits/mois puis **$2.83 / 1 000**
- **Dynamic Maps** : 10 000 chargements gratuits/mois puis **$7.00 / 1 000**

### Exemples de coût (Routes uniquement)
- **15 000 requêtes/mois** = 10 000 gratuits + 5 000 payants = **$25/mois**
- **30 000 requêtes/mois** = 10 000 gratuits + 20 000 payants = **$100/mois**
- **60 000 requêtes/mois** = 10 000 gratuits + 50 000 payants = **$250/mois**
- **110 000 requêtes/mois** = 10 000 gratuits + 90 000 ($450) + 10 000 ($40) = **$490/mois**

## 8) Estimation à valider (important)
Le coût réel dépend du nombre d’appels API par course.

Hypothèses à confirmer :
- 1 appel distance à la création/devis mission
- +1 appel à l’acceptation/recalcul (si appliqué)
- + appels geocoding/autocomplete (si phase 2)

**Réduction des appels :** le cache Redis des distances (TTL 24 h par défaut) évite de re-appeler Google pour un trajet identique déjà calculé. Les appels ci-dessus sont donc des appels **réels** après déduction du cache.

### Formule simple (10 001 à 100 000 req/mois)
`Coût Routes mensuel ≈ ((nb_requêtes_routes_mensuelles - 10 000) / 1000) × 5 USD`

Exemple :
- 10 000 courses/mois × 2 appels Routes = 20 000 requêtes
- coût ≈ (10 000 / 1000) × 5 = **$50/mois** (hors autres APIs)

## 9) Limites / contraintes à inclure (importantes)

### Facturation / quotas gratuits
- **Facturation Google Cloud activée obligatoire** pour l’usage standard (clé API / OAuth).
- Le quota gratuit est **mensuel, par SKU** (ex. Essentials : 10 000 événements/mois, Pro : 5 000, Enterprise : 1 000 selon page pricing globale).
- La tarification est calculée mensuellement ; Google agrège l’usage des projets liés au **même compte de facturation** pour déterminer le palier de prix.
- Prix en **USD** (hors taxes éventuelles) ; tarifs/paliers peuvent évoluer (vérifier la page officielle avant décision finale).
- Tarification différente pour l’Inde (page pricing séparée).

### Limites techniques (Routes API)
- **Compute Routes** : limite de débit **3 000 requêtes/min (QPM)**.
- **Compute Routes** : maximum **25 waypoints intermédiaires** par requête.
- **Compute Route Matrix** : limite **3 000 éléments/min (EPM)** (`origines × destinations`).
- **Compute Route Matrix** : max **625 éléments** par requête (ou **100** si `TRAFFIC_AWARE_OPTIMAL` ou `TRANSIT`).
- **Compute Route Matrix** : max **50 origines/destinations** si spécifiés par place ID ou adresse.

### Limites de facturation (pièges à éviter)
- **Compute Routes** : facturé **par requête**.
- **Compute Route Matrix** : facturé **par élément retourné** (origines × destinations), pas par requête.
- Demander des fonctionnalités avancées (trafic, optimisation waypoints, péages, 2 roues, etc.) peut faire basculer la requête vers un SKU **Pro/Enterprise plus cher**.
- Si on utilise Distance Matrix legacy : facturation aussi basée sur les **éléments**.

### Limites opérationnelles / sécurité
- Clé API à protéger (backend only pour distance/prix).
- Nécessité de configurer **quotas**, **plafonds/alertes budget** dans Google Cloud.
- Risque de dépendance externe (quota dépassé, erreur API, indisponibilité) → prévoir fallback.
- Respect des **conditions d’utilisation Google Maps Platform** (notamment sur l’usage/stockage des données). À valider avec les CGU avant mise en cache long terme.

## 10) Décision recommandée pour validation chef de projet
- Approuver la **phase 1** : Google pour distance/prix (backend uniquement).
- Garder **fallback** pour continuité de service.
- Définir un **budget mensuel max** + alertes (ex. 50%, 80%, 100%).
- Mesurer le volume réel pendant 2 semaines avant généralisation aux 12 marchés.
