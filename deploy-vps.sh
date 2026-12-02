#!/bin/bash

# Script de déploiement pour le VPS spécifiquement pour le projet ilehya
# Ce script doit être exécuté sur votre VPS

echo "🚀 Début du déploiement du projet ilehya sur le VPS..."

# Configuration spécifique au projet ilehya
PROJECT_DIR="/var/www/ilehya"
BACKUP_DIR="/var/backups/ilehya"
DEPLOY_USER="www-data"  # ou l'utilisateur de votre serveur web
TIMESTAMP=$(date +"%Y%m%d_%H%M%S")

# Créer un backup avant le déploiement
echo "📦 Création d'un backup de l'ancienne version..."
mkdir -p "$BACKUP_DIR"
if [ -d "$PROJECT_DIR/dist" ]; then
    tar -czf "$BACKUP_DIR/backup_$TIMESTAMP.tar.gz" -C "$PROJECT_DIR" dist
    echo "✅ Backup créé dans $BACKUP_DIR/backup_$TIMESTAMP.tar.gz"
fi

# Arrêter le service (si nécessaire)
echo "⏹️  Arrêt du service..."
sudo systemctl stop ilehya  # ou votre nom de service

# Nettoyer l'ancien déploiement
echo "🧹 Nettoyage de l'ancien déploiement..."
sudo rm -rf "$PROJECT_DIR/dist"
sudo rm -rf "$PROJECT_DIR/node_modules"
sudo rm -f "$PROJECT_DIR/package-lock.json"

# Copier les nouveaux fichiers
echo "📁 Copie des nouveaux fichiers..."
sudo cp -r /home/user/ilehya-react/frontend/dist "$PROJECT_DIR/"
sudo cp /home/user/ilehya-react/frontend/package.json "$PROJECT_DIR/"
sudo cp /home/user/ilehya-react/frontend/package-lock.json "$PROJECT_DIR/"

# Mettre à jour les permissions
echo "🔐 Mise à jour des permissions..."
sudo chown -R $DEPLOY_USER:$DEPLOY_USER "$PROJECT_DIR"
sudo chmod -R 755 "$PROJECT_DIR"

# Installer les dépendances de production
echo "📦 Installation des dépendances de production..."
cd "$PROJECT_DIR"
sudo -u $DEPLOY_USER npm ci --only=production

# Redémarrer le service
echo "🔄 Redémarrage du service..."
sudo systemctl start ilehya

# Vérifier que le service fonctionne
echo "✅ Vérification du service..."
if sudo systemctl is-active --quiet ilehya; then
    echo "✅ Service démarré avec succès"
else
    echo "❌ Le service n'a pas pu démarrer"
    echo "Vérifiez les logs : sudo journalctl -u ilehya -f"
    exit 1
fi

echo "🎉 Déploiement du projet ilehya terminé avec succès !"
echo "📊 Logs du service : sudo journalctl -u ilehya -f"
echo "🌐 Pour accéder à l'application : http://votre-domaine.com"