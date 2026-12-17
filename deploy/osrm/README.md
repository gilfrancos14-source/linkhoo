`1	z\	`1``	# OSRM — routage taxi par marché

OSRM fournit la **distance routière réelle** utilisée pour calculer le prix des
courses taxi. Sans OSRM, le backend retombe sur une estimation à vol d'oiseau
× 1,3 (plan B, moins précis).

Chaque marché a sa propre instance et son propre extrait OpenStreetMap, car :

- un extrait pays est beaucoup plus léger qu'un extrait Afrique (7,4 Go) ;
- chaque instance peut être démarrée/arrêtée indépendamment ;
- une panne ou une mise à jour ne touche pas les autres marchés.

Le backend sélectionne l’instance avec `OSRM_BASE_URL_<MARKET>` :

| Marché | Préfixe env | Port local | Extrait Geofabrik |
|---|---|---:|---|
| Côte d’Ivoire | `OSRM_BASE_URL_CI` | 5011 | `ivory-coast` |
| Bénin | `OSRM_BASE_URL_BJ` | 5012 | `benin` |
| Sénégal + Gambie | `OSRM_BASE_URL_SN` | 5013 | `senegal-and-gambia` |
| Togo | `OSRM_BASE_URL_TG` | 5014 | `togo` |
| Cameroun | `OSRM_BASE_URL_CM` | 5015 | `cameroon` |
| Burkina Faso | `OSRM_BASE_URL_BF` | 5016 | `burkina-faso` |
| Congo (Brazzaville) | `OSRM_BASE_URL_CG` | 5017 | `congo-brazzaville` |
| Gabon | `OSRM_BASE_URL_GA` | 5018 | `gabon` |
| Guinée | `OSRM_BASE_URL_GN` | 5019 | `guinea` |
| Mali | `OSRM_BASE_URL_ML` | 5020 | `mali` |
| Niger | `OSRM_BASE_URL_NE` | 5021 | `niger` |
| RDC | `OSRM_BASE_URL_CD` | 5022 | `congo-democratic-republic` |

## 1. Préparer un marché

Docker doit être démarré (sur Windows : lancer Docker Desktop et attendre que
le moteur soit prêt).

```bash
# Bénin : télécharge l'extrait puis lance osrm-extract/partition/customize
node deploy/osrm/prepare-market.mjs BJ

# Côte d'Ivoire
node deploy/osrm/prepare-market.mjs CI
```

Le script :
1. télécharge `*-latest.osm.pbf` depuis Geofabrik dans `deploy/osrm/data/<market>/` ;
2. exécute trois conteneurs OSRM de préparation ;
3. laisse les fichiers `.osrm*` prêts à être servis.

Options utiles :

```bash
node deploy/osrm/prepare-market.mjs BJ --force          # tout reconstruire
node deploy/osrm/prepare-market.mjs BJ --skip-download  # réutiliser le .pbf
node deploy/osrm/prepare-market.mjs --help
```

> Les données sont ignorées par Git (`deploy/osrm/data/`). Taille des extraits
> bruts : Bénin 49 Mo, Togo 63 Mo, Gabon 26 Mo, Congo 33 Mo, Niger 82 Mo,
> Côte d’Ivoire 86 Mo, Burkina 85 Mo, Sénégal+Gambie 106 Mo, Guinée 119 Mo,
> Mali 174 Mo, Cameroun 224 Mo, RDC 418 Mo. Les fichiers OSRM générés sont plus
> volumineux.

## 2. Démarrer les instances

Un profil Docker Compose par marché :

```bash
# Un seul marché
docker compose -f deploy/osrm/docker-compose.yml --profile bj up -d

# Plusieurs marchés actifs
docker compose -f deploy/osrm/docker-compose.yml --profile bj --profile ci up -d

# Vérifier
docker compose -f deploy/osrm/docker-compose.yml ps
```

Test rapide (Cotonou → Porto-Novo) :

```bash
curl "http://127.0.0.1:5012/route/v1/driving/2.425,6.368;2.609,6.497?overview=false"
```

La réponse doit contenir `"code":"Ok"` et un `routes[0].distance` en mètres.

Pour arrêter un marché sans supprimer ses données :

```bash
docker compose -f deploy/osrm/docker-compose.yml --profile bj stop
```

## 3. Configurer le backend

Dans `backend/.env` (ou `.env.prod`), renseigner une URL par marché **actif** :

```env
OSRM_BASE_URL_CI=http://127.0.0.1:5011
OSRM_BASE_URL_BJ=http://127.0.0.1:5012
OSRM_BASE_URL_SN=http://127.0.0.1:5013
```

Si une seule instance sert de défaut, `OSRM_BASE_URL` suffit. Une URL
spécifique au marché est toujours prioritaire.

Redémarrer le backend, puis vérifier qu’une recherche de taxi renvoie bien :

```json
{ "pricing": { "pricingSource": "osrm" } }
```

`pricingSource: "fallback"` signifie que l’instance OSRM de ce marché n’a pas
été jointe : vérifier le port, le nom du marché et les logs du conteneur.

## 4. Production — ressources

Chaque instance charge son extrait en RAM. Ne pas démarrer les 12 pays sur le
VPS actuel (4 vCPU / 8 Go) qui fait déjà tourner PostgreSQL, Redis et les
instances API.

Recommandations :

1. **Commencer par les marchés où il y a réellement des taxis** (CI, BJ, SN…),
   puis ajouter les autres au fur et à mesure.
2. **Surveiller la RAM** après chaque ajout :
   ```bash
   docker stats --no-stream
   ```
3. Si plusieurs marchés doivent être actifs en permanence, héberger OSRM sur
   un **serveur dédié** et pointer les URLs vers son IP privée.
4. Sur le même serveur, le backend tourne dans Docker : `127.0.0.1` désigne le
   conteneur API, pas l’hôte. Deux solutions :
   - ajouter les services OSRM au réseau Docker de l’API et utiliser
     `http://osrm-bj:5000` ;
   - ou exposer OSRM sur l’interface privée et utiliser l’IP du serveur.

## 5. Mettre à jour les données

Les extraits Geofabrik sont rafraîchis quotidiennement. Pour actualiser un pays :

```bash
node deploy/osrm/prepare-market.mjs BJ --force
docker compose -f deploy/osrm/docker-compose.yml --profile bj restart
```

Prévoir un cron mensuel ou trimestriel selon les changements routiers.
