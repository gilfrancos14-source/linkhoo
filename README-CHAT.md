# Système de Chat pour Application de Taxi

Ce document résume l'implémentation complète d'un système de chat en temps réel entre les clients et les chauffeurs dans l'application de taxi.

## Vue d'ensemble

Le système de chat permet aux clients et aux chauffeurs de communiquer directement via une interface de chat en temps réel, intégrée dans l'application existante de location de taxi. Les utilisateurs peuvent échanger des messages, voir des indicateurs de saisie, et recevoir des accusés de lecture.

## Architecture

### Backend (Node.js/Express)

#### Composants principaux

1. **API REST (`/api/messages`)**
   - `GET /api/messages/mission/:missionId` - Récupère les messages d'une mission
   - `POST /api/messages/mission/:missionId` - Envoie un nouveau message
   - `PATCH /api/messages/mission/:missionId/read` - Marque les messages comme lus

2. **WebSocket (`/api/chat/ws`)**
   - Gère les connexions WebSocket pour le chat en temps réel
   - Supporte l'authentification des utilisateurs
   - Gère les salles de discussion par mission
   - Diffuse les messages, indicateurs de saisie et accusés de lecture

3. **Services**
   - `ChatWebSocketService` - Service principal pour gérer les connexions WebSocket
   - `LocationTrackingService` - Service existant pour le suivi de position (intégré)
   - `ChatRoomManager` - Gère les salles de discussion et les utilisateurs

4. **Middlewares**
   - `websocketAuth` - Authentification des connexions WebSocket
   - `rateLimiterWebSocket` - Limitation du taux de messages pour prévenir le spam

#### Base de données

- Table `messages` pour stocker les messages de chat
- Index pour optimiser les requêtes
- Support des accusés de lecture

### Frontend (React)

#### Composants principaux

1. **ChatContainer** - Conteneur principal du chat
2. **ChatWindow** - Fenêtre de discussion avec l'historique des messages
3. **MessageInput** - Champ de saisie des messages
4. **MessageList** - Liste des messages
5. **TypingIndicator** - Indicateur de saisie

#### Services

- `ChatWebSocket` - Service client pour la communication WebSocket

## Fonctionnalités

### 1. Envoi de messages
- Les clients et les chauffeurs peuvent envoyer des messages textuels
- Les messages sont stockés dans la base de données
- Les notifications push sont envoyées aux destinataires
- Support du Markdown pour la mise en forme

### 2. Indicateurs de saisie
- Les utilisateurs peuvent voir quand l'autre utilisateur tape
- Les indicateurs apparaissent et disparaissent automatiquement
- Pas de notification push pour les indicateurs de saisie

### 3. Accusés de lecture
- Les utilisateurs peuvent marquer les messages comme lus
- Les accusés de lecture sont visibles dans l'interface
- Les accusés de lecture sont stockés dans la base de données

### 4. Notifications push
- Les nouveaux messages déclenchent des notifications push
- Les notifications incluent un aperçu du message
- Les notifications sont envoyées uniquement si le destinataire est en ligne

### 5. Gestion des erreurs
- Gestion élégante des erreurs de connexion
- Tentatives de reconnexion automatiques
- Messages d'erreur clairs pour les utilisateurs

## Sécurité

1. **Authentification** - Toutes les connexions WebSocket nécessitent un token JWT valide
2. **Contrôle d'accès** - Les utilisateurs ne peuvent accéder qu'aux missions auxquelles ils sont associés
3. **Validation des données** - Tous les messages sont validés avant traitement
4. **Limitation de taux** - Prévention du spam et des abus

## Performance

1. **WebSocket** - Connexion persistante pour une communication en temps réel
2. **Indexation** - Index optimisés pour les requêtes fréquentes
3. **Pagination** - Chargement des messages par lots pour les longues conversations
4. **Mise en cache** - Utilisation de React Query pour la mise en cache des données

## Intégration

### Étapes d'intégration

1. **Installation des dépendances**
   ```bash
   # Backend
   npm install ws @types/jsonwebtoken
   
   # Frontend
   npm install ws @types/ws
   ```

2. **Initialisation de la base de données**
   ```bash
   node src/scripts/init-messages-table.js
   ```

3. **Configuration du serveur**
   - Ajouter la route des messages dans `index.ts`
   - Configurer le service WebSocket
   - Configurer le proxy WebSocket dans Vite

4. **Intégration des composants**
   - Ajouter `ChatContainer` dans les pages de mission
   - Configurer le token et l'ID de mission

### Exemples d'intégration

#### Pour les clients
```typescript
// src/pages/ClientMissionPage.tsx
import { ChatContainer } from '../components/ChatContainer';

const ClientMissionPage = () => {
  const token = 'client-token';
  const missionId = 'mission-123';
  const userId = 'client-user-id';
  const userType = 'client';

  return (
    <div className="client-mission-page">
      <ChatContainer
        token={token}
        missionId={missionId}
        userId={userId}
        userType={userType}
      />
    </div>
  );
};
```

#### Pour les chauffeurs
```typescript
// src/pages/DriverMissionPage.tsx
import { ChatContainer } from '../components/ChatContainer';

const DriverMissionPage = () => {
  const token = 'driver-token';
  const missionId = 'mission-123';
  const userId = 'driver-user-id';
  const userType = 'driver';

  return (
    <div className="driver-mission-page">
      <ChatContainer
        token={token}
        missionId={missionId}
        userId={userId}
        userType={userType}
      />
    </div>
  );
};
```

## Tests

### Tests unitaires
- API REST des messages
- Service WebSocket
- Gestionnaire de salles
- Middlewares d'authentification et de limitation de taux

### Tests d'intégration
- Communication WebSocket
- Gestion des erreurs
- Performance sous charge

### Exécution des tests
```bash
# Backend
npm run test:chat

# Frontend
npm test -- ChatContainer.test.tsx
```

## Déploiement

### Configuration du serveur
- Activer WebSocket sur le serveur
- Configurer les reverse proxies pour WebSocket
- Mettre en place la surveillance des performances

### Configuration du client
- Configurer les URLs WebSocket pour l'environnement de production
- Mettre en place la gestion des erreurs de connexion
- Configurer les notifications push

## Surveillance et maintenance

### Métriques
- Nombre de connexions WebSocket
- Taux de messages
- Erreurs de connexion
- Performance du serveur

### Journaux
- Connexion/déconnexion WebSocket
- Erreurs d'authentification
- Erreurs de message
- Performance

## Extension future

1. **Fichiers multimédias** - Support des images, vidéos et fichiers
2. **Appels vocéo** - Intégration d'appels vocéo en temps réel
3. **Traduction automatique** - Traduction des messages en temps réel
4. **Intelligence artificielle** - Assistance IA pour les conversations
5. **Analyse des conversations** - Insights sur les interactions client-chauffeur

## Dépannage

### Problèmes courants
1. **Connexion WebSocket échoue** - Vérifier le token et la configuration du serveur
2. **Messages non reçus** - Vérifier l'authentification et l'accès à la mission
3. **Notifications push non envoyées** - Vérifier la présence du device token
4. **Performances lentes** - Vérifier les index de la base de données

### Outils de dépannage
- Journaux du serveur
- Outils de développement du navigateur
- Outils WebSocket pour le débogage
- Profiler de performance

## Contribuer

1. Fork le dépôt
2. Créer une branche pour la fonctionnalité
3. Soumettre un pull request avec des tests
4. Mettre à jour la documentation

## Licence

Ce projet est sous licence [votre licence].