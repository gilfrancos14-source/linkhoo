# Implémentation Google Maps (distance réelle) — Plan & coûts

## 1) Objectif
Remplacer le calcul de distance actuel basé sur OSRM (ou fallback à vol d’oiseau) par **Google Maps** pour obtenir une **distance routière réelle** (km) et l’utiliser dans le calcul du prix taxi.

## 2) Pourquoi ce changement
- OSRM donne une distance routière réelle, mais l’exploitation à grande échelle (12 marchés) demande une infra dédiée (RAM/maintenance, mises à jour cartes).
- Aujourd’hui : seul BJ est prêt côté OSRM ; les autres marchés ne sont pas déployés. En absence d’OSRM, le backend peut retomber sur une estimation (vol d’oiseau × 1,3), ce qui réduit la précision.
- Google Maps permet d’obtenir une distance routière réelle via API managée (sans gérer les serveurs OSRM).

## 3) Périmètre recommandé (phase 1)
### À remplacer en priorité (distance/prix)
- **Distance/itinéraire backend** pour le calcul du prix taxi :
  - appel API Google (Routes API ou Distance Matrix / Directions) pour obtenir `distanceMeters` / `durationSeconds`.
- Conserver temporairement un **fallback** (OSRM ou estimation) en cas d’échec API.

### Optionnel (phase 2)
- Géocodage/recherche adresse : Nominatim → Google Geocoding / Places.
- Carte mobile/web : OSM/Leaflet → Google Maps SDK.

> Recommandation : commencer par **phase 1 (distance/prix)** seulement.

## 4) API Google recommandée
### Option A (recommandée) — Routes API (Compute Routes Essentials)
- Bon choix moderne pour calcul d’itinéraire routier.
- Retourne distance et durée.
- SKU : `Routes: Compute Routes Essentials`.

### Option B — Distance Matrix (Legacy) / Directions (Legacy)
- Fonctionne aussi pour distance routière.
- SKU : `Distance Matrix` / `Directions`.
- À utiliser seulement si contrainte technique, sinon préférer Routes API.

## 5) Architecture d’implémentation (phase 1)

### Backend
1. Ajouter une config env :
   - `GOOGLE_MAPS_API_KEY=...`
   - `DISTANCE_PROVIDER=google` (ou `osrm`)
   - `GOOGLE_MAPS_TIMEOUT_MS=8000`
2. Créer un service `distanceProvider` :
   - `getRouteDistance({ origin, destination, market })`
   - providers: `google`, `osrm`, `fallback_haversine`
3. Dans le calcul de mission taxi :
   - utiliser Google en priorité (si configuré)
   - fallback OSRM si Google échoue
   - fallback estimation si aucun provider dispo
4. Logger les métriques :
   - provider utilisé
   - latence
   - erreurs API (quota, 4xx/5xx)
5. Sécuriser la clé :
   - clé utilisée **uniquement côté backend**
   - restrictions API + quotas + alertes budget Google Cloud

### Mobile / Frontend
- Aucun changement obligatoire si seule la distance backend change.
- Si on remplace aussi la carte/géocodage : intégration SDK Google + clés séparées (frontend/mobile) avec restrictions.

## 6) Étapes de mise en œuvre (proposées)

### Étape A — Préparation Google Cloud
- Créer projet Google Cloud / sélectionner projet existant.
- Activer facturation.
- Activer API nécessaire (Routes API / Distance Matrix).
- Créer clé API.
- Restreindre la clé (API autorisées + limites/quota).
- Configurer alertes budget.

### Étape B — Backend (dev)
- Implémenter provider Google (service + tests).
- Brancher dans le calcul prix taxi.
- Ajouter fallback + logs.
- Ajouter variables d’env (`.env.example`, doc).

### Étape C — Tests
- Tests unitaires provider (réponse Google, timeout, erreur quota).
- Tests intégration calcul mission (distance réelle utilisée).
- Tests fallback (Google KO → OSRM/estimation).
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

### Exemples de coût (Routes uniquement)
- **15 000 requêtes/mois** = 10 000 gratuits + 5 000 payants = **$25/mois**
- **30 000 requêtes/mois** = 10 000 gratuits + 20 000 payants = **$100/mois**
- **60 000 requêtes/mois** = 10 000 gratuits + 50 000 payants = **$250/mois**
- **110 000 requêtes/mois** = 10 000 gratuits + 90 000 ($450) + 10 000 ($40) = **$490/mois**

### Autres coûts possibles (si phase 2)
- **Geocoding** : 10 000 gratuits/mois puis **$5.00 / 1 000**
- **Places Autocomplete (New)** : 10 000 gratuits/mois puis **$2.83 / 1 000**
- **Dynamic Maps** : 10 000 chargements gratuits/mois puis **$7.00 / 1 000**

## 8) Estimation à valider (important)
Le coût réel dépend du nombre d’appels API par course.

Hypothèses à confirmer :
- 1 appel distance à la création/devis mission
- +1 appel à l’acceptation/recalcul (si appliqué)
- + appels geocoding/autocomplete (si phase 2)

### Formule simple
`Coût Routes mensuel ≈ ((nb_requêtes_routes_mensuelles - 10 000) / 1000) × 5 USD`  
(si volume entre 10 001 et 100 000)

Exemple :
- 10 000 courses/mois × 2 appels Routes = 20 000 requêtes
- coût ≈ (10 000 / 1000) × 5 = **$50/mois** (hors autres APIs)

## 9) Risques / points d’attention
- **Coût variable** selon volume (nécessite quota/alertes budget).
- **Dépendance externe** (Google indisponible/quota dépassé) → prévoir fallback.
- **Sécurité clé API** : ne jamais exposer la clé backend côté mobile/web.
- **Précision** : distance routière réelle OK, mais trafic temps réel dépend du type d’API/options.

## 10) Décision recommandée pour validation chef de projet
- Approuver la **phase 1** : Google pour distance/prix (backend uniquement).
- Garder **fallback** pour continuité de service.
- Définir un **budget mensuel max** + alertes (ex. seuil 50%, 80%, 100%).
- Mesurer le volume réel pendant 2 semaines avant généralisation aux 12 marchés.



Ordre recommandé
1. Lot 1 (conventions/helpers)
2. Lot 4 (idempotence/transactions) sur taxi + réservation
3. Lot 2 puis Lot 3 (extraction services)
4. Lot 5 (observabilité)
5. Lot 6 (compléter les tests au fil de chaque lot)
Règles de travail
- Un lot = un périmètre petit, commit séparé.
- Valider chaque lot avec tsc + tests ciblés concernés.
- Aucun changement de comportement métier sans test associé.
- Pas de refactor “cosmétique” en même temps qu’un changement de règle métier.
