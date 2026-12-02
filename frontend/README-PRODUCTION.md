# Configuration de Production

## Variables d'environnement

Avant de déployer en production, vous devez configurer les variables d'environnement :

1. Créez un fichier `.env.production` à la racine du frontend
2. Copiez le contenu de `.env.example` et remplacez `pk_test_YOUR_KEY_HERE` par votre vraie clé publique Clerk

```bash
# .env.production
VITE_CLERK_PUBLISHABLE_KEY=pk_votre_clé_réelle
VITE_SW=true
```

## Problèmes courants et solutions

### 1. Erreurs Clerk

Si vous rencontrez des erreurs de chargement de Clerk :

- Vérifiez que votre clé publique Clerk est correcte
- Assurez-vous que le domaine de votre application est ajouté dans le dashboard Clerk
- Si vous utilisez un domaine personnalisé pour Clerk, vérifiez la configuration

### 2. Erreurs Service Worker

Si le service worker cause des problèmes :

- Le service worker est désactivé automatiquement en développement
- En production, il est activé par défaut (`VITE_SW=true`)
- Pour désactiver manuellement, mettez `VITE_SW=false`

### 3. Content Security Policy (CSP)

Le CSP est configuré pour autoriser :
- Les scripts depuis votre domaine et les domaines Clerk
- Les styles en ligne pour la compatibilité
- Les images depuis votre domaine, data: et https:
- Les connexions depuis votre domaine et https:

### 4. Déploiement

Pour déployer :

1. Configurez les variables d'environnement
2. Exécutez `npm run build`
3. Déployez le dossier `dist/`

## Support

Si vous continuez à rencontrer des problèmes :

1. Vérifiez la console du navigateur pour les erreurs spécifiques
2. Consultez les logs de votre serveur
3. Vérifiez que toutes les dépendances sont installées
4. Assurez-vous que votre configuration Clerk est correcte