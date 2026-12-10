# Système de Chat pour Application de Taxi

Ce document décrit l'implémentation d'un système de chat en temps réel entre les clients et les chauffeurs dans l'application de taxi.

## Architecture

### Composants Backend

1. **Route API (`/api/messages`)**
   - `GET /api/messages/mission/:missionId` - Récupère les messages d'une mission spécifique
   - `POST /api/messages/mission/:missionId` - Envoie un nouveau message
   - `PATCH /api/messages/mission/:missionId/read` - Marque les messages comme lus

2. **Service WebSocket (`/api/chat/ws`)**
   - Gère les connexions WebSocket pour le chat en temps réel
   - Supporte l'authentification des utilisateurs
   - Gère les salles de discussion par mission
   - Diffuse les messages, indicateurs de saisie et accusés de lecture

3. **Base de données**
   - Table `messages` pour stocker les messages de chat
   - Index pour optimiser les requêtes

## Fonctionnalités

### 1. Envoi de messages
- Les clients et les chauffeurs peuvent envoyer des messages textuels
- Les messages sont stockés dans la base de données
- Les notifications sont envoyées aux destinataires

### 2. Indicateurs de saisie
- Les utilisateurs peuvent indiquer qu'ils sont en train de taper
- Les autres utilisateurs dans la même mission reçoivent ces indicateurs

### 3. Accusés de lecture
- Les utilisateurs peuvent marquer les messages comme lus
- Les accusés de lecture sont stockés et diffusés aux autres utilisateurs

### 4. Notifications push
- Les nouveaux messages déclenchent des notifications push
- Les notifications incluent un aperçu du message

## Utilisation

### Initialisation de la base de données

Exécutez le script pour créer la table des messages :

```bash
node src/scripts/init-messages-table.js
```

### Test du WebSocket

Exécutez le script de test pour vérifier le fonctionnement du chat :

```bash
node src/scripts/test-chat-websocket.js
```

### Connexion WebSocket

Les clients doivent se connecter au WebSocket avec un token d'authentification :

```javascript
const ws = new WebSocket(`ws://localhost:3001/api/chat/ws?token=${JWT_TOKEN}&missionId=${MISSION_ID}`);

ws.on('open', () => {
  // Envoyer les informations d'authentification
  ws.send(JSON.stringify({
    type: 'auth',
    userId: USER_ID,
    userType: USER_TYPE, // 'client' ou 'driver'
    missionId: MISSION_ID
  }));
});
```

### Envoi de messages

```javascript
// Envoyer un message
ws.send(JSON.stringify({
  type: 'chat_message',
  missionId: MISSION_ID,
  senderId: USER_ID,
  senderType: USER_TYPE,
  content: 'Votre message ici'
}));
```

### Indicateurs de saisie

```javascript
// Démarrer la saisie
ws.send(JSON.stringify({
  type: 'typing_start',
  missionId: MISSION_ID,
  senderId: USER_ID,
  senderType: USER_TYPE
}));

// Arrêter la saisie
ws.send(JSON.stringify({
  type: 'typing_stop',
  missionId: MISSION_ID,
  senderId: USER_ID,
  senderType: USER_TYPE
}));
```

### Accusés de lecture

```javascript
// Marquer un message comme lu
ws.send(JSON.stringify({
  type: 'message_read',
  missionId: MISSION_ID,
  messageId: MESSAGE_ID,
  readerId: USER_ID,
  readerType: USER_TYPE
}));
```

## Sécurité

1. **Authentification** : Les connexions WebSocket nécessitent un token JWT valide
2. **Contrôle d'accès** : Les utilisateurs ne peuvent accéder qu'aux missions auxquelles ils sont associés
3. **Validation des données** : Tous les messages sont validés avant traitement

## Gestion des erreurs

- Les erreurs d'authentification ferment la connexion WebSocket avec le code 1008
- Les erreurs de traitement des messages renvoient un message d'erreur au client
- Les erreurs de base de données sont journalisées et renvoient une erreur générique

## Performance

- Les connexions WebSocket sont gérées par mission pour éviter la diffusion inutile
- Les messages sont stockés de manière optimisée avec des index appropriés
- Les notifications push sont envoyées uniquement si le destinataire a un device token valide

## Extension

Pour ajouter de nouvelles fonctionnalités :

1. Ajouter de nouveaux types de messages dans le service WebSocket
2. Mettre à jour le schéma de la base de données si nécessaire
3. Mettre à jour les tests unitaires et d'intégration
4. Mettre à jour la documentation

## Dépannage

Problèmes courants :

1. **Connexion WebSocket échoue** : Vérifier le token JWT et la configuration du serveur
2. **Messages non reçus** : Vérifier l'authentification et l'accès à la mission
3. **Notifications push non envoyées** : Vérifier la présence du device token
4. **Performances lentes** : Vérifier les index de la base de données et la charge du serveur