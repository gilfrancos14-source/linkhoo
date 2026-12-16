import { useEffect, useRef, useState } from 'react';

export interface LocationUpdate {
  type: 'location_update';
  driverId: string;
  location: {
    driverId: string;
    latitude: number;
    longitude: number;
    timestamp: string;
    accuracy?: number;
    speed?: number;
  };
}

export interface UseWebSocketTrackingOptions {
  url?: string;
  driverId?: string;
  clientId?: string;
  /**
   * Token d'authentification en query (`?token=`).
   * - client : JWT Clerk (`getToken()`), obligatoire côté serveur ;
   * - chauffeur : JWT chauffeur (l'app mobile s'en sert).
   */
  token?: string;
  onLocationUpdate?: (update: LocationUpdate) => void;
  onError?: (error: Event) => void;
  onOpen?: () => void;
  onClose?: () => void;
}

export const useWebSocketTracking = (options: UseWebSocketTrackingOptions = {}) => {
  const {
    url,
    driverId,
    clientId,
    token,
    onLocationUpdate,
    onError,
    onOpen,
    onClose,
  } = options;

  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const connect = () => {
    if (!driverId && !clientId) {
      setError('Either driverId or clientId must be provided');
      return;
    }

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      return; // Already connected
    }

    const wsUrl = url ? new URL(url, window.location.origin) : new URL('/api/location/tracking', window.location.origin);
    
    if (driverId) {
      wsUrl.searchParams.append('driverId', driverId);
    }
    
    if (clientId) {
      wsUrl.searchParams.append('clientId', clientId);
    }

    if (token) {
      wsUrl.searchParams.append('token', token);
    }

    try {
      wsRef.current = new WebSocket(wsUrl.toString());

      wsRef.current.onopen = () => {
        setIsConnected(true);
        setError(null);
        onOpen?.();
      };

      wsRef.current.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          
          if (data.type === 'location_update') {
            onLocationUpdate?.(data);
          }
        } catch (err) {
          console.error('Error parsing WebSocket message:', err);
        }
      };

      wsRef.current.onerror = (event) => {
        setError('WebSocket error occurred');
        onError?.(event);
      };

      wsRef.current.onclose = () => {
        setIsConnected(false);
        onClose?.();
      };
    } catch (err) {
      setError('Failed to connect to WebSocket');
      console.error('WebSocket connection error:', err);
    }
  };

  const disconnect = () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
      setIsConnected(false);
    }
  };

  const sendLocation = (location: {
    latitude: number;
    longitude: number;
    accuracy?: number;
    speed?: number;
  }) => {
    if (wsRef.current?.readyState === WebSocket.OPEN && driverId) {
      wsRef.current.send(JSON.stringify({
        driverId,
        ...location,
        timestamp: new Date().toISOString(),
      }));
    }
  };

  useEffect(() => {
    return () => {
      disconnect();
    };
  }, []);

  return {
    isConnected,
    error,
    connect,
    disconnect,
    sendLocation,
  };
};

export default useWebSocketTracking;