#!/usr/bin/env bash
# Déploiement complet de l'application Ilehya sur le VPS.
#
# Usage :  sudo ./deploy/deploy-full.sh
#
# Enchaîne, dans l'ordre et sans intervention :
#   1. récupération des dernières modifications (git pull) ;
#   2. build du frontend (Vite) + copie du dist vers /var/www/ilehya ;
#   3. déploiement de l'API (migrations + conteneurs) ;
#   4. application de la config Nginx (HSTS + CSP) et reload nginx ;
#   5. smoke test du site public.
#
# Le script est idempotent : on peut le relancer sans risque.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

step() { echo; echo "=== $1 ==="; }

step "1/5 Récupération du code (git pull)"
git pull

step "2/5 Build frontend (Vite) + copie du dist vers /var/www/ilehya"
cd "$REPO_ROOT/frontend"
npm ci
npm run build
sudo cp -r dist/* /var/www/ilehya/
cd "$REPO_ROOT"

step "3/5 Déploiement de l'API (migrations + redémarrage des conteneurs)"
./deploy/deploy.sh

step "4/5 Nginx (HSTS + CSP corrigés : clerk.linkehoo.com, protect.clerk.com, challenges.cloudflare.com, worker-src, style-src)"
sudo cp deploy/nginx/ilehya.conf /etc/nginx/sites-available/ilehya
sudo ln -sf /etc/nginx/sites-available/ilehya /etc/nginx/sites-enabled/ilehya
sudo nginx -t
sudo systemctl reload nginx

step "5/5 Smoke test"
./deploy/smoke.sh https://linkehoo.com

echo
echo "🎉 Déploiement complet terminé."
