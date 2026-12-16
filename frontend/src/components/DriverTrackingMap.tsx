import React, { useState, useEffect, useRef } from 'react';
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet';
import type { LatLngExpression } from 'leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

let iconReady = false;
// Fix for default markers in React Leaflet
const ensureIcon = () => {
  if (typeof window === 'undefined' || iconReady) return;
  const icon = (L as unknown as { Icon?: { Default?: { prototype?: Record<string, unknown>; mergeOptions?: (o: unknown) => void } } }).Icon
    ?.Default;
  if (!icon?.mergeOptions) return;
  if (icon.prototype && '_getIconUrl' in icon.prototype) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (icon.prototype as any)._getIconUrl;
  }
  icon.mergeOptions({
    iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
  });
  iconReady = true;
};

interface DriverLocation {
  driverId: string;
  latitude: number;
  longitude: number;
  timestamp: Date;
  accuracy?: number;
  speed?: number;
}

interface DriverTrackingMapProps {
  driverId?: string;
  clientId?: string;
  missionId?: string;
  /**
   * JWT Clerk du client. Depuis la sécurisation du socket (`?token=`), le
   * serveur refuse une connexion client sans token (fermeture 1008).
   */
  token?: string;
  height?: string;
  className?: string;
}

const DriverTrackingMap: React.FC<DriverTrackingMapProps> = ({
  driverId,
  clientId,
  missionId,
  token,
  height = '400px',
  className = ''
}) => {
  const [driverLocation, setDriverLocation] = useState<DriverLocation | null>(null);
  const [isTracking, setIsTracking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const mapRef = useRef<any>(null);

  // Initial center and zoom
  const center: LatLngExpression = [5.3277, -4.0331]; // Abidjan, Côte d'Ivoire
  const zoom = 13;

  useEffect(() => {
    ensureIcon();
    
    if (driverId && clientId) {
      startTracking();
    }
    
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, [driverId, clientId, token]);

  const startTracking = async () => {
    try {
      setIsTracking(true);
      setError(null);
      
      // Connect to WebSocket for real-time updates
      const wsUrl = new URL('/api/location/tracking', window.location.origin);
      wsUrl.searchParams.append('clientId', clientId!);
      if (token) {
        wsUrl.searchParams.append('token', token);
      }
      
      wsRef.current = new WebSocket(wsUrl.toString());
      
      wsRef.current.onopen = () => {
        console.log('Connected to location tracking service');
      };
      
      wsRef.current.onmessage = (event) => {
        const data = JSON.parse(event.data);
        
        if (data.type === 'location_update' && data.driverId === driverId) {
          setDriverLocation({
            ...data.location,
            timestamp: new Date(data.location.timestamp)
          });
          
          // Update map view if driver location changes significantly
          if (mapRef.current && data.location) {
            const newPosition: LatLngExpression = [
              data.location.latitude,
              data.location.longitude
            ];
            mapRef.current.setView(newPosition, 15);
          }
        }
      };
      
      wsRef.current.onerror = (error) => {
        console.error('WebSocket error:', error);
        setError('Failed to connect to tracking service');
        setIsTracking(false);
      };
      
      wsRef.current.onclose = () => {
        console.log('Disconnected from location tracking service');
        setIsTracking(false);
      };
      
      // Request current location
      const response = await fetch(`/api/drivers/${driverId}/location`);
      if (response.ok) {
        const location = await response.json();
        if (location) {
          setDriverLocation(location);
        }
      }
      
    } catch (err) {
      console.error('Error starting tracking:', err);
      setError('Failed to start tracking');
      setIsTracking(false);
    }
  };

  const stopTracking = () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setIsTracking(false);
    setDriverLocation(null);
  };

  const MapUpdater = () => {
    const map = useMap();
    mapRef.current = map;
    
    useEffect(() => {
      if (driverLocation) {
        const newPosition: LatLngExpression = [
          driverLocation.latitude,
          driverLocation.longitude
        ];
        map.setView(newPosition, 15);
      }
    }, [driverLocation, map]);
    
    return null;
  };

  return (
    <div className={`relative ${className}`} style={{ height }}>
      <MapContainer
        center={center}
        zoom={zoom}
        style={{ height: '100%', width: '100%' }}
        className="rounded-lg"
      >
        <TileLayer
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        />
        
        {driverLocation && (
          <Marker
            position={[driverLocation.latitude, driverLocation.longitude]}
          >
            <Popup>
              <div className="p-2">
                <h3 className="font-bold mb-2">Chauffeur en route</h3>
                <p className="text-sm">
                  Position: {driverLocation.latitude.toFixed(6)}, {driverLocation.longitude.toFixed(6)}
                </p>
                <p className="text-sm">
                  Heure: {new Date(driverLocation.timestamp).toLocaleTimeString()}
                </p>
                {driverLocation.accuracy && (
                  <p className="text-sm">
                    Précision: {driverLocation.accuracy.toFixed(2)}m
                  </p>
                )}
                {driverLocation.speed && (
                  <p className="text-sm">
                    Vitesse: {driverLocation.speed.toFixed(2)} km/h
                  </p>
                )}
              </div>
            </Popup>
          </Marker>
        )}
        
        {/* Show mission start and end points if available */}
        {missionId && (
          <>
            {/* This would be replaced with actual mission data */}
            <Marker position={[5.3277, -4.0331]}>
              <Popup>Point de départ</Popup>
            </Marker>
            <Marker position={[5.3547, -3.9846]}>
              <Popup>Destination</Popup>
            </Marker>
          </>
        )}
        
        <MapUpdater />
      </MapContainer>
      
      {/* Controls */}
      <div className="absolute top-4 right-4 z-[1000] flex flex-col gap-2">
        {isTracking ? (
          <button
            onClick={stopTracking}
            className="bg-red-500 hover:bg-red-600 text-white px-4 py-2 rounded-lg shadow-lg transition-colors"
          >
            Arrêter le suivi
          </button>
        ) : (
          <button
            onClick={startTracking}
            className="bg-blue-500 hover:bg-blue-600 text-white px-4 py-2 rounded-lg shadow-lg transition-colors"
          >
            Suivre le chauffeur
          </button>
        )}
      </div>
      
      {/* Status indicator */}
      <div className="absolute bottom-4 left-4 z-[1000] bg-white rounded-lg shadow-lg p-3">
        <div className="flex items-center gap-2">
          <div className={`w-3 h-3 rounded-full ${isTracking ? 'bg-green-500' : 'bg-gray-400'}`}></div>
          <span className="text-sm font-medium">
            {isTracking ? 'Suivi en cours' : 'Suivi arrêté'}
          </span>
        </div>
        {error && (
          <p className="text-red-500 text-xs mt-1">{error}</p>
        )}
      </div>
    </div>
  );
};

export default DriverTrackingMap;