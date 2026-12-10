# Intégration du Chat dans le Frontend

Ce document explique comment intégrer le système de chat entre clients et chauffeurs dans le frontend React de l'application de taxi.

## Architecture Frontend

### Composants principaux

1. **ChatContainer.tsx** - Conteneur principal du chat
2. **ChatWindow.tsx** - Fenêtre de discussion avec l'historique des messages
3. **MessageInput.tsx** - Champ de saisie des messages
4. **MessageList.tsx** - Liste des messages
5. **TypingIndicator.tsx** - Indicateur de saisie
6. **ChatWebSocket.ts** - Service WebSocket pour la communication en temps réel

## Étapes d'intégration

### 1. Installation des dépendances

Installez les dépendances nécessaires pour le chat :

```bash
npm install ws @types/ws
```

### 2. Création du service WebSocket

```typescript
// src/services/ChatWebSocket.ts
import { useEffect, useRef, useState } from 'react';

interface Message {
  id: string;
  content: string;
  senderId: string;
  senderType: 'client' | 'driver';
  timestamp: Date;
  readAt?: Date;
}

interface TypingIndicator {
  userId: string;
  userType: 'client' | 'driver';
  isTyping: boolean;
}

export class ChatWebSocket {
  private ws: WebSocket | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 5;
  private reconnectDelay = 1000;
  private listeners: Map<string, Function[]> = new Map();

  constructor(private url: string) {}

  connect(token: string, missionId: string) {
    this.ws = new WebSocket(`${this.url}?token=${token}&missionId=${missionId}`);

    this.ws.onopen = () => {
      console.log('WebSocket connected');
      this.reconnectAttempts = 0;
      this.emit('connected');
      
      // Send authentication
      this.send({
        type: 'auth',
        userId: this.parseUserIdFromToken(token),
        userType: this.parseUserTypeFromToken(token),
        missionId
      });
    };

    this.ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        this.handleMessage(data);
      } catch (error) {
        console.error('Error parsing message:', error);
      }
    };

    this.ws.onclose = () => {
      console.log('WebSocket disconnected');
      this.emit('disconnected');
      
      // Attempt to reconnect
      if (this.reconnectAttempts < this.maxReconnectAttempts) {
        setTimeout(() => {
          this.reconnectAttempts++;
          this.connect(token, missionId);
        }, this.reconnectDelay * this.reconnectAttempts);
      }
    };

    this.ws.onerror = (error) => {
      console.error('WebSocket error:', error);
      this.emit('error', error);
    };
  }

  private handleMessage(data: any) {
    switch (data.type) {
      case 'chat_message':
        this.emit('message', data);
        break;
      case 'typing_start':
        this.emit('typingStart', data);
        break;
      case 'typing_stop':
        this.emit('typingStop', data);
        break;
      case 'message_read':
        this.emit('messageRead', data);
        break;
      case 'auth_success':
        this.emit('authenticated');
        break;
      case 'error':
        this.emit('error', data);
        break;
    }
  }

  send(data: any) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
    }
  }

  private parseUserIdFromToken(token: string): string {
    // In a real implementation, decode the JWT
    return token.split('-')[0]; // Simple extraction for demo
  }

  private parseUserTypeFromToken(token: string): 'client' | 'driver' {
    // In a real implementation, decode the JWT
    return 'client'; // Default to client
  }

  on(event: string, callback: Function) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, []);
    }
    this.listeners.get(event)!.push(callback);
  }

  private emit(event: string, data?: any) {
    const callbacks = this.listeners.get(event);
    if (callbacks) {
      callbacks.forEach(callback => callback(data));
    }
  }

  disconnect() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
```

### 3. Création du composant ChatContainer

```typescript
// src/components/ChatContainer.tsx
import React, { useState, useEffect, useRef } from 'react';
import { ChatWebSocket } from '../services/ChatWebSocket';
import { MessageInput } from './MessageInput';
import { MessageList } from './MessageList';
import { TypingIndicator } from './TypingIndicator';

interface ChatContainerProps {
  token: string;
  missionId: string;
  userId: string;
  userType: 'client' | 'driver';
}

export const ChatContainer: React.FC<ChatContainerProps> = ({
  token,
  missionId,
  userId,
  userType
}) => {
  const [messages, setMessages] = useState<any[]>([]);
  const [isTyping, setIsTyping] = useState(false);
  const [otherUser, setOtherUser] = useState<{name: string, avatar?: string} | null>(null);
  const wsRef = useRef<ChatWebSocket | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Initialize WebSocket
    wsRef.current = new ChatWebSocket('ws://localhost:3001/api/chat/ws');
    
    wsRef.current.connect(token, missionId);

    // Set up event listeners
    wsRef.current.on('message', (data) => {
      setMessages(prev => [...prev, data]);
    });

    wsRef.current.on('typingStart', (data) => {
      if (data.senderId !== userId) {
        setIsTyping(true);
      }
    });

    wsRef.current.on('typingStop', (data) => {
      if (data.senderId !== userId) {
        setIsTyping(false);
      }
    });

    wsRef.current.on('authenticated', () => {
      console.log('Chat authenticated');
    });

    // Load initial messages
    loadMessages();

    return () => {
      wsRef.current?.disconnect();
    };
  }, [token, missionId, userId]);

  const loadMessages = async () => {
    try {
      const response = await fetch(`/api/messages/mission/${missionId}?userId=${userId}&userType=${userType}`, {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      });
      
      if (response.ok) {
        const data = await response.json();
        setMessages(data.messages);
      }
    } catch (error) {
      console.error('Error loading messages:', error);
    }
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const handleSendMessage = (content: string) => {
    if (wsRef.current && content.trim()) {
      wsRef.current.send({
        type: 'chat_message',
        missionId,
        senderId: userId,
        senderType: userType,
        content
      });
    }
  };

  const handleTyping = (isTyping: boolean) => {
    if (wsRef.current) {
      wsRef.current.send({
        type: isTyping ? 'typing_start' : 'typing_stop',
        missionId,
        senderId: userId,
        senderType: userType
      });
    }
  };

  return (
    <div className="chat-container">
      <div className="chat-header">
        <h3>Discussion avec {otherUser?.name || 'l\'autre utilisateur'}</h3>
      </div>
      
      <div className="chat-messages">
        <MessageList messages={messages} userId={userId} />
        {isTyping && <TypingIndicator />}
        <div ref={messagesEndRef} />
      </div>
      
      <MessageInput 
        onSendMessage={handleSendMessage}
        onTyping={handleTyping}
      />
    </div>
  );
};
```

### 4. Création du composant MessageList

```typescript
// src/components/MessageList.tsx
import React from 'react';

interface Message {
  id: string;
  content: string;
  senderId: string;
  senderType: 'client' | 'driver';
  timestamp: Date;
  readAt?: Date;
}

interface MessageListProps {
  messages: Message[];
  userId: string;
}

export const MessageList: React.FC<MessageListProps> = ({ messages, userId }) => {
  const formatTime = (date: Date) => {
    return new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="message-list">
      {messages.map((message) => (
        <div
          key={message.id}
          className={`message ${message.senderId === userId ? 'sent' : 'received'}`}
        >
          <div className="message-content">
            {message.content}
          </div>
          <div className="message-meta">
            <span className="message-time">
              {formatTime(message.timestamp)}
            </span>
            {message.senderId === userId && message.readAt && (
              <span className="message-read">
                ✓✓ {formatTime(message.readAt)}
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
};
```

### 5. Création du composant MessageInput

```typescript
// src/components/MessageInput.tsx
import React, { useState, useEffect, useRef } from 'react';

interface MessageInputProps {
  onSendMessage: (content: string) => void;
  onTyping: (isTyping: boolean) => void;
}

export const MessageInput: React.FC<MessageInputProps> = ({
  onSendMessage,
  onTyping
}) => {
  const [message, setMessage] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const typingTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const content = e.target.value;
    setMessage(content);

    // Handle typing indicator
    if (content && !isTyping) {
      setIsTyping(true);
      onTyping(true);
    } else if (!content && isTyping) {
      setIsTyping(false);
      onTyping(false);
    }

    // Clear existing timeout
    if (typingTimeoutRef.current) {
      clearTimeout(typingTimeoutRef.current);
    }

    // Set timeout to stop typing
    typingTimeoutRef.current = setTimeout(() => {
      if (isTyping) {
        setIsTyping(false);
        onTyping(false);
      }
    }, 1000);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleSend = () => {
    if (message.trim()) {
      onSendMessage(message.trim());
      setMessage('');
      setIsTyping(false);
      onTyping(false);
      
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
    }
  };

  return (
    <div className="message-input">
      <input
        type="text"
        value={message}
        onChange={handleInputChange}
        onKeyPress={handleKeyPress}
        placeholder="Tapez votre message..."
        className="message-input-field"
      />
      <button
        onClick={handleSend}
        disabled={!message.trim()}
        className="send-button"
      >
        Envoyer
      </button>
    </div>
  );
};
```

### 6. Intégration dans les pages existantes

#### Pour les clients

```typescript
// src/pages/ClientMissionPage.tsx
import React from 'react';
import { ChatContainer } from '../components/ChatContainer';

const ClientMissionPage = () => {
  const token = 'client-token'; // Get from auth context
  const missionId = 'mission-123'; // Get from URL or props
  const userId = 'client-user-id'; // Get from auth context
  const userType = 'client';

  return (
    <div className="client-mission-page">
      {/* Mission details */}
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
import React from 'react';
import { ChatContainer } from '../components/ChatContainer';

const DriverMissionPage = () => {
  const token = 'driver-token'; // Get from auth context
  const missionId = 'mission-123'; // Get from URL or props
  const userId = 'driver-user-id'; // Get from auth context
  const userType = 'driver';

  return (
    <div className="driver-mission-page">
      {/* Mission details */}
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

## Gestion des erreurs

```typescript
// src/utils/chatErrorHandler.ts
export const handleChatError = (error: any) => {
  console.error('Chat error:', error);
  
  switch (error.code) {
    case 'RATE_LIMIT_EXCEEDED':
      return 'Vous envoyez trop de messages. Veuillez patienter.';
    case 'AUTH_FAILED':
      return 'Authentification échouée. Veuillez vous reconnecter.';
    case 'ACCESS_DENIED':
      return 'Accès refusé à cette discussion.';
    default:
      return 'Une erreur est survenue. Veuillez réessayer.';
  }
};
```

## Optimisations

1. **Pagination des messages** - Implémenter le chargement des messages par lots
2. **Mise en cache** - Utiliser React Query ou SWR pour la mise en cache des messages
3. **Indicateurs de lecture** - Afficher quand les messages sont lus
4. **Notifications push** - Intégrer les notifications pour les nouveaux messages
5. **Mode hors ligne** - Gérer la connexion hors ligne et la synchronisation

## Tests

```typescript
// src/components/__tests__/ChatContainer.test.tsx
import { render, screen, waitFor } from '@testing-library/react';
import { ChatContainer } from '../ChatContainer';

describe('ChatContainer', () => {
  it('should render chat interface', () => {
    render(
      <ChatContainer
        token="test-token"
        missionId="test-mission"
        userId="test-user"
        userType="client"
      />
    );
    
    expect(screen.getByText('Discussion avec l\'autre utilisateur')).toBeInTheDocument();
  });

  it('should handle sending messages', async () => {
    const mockOnSendMessage = vi.fn();
    
    render(
      <ChatContainer
        token="test-token"
        missionId="test-mission"
        userId="test-user"
        userType="client"
      />
    );
    
    const input = screen.getByPlaceholderText('Tapez votre message...');
    const sendButton = screen.getByText('Envoyer');
    
    fireEvent.change(input, { target: { value: 'Hello!' } });
    fireEvent.click(sendButton);
    
    await waitFor(() => {
      expect(mockOnSendMessage).toHaveBeenCalledWith('Hello!');
    });
  });
});
```

## Déploiement

Pour déployer le chat :

1. Assurez-vous que le backend est déployé avec le WebSocket activé
2. Configurez les URLs WebSocket correctes pour l'environnement de production
3. Mettez en place des mécanismes de reconnexion robustes
4. Gérez les erreurs de connexion de manière élégante

## Dépannage

Problèmes courants :

1. **Connexion WebSocket échoue** - Vérifier le token et l'URL du serveur
2. **Messages non envoyés** - Vérifier l'état de la connexion WebSocket
3. **Messages non reçus** - Vérifier les permissions et l'ID de mission
4. **Performance** - Implémenter la pagination et la mise en cache