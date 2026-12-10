# Système de Suivi en Temps Réel

Ce document explique comment utiliser le système de suivi en temps réel pour la plateforme Ilehya Taxi.

## Architecture

Le système de suivi utilise une architecture basée sur WebSocket pour une communication en temps réel entre les chauffeurs et les clients.

### Backend
- **WebSocket Server**: Gère les connexions WebSocket pour le suivi en temps réel
- **Location Tracking Service**: Gère le suivi des positions des chauffeurs
- **Database**: Stocke les positions des chauffeurs

### Frontend
- **React Leaflet**: Bibliothèque pour l'affichage des cartes interactives
- **WebSocket Client**: Gère la communication avec le serveur WebSocket
- **Geolocation API**: Récupère la position des chauffeurs

## Fonctionnalités

### Pour les chauffeurs
1. **Partage de position en temps réel**
   - Le chauffeur peut partager sa position toutes les 5 secondes
   - La position est envoyée au serveur WebSocket
   - Les clients peuvent voir la position du chauffeur en temps réel

2. **Gestion des missions**
   - Le chauffeur peut voir sa mission active
   - Il peut mettre à jour le statut de la mission (début de course, fin de course)

### Pour les clients
1. **Suivi en temps réel**
   - Le client peut suivre la position du chauffeur en temps réel
   - La carte se met à jour automatiquement lorsque le chauffeur bouge

2. **Notifications**
   - Le client reçoit des notifications lorsque le chauffeur accepte la mission
   - Il reçoit des notifications lorsque le chauffeur est en route

## Installation

### Backend
1. Installez les dépendances WebSocket:
   ```bash
   npm install ws
   ```

2. Configurez le WebSocket server dans `src/index.ts`:
   ```typescript
   import { initializeWebSocketManager } from './config/websocketServer';
   
   // ... dans le code principal
   const server = app.listen(port, () => {
     console.log(`Server running on port ${port}`);
     initializeWebSocketManager(server);
   });
   ```

3. Configurez le service de suivi dans `src/index.ts`:
   ```typescript
   import { initializeTrackingService } from './services/locationTracking';
   
   // ... dans le code principal
   const server = app.listen(port, () => {
     console.log(`Server running on port ${port}`);
     initializeWebSocketManager(server);
     initializeTrackingService(server);
   });
   ```

### Frontend
1. Les dépendances sont déjà installées (Leaflet, React Leaflet)
2. Importez les composants nécessaires:
   ```typescript
   import DriverTrackingMap from './components/DriverTrackingMap';
   import MissionTracking from './components/MissionTracking';
   import DriverLocationSharing from './components/DriverLocationSharing';
   ```

## Utilisation

### Composant DriverTrackingMap
```typescript
import DriverTrackingMap from './components/DriverTrackingMap';

// Dans votre composant
<DriverTrackingMap
  driverId="driver-id"
  clientId="client-id"
  missionId="mission-id"
  height="500px"
/>
```

### Composant MissionTracking
```typescript
import MissionTracking from './components/MissionTracking';

// Dans votre composant
<MissionTracking
  missionId="mission-id"
  clientId="client-id"
/>
```

### Composant DriverLocationSharing
```typescript
import DriverLocationSharing from './components/DriverLocationSharing';

// Dans votre composant
<DriverLocationSharing
  driverId="driver-id"
/>
```

## API WebSocket

### Messages du chauffeur au serveur

#### Mise à jour de position
```json
{
  "type": "location_update",
  "location": {
    "latitude": 5.3277,
    "longitude": -4.0331,
    "accuracy": 10,
    "speed": 30
  }
}
```

#### Mise à jour du statut de la mission
```json
{
  "type": "mission_status_update",
  "missionId": "mission-id",
  "status": "in_progress",
  "clientId": "client-id"
}
```

### Messages du serveur au client

#### Mise à jour de position du chauffeur
```json
{
  "type": "driver_location_update",
  "driverId": "driver-id",
  "location": {
    "latitude": 5.3277,
    "longitude": -4.0331,
    "timestamp": "2024-01-01T10:00:00Z",
    "accuracy": 10,
    "speed": 30
  }
}
```

#### Mise à jour du statut de la mission
```json
{
  "type": "mission_status_update",
  "driverId": "driver-id",
  "missionId": "mission-id",
  "status": "in_progress"
}
```

## Sécurité

1. **Authentification**: Les connexions WebSocket sont authentifiées via des paramètres dans l'URL
2. **Validation**: Tous les messages sont validés avant traitement
3. **Rate Limiting**: Les mises à jour de position sont limitées à une fois par 5 secondes

## Performance

1. **Optimisation de la carte**: La carte ne se met à jour que lorsque la position change de manière significative
2. **Compression WebSocket**: Les messages sont compressés pour réduire la bande passante
3. **Cache des positions**: Les positions sont mises en cache pour réduire les requêtes à la base de données

## Dépannage

### Problèmes courants

1. **La carte ne s'affiche pas**
   - Vérifiez que les styles Leaflet sont chargés
   - Vérifiez que le conteneur a une hauteur définie

2. **Les mises à jour de position ne fonctionnent pas**
   - Vérifiez que le WebSocket est connecté
   - Vérifiez que les permissions de géolocalisation sont accordées

3. **Les notifications ne fonctionnent pas**
   - Vérifiez que le service de notifications est activé
   - Vérifiez que les tokens de notification sont valides

### Débogage

1. **Activer les logs WebSocket**:
   ```typescript
   // Dans le backend
   console.log('WebSocket connection:', driverId);
   ```

2. **Activer les logs de géolocalisation**:
   ```typescript
   // Dans le frontend
   console.log('Location update:', location);
   ```

## Tests

### Backend
```bash
npm run test
```

### Frontend
```bash
npm run test
```

### Tests E2E
```bash
npm run test:e2e
```

## Contribution

1. Fork le projet
2. Créez une branche pour votre fonctionnalité
3. Faites un commit de vos changements
4. Poussez vers votre branche
5. Créez un Pull Request

## Licence

MIT License