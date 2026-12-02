#!/bin/bash

# Script de préparation du déploiement depuis votre machine locale
# Spécifiquement pour le projet ilehya

echo "🚀 Préparation du déploiement du projet ilehya depuis la machine locale..."

# Configuration spécifique au projet ilehya
REMOTE_USER="votre_utilisateur"  # votre nom d'utilisateur sur le VPS
REMOTE_HOST="votre_ip_vps"       # l'IP de votre VPS
PROJECT_DIR="/var/www/ilehya"

# Vérifier si on est dans le bon répertoire
if [ ! -f "frontend/package.json" ]; then
    echo "❌ Exécutez ce script depuis la racine du projet ilehya"
    echo "Le fichier frontend/package.json n'a pas été trouvé"
    exit 1
fi

echo "🔍 Vérification de la structure du projet..."
if [ ! -d "frontend/src" ] || [ ! -d "frontend/public" ]; then
    echo "❌ La structure du projet semble incomplète"
    exit 1
fi

echo "🔍 Vérification des dépendances..."
cd frontend

# Vérifier si .env.production existe
if [ ! -f ".env.production" ]; then
    echo "⚠️  Le fichier .env.production n'existe pas"
    echo "Création depuis le template..."
    if [ -f ".env.example" ]; then
        cp .env.example .env.production
        echo "✅ Fichier .env.production créé depuis .env.example"
        echo "⚠️  N'oubliez pas de configurer votre clé Clerk dans .env.production"
    else
        echo "❌ Fichier .env.example non trouvé, création manuelle..."
        echo "VITE_CLERK_PUBLISHABLE_KEY=pk_test_votre_clé_réelle" > .env.production
        echo "VITE_SW=true" >> .env.production
    fi
fi

# Installation des dépendances
echo "📦 Installation des dépendances..."
npm ci

echo "🔧 Configuration de l'environnement de production..."
# S'assurer que le fichier .env.production existe et est correctement configuré
if ! grep -q "VITE_CLERK_PUBLISHABLE_KEY" .env.production; then
    echo "VITE_CLERK_PUBLISHABLE_KEY=pk_test_votre_clé_réelle" >> .env.production
fi
if ! grep -q "VITE_SW" .env.production; then
    echo "VITE_SW=true" >> .env.production
fi

echo "🏗️  Construction de l'application..."
npm run build

if [ ! -d "dist" ]; then
    echo "❌ La construction a échoué, le dossier dist n'existe pas"
    echo "Vérifiez les erreurs de build ci-dessus"
    exit 1
fi

echo "📦 Préparation de l'archive..."
cd ..
# Créer une archive avec tout ce qui est nécessaire pour le déploiement
tar -czf ilehya-deploy-package.tar.gz \
    frontend/dist \
    frontend/package.json \
    frontend/package-lock.json \
    frontend/.env.production

echo "🚀 Envoi des fichiers vers le VPS..."
scp ilehya-deploy-package.tar.gz ${REMOTE_USER}@${REMOTE_HOST}:/tmp/

echo "🔧 Extraction et exécution du script de déploiement sur le VPS..."
ssh ${REMOTE_USER}@${REMOTE_HOST} "mkdir -p /tmp/deploy-files && tar -xzf /tmp/ilehya-deploy-package.tar.gz -C /tmp/deploy-files && cp /tmp/deploy-files/deploy-vps.sh /tmp/ && bash /tmp/deploy-vps.sh"

echo "🧹 Nettoyage local..."
rm ilehya-deploy-package.tar.gz

echo "🎉 Déploiement du projet ilehya préparé avec succès !"
echo "📊 Pour vérifier l'état : ssh ${REMOTE_USER}@${REMOTE_HOST} 'sudo systemctl status ilehya'"
echo "🌐 L'application devrait être disponible sur http://votre-domaine.com"