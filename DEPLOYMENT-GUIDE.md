# Guide de Déploiement sur VPS

Ce guide vous explique comment déployer votre projet sur un VPS étape par étape.

## 📋 Prérequis

1. **Accès SSH** à votre VPS
2. **Nginx** ou **Apache** installé sur le VPS
3. **Node.js** et **npm** installés sur le VPS
4. **PM2** (recommandé pour la gestion des processus Node.js)

---

## 🚀 Méthode 1 : Déploiement Manuel (Recommandé pour les tests)

### Étape 1 : Préparer votre machine locale

1. **Configurez votre environnement de production** :
   ```bash
   cd frontend
   cp .env.example .env.production
   # Éditez .env.production avec votre vraie clé Clerk
   nano .env.production
   ```

2. **Installez les dépendances** :
   ```bash
   npm ci --only=production
   ```

3. **Construisez l'application** :
   ```bash
   npm run build
   ```

### Étape 2 : Copier les fichiers vers le VPS

1. **Connectez-vous à votre VPS** :
   ```bash
   ssh votre_utilisateur@votre_ip_vps
   ```

2. **Naviguez vers le répertoire du projet** :
   ```bash
   cd /var/www/ilehya
   ```

3. **Arrêtez le service existant** (si applicable) :
   ```bash
   sudo systemctl stop ilehya
   ```

4. **Supprimez l'ancienne version** :
   ```bash
   sudo rm -rf dist
   ```

5. **Copiez les nouveaux fichiers** (depuis votre machine locale) :
   ```bash
   # Sur votre machine locale
   scp -r frontend/dist/ votre_utilisateur@votre_ip_vps:/var/www/ilehya/
   
   # Ou si vous avez une archive
   scp frontend/dist.tar.gz votre_utilisateur@votre_ip_vps:/tmp/
   ssh votre_utilisateur@votre_ip_vps "cd /var/www/ilehya && tar -xzf /tmp/dist.tar.gz"
   ```

6. **Mettez à jour les permissions** :
   ```bash
   sudo chown -R www-data:www-data /var/www/ilehya
   sudo chmod -R 755 /var/www/ilehya
   ```

### Étape 3 : Configurer Nginx (si nécessaire)

1. **Éditez le fichier de configuration Nginx** :
   ```bash
   sudo nano /etc/nginx/sites-available/ilehya
   ```

2. **Ajoutez cette configuration** :
   ```nginx
   server {
       listen 80;
       server_name votre_domaine.com;
       
       root /var/www/ilehya/dist;
       index index.html;
       
       location / {
           try_files $uri $uri/ /index.html;
       }
       
       # Activer le cache pour les assets
       location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg)$ {
           expires 1y;
           add_header Cache-Control "public, immutable";
       }
       
       # Gzip compression
       gzip on;
       gzip_types text/plain text/css application/json application/javascript text/xml application/xml application/xml+rss text/javascript;
   }
   ```

3. **Activez le site** :
   ```bash
   sudo ln -s /etc/nginx/sites-available/ilehya /etc/nginx/sites-enabled/
   sudo nginx -t
   sudo systemctl reload nginx
   ```

### Étape 4 : Redémarrer le service

1. **Redémarrez votre service** :
   ```bash
   sudo systemctl start ilehya
   ```

2. **Vérifiez l'état** :
   ```bash
   sudo systemctl status ilehya
   ```

---

## 🚀 Méthode 2 : Déploiement Automatisé avec les Scripts

### Étape 1 : Configurer les scripts

1. **Éditez le script local** :
   ```bash
   nano deploy-local.sh
   ```
   - Remplacez `votre_utilisateur` par votre nom d'utilisateur VPS
   - Remplacez `votre_ip_vps` par l'IP de votre VPS

2. **Éditez le script VPS** :
   ```bash
   nano deploy-vps.sh
   ```
   - Ajustez le chemin `PROJECT_DIR` si nécessaire
   - Ajustez l'utilisateur `DEPLOY_USER` si nécessaire

### Étape 2 : Exécuter le déploiement

1. **Depuis votre machine locale** :
   ```bash
   chmod +x deploy-local.sh
   ./deploy-local.sh
   ```

Le script va :
- Préparer l'application
- Créer une archive
- Envoyer au VPS
- Exécuter le script de déploiement

---

## 🔍 Vérification Après Déploiement

### Vérifier l'application

1. **Ouvrez votre navigateur** et accédez à votre domaine
2. **Ouvrez la console développeur** (F12) et vérifiez :
   - Pas d'erreurs JavaScript
   - Pas d'erreurs de chargement de Clerk
   - Le service worker est enregistré

### Vérifier les logs

1. **Logs de Nginx** :
   ```bash
   sudo tail -f /var/log/nginx/error.log
   ```

2. **Logs de votre application** (si vous utilisez PM2) :
   ```bash
   pm2 logs ilehya
   ```

3. **Logs du système** :
   ```bash
   sudo journalctl -u ilehya -f
   ```

---

## 🚨 Dépannage

### Problèmes courants

1. **Clerk ne se charge pas** :
   - Vérifiez votre clé dans `.env.production`
   - Vérifiez que le domaine est ajouté dans votre dashboard Clerk

2. **Service worker non enregistré** :
   - Vérifiez les permissions du dossier
   - Vérifiez que le CSP autorise les scripts

3. **Assets non trouvés** :
   - Vérifiez la configuration Nginx
   - Vérifiez les permissions du dossier `dist`

### Commandes utiles

```bash
# Redémarrer tous les services
sudo systemctl restart nginx ilehya

# Voir les processus Node.js
pm2 list

# Redémarrer un processus spécifique
pm2 restart ilehya

# Supprimer un processus
pm2 delete ilehya

# Voir les logs PM2
pm2 logs ilehya

# Vérifier l'espace disque
df -h
```

---

## 🔄 Mises à jour Futures

Pour les prochaines mises à jour :

1. **Méthode manuelle** :
   - Suivez les étapes de la Méthode 1

2. **Méthode automatisée** :
   ```bash
   ./deploy-local.sh
   ```

3. **Git workflow** (si vous utilisez Git) :
   ```bash
   git pull origin main
   npm ci --only=production
   npm run build
   # Puis copiez le dossier dist vers le VPS
   ```

---

## 📞 Support

Si vous rencontrez des problèmes :

1. Consultez les logs du système
2. Vérifiez la console du navigateur
3. Vérifiez votre configuration Clerk
4. Assurez-vous que tous les services sont démarrés

```bash
# Vérifier l'état des services
sudo systemctl status nginx ilehya

# Vérifier les ports ouverts
sudo ss -tulnp | grep 80
sudo ss -tulnp | grep 443
```