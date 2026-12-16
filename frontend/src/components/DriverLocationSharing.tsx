import React, { useState, useEffect, useRef } from 'react';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { MapPin, Navigation, Phone, AlertCircle } from 'lucide-react';
import DriverTrackingMap from './DriverTrackingMap';

/**
 * @deprecated Le partage de position chauffeur passe par l'app mobile, qui
 * possède le JWT chauffeur. Le socket `/api/location/tracking` refuse
 * désormais toute connexion chauffeur sans `?token=<driver JWT>` (fermeture
 * 1008) : ce composant web (non routé) ne peut plus publier de position.
 */

interface DriverLocation {
  driverId: string;
  latitude: number;
  longitude: number;
  timestamp: Date;
  accuracy?: number;
  speed?: number;
}

interface ActiveMission {
  id: string;
  status: 'accepted' | 'in_progress';
  pickupAddress: string;
  destinationAddress: string;
  clientPhoneNumber: string;
  clientId: string;
}

interface DriverLocationSharingProps {
  driverId: string;
}

const DriverLocationSharing: React.FC<DriverLocationSharingProps> = ({ driverId }) => {
  const [isSharing, setIsSharing] = useState(false);
  const [activeMission, setActiveMission] = useState<ActiveMission | null>(null);
  const [location, setLocation] = useState<DriverLocation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const shareIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    fetchActiveMission();
    
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
      if (shareIntervalRef.current) {
        clearInterval(shareIntervalRef.current);
      }
    };
  }, [driverId]);

  const fetchActiveMission = async () => {
    try {
      const response = await fetch(`/api/drivers/missions?driverId=${driverId}&status=accepted,in_progress`);
      if (!response.ok) {
        throw new Error('Failed to fetch active mission');
      }
      
      const data = await response.json();
      if (data.missions.length > 0) {
        setActiveMission(data.missions[0]);
      } else {
        setActiveMission(null);
      }
    } catch (err) {
      console.error('Error fetching active mission:', err);
      setError('Failed to load active mission');
    }
  };

  const startLocationSharing = async () => {
    try {
      if (!navigator.geolocation) {
        throw new Error('Geolocation is not supported by this browser');
      }

      // Request permission
      const permission = await navigator.permissions.query({ name: 'geolocation' });
      if (permission.state === 'denied') {
        throw new Error('Location permission denied');
      }

      setIsSharing(true);
      setError(null);

      // Connect to WebSocket
      const wsUrl = new URL('/api/location/tracking', window.location.origin);
      wsUrl.searchParams.append('driverId', driverId);
      
      wsRef.current = new WebSocket(wsUrl.toString());
      
      wsRef.current.onopen = () => {
        console.log('Connected to location tracking service');
        startLocationUpdates();
      };
      
      wsRef.current.onerror = (err) => {
        console.error('WebSocket error:', err);
        setError('Failed to connect to tracking service');
        stopLocationSharing();
      };
      
      wsRef.current.onclose = () => {
        console.log('Disconnected from location tracking service');
        stopLocationSharing();
      };
      
    } catch (err) {
      console.error('Error starting location sharing:', err);
      setError(err instanceof Error ? err.message : 'Failed to start location sharing');
      setIsSharing(false);
    }
  };

  const stopLocationSharing = () => {
    if (shareIntervalRef.current) {
      clearInterval(shareIntervalRef.current);
      shareIntervalRef.current = null;
    }
    
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    
    setIsSharing(false);
  };

  const startLocationUpdates = () => {
    shareIntervalRef.current = setInterval(() => {
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (position) => {
            const locationData: DriverLocation = {
              driverId,
              latitude: position.coords.latitude,
              longitude: position.coords.longitude,
              timestamp: new Date(),
              accuracy: position.coords.accuracy ?? undefined,
              speed: position.coords.speed ?? undefined,
            };
            
            setLocation(locationData);
            
            // Send location to WebSocket
            if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
              wsRef.current.send(JSON.stringify(locationData));
            }
          },
          (error) => {
            console.error('Error getting location:', error);
            setError('Failed to get current location');
          },
          {
            enableHighAccuracy: true,
            timeout: 5000,
            maximumAge: 0
          }
        );
      }
    }, 5000); // Update every 5 seconds
  };

  const handleCallClient = () => {
    if (activeMission?.clientPhoneNumber) {
      window.open(`tel:${activeMission.clientPhoneNumber}`, '_blank');
    }
  };

  const handleMissionAction = async (action: 'pickup_client' | 'go_to_destination') => {
    try {
      const response = await fetch(`/api/drivers/missions/${activeMission?.id}/${action}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          driverId
        }),
      });
      
      if (!response.ok) {
        throw new Error('Failed to update mission status');
      }
      
      // Refresh mission details
      fetchActiveMission();
    } catch (err) {
      console.error('Error updating mission:', err);
      setError('Failed to update mission status');
    }
  };

  return (
    <div className="max-w-4xl mx-auto p-4 space-y-6">
      {/* Active Mission */}
      {activeMission && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Navigation className="h-5 w-5" />
              Mission active
            </CardTitle>
            <CardDescription>
              Suivez votre mission en cours
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm">
                  <MapPin className="h-4 w-4 text-blue-600" />
                  <span className="font-medium">Départ:</span>
                  <span>{activeMission.pickupAddress}</span>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <MapPin className="h-4 w-4 text-red-600" />
                  <span className="font-medium">Destination:</span>
                  <span>{activeMission.destinationAddress}</span>
                </div>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(activeMission.pickupAddress)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-2 text-sm text-blue-600 underline"
                >
                  <Navigation className="h-4 w-4" />
                  Ouvrir le point de départ dans Google Maps
                </a>
              </div>
              <div className="flex items-end justify-end">
                <Button
                  onClick={handleCallClient}
                  variant="outline"
                  className="flex items-center gap-2"
                >
                  <Phone className="h-4 w-4" />
                  Contacter le client
                </Button>
              </div>
            </div>
            
            {/* Action Buttons */}
            <div className="mt-4 flex gap-4">
              {activeMission.status === 'accepted' && (
                <Button
                  onClick={() => handleMissionAction('pickup_client')}
                  className="flex-1"
                >
                  Commencer la course
                </Button>
              )}
              {activeMission.status === 'in_progress' && (
                <Button
                  onClick={() => handleMissionAction('go_to_destination')}
                  variant="outline"
                  className="flex-1"
                >
                  Terminer la course
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Location Sharing */}
      <Card>
        <CardHeader>
          <CardTitle>Partage de position</CardTitle>
          <CardDescription>
            Partagez votre position en temps réel avec les clients
          </CardDescription>
        </CardHeader>
        <CardContent>
          {error && (
            <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg">
              <div className="flex items-center gap-2 text-red-700">
                <AlertCircle className="h-4 w-4" />
                <span className="text-sm">{error}</span>
              </div>
            </div>
          )}
          
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className={`w-3 h-3 rounded-full ${isSharing ? 'bg-green-500' : 'bg-gray-400'}`}></div>
              <span className="text-sm font-medium">
                {isSharing ? 'Partage actif' : 'Partage inactif'}
              </span>
            </div>
            <Button
              onClick={isSharing ? stopLocationSharing : startLocationSharing}
              variant={isSharing ? 'destructive' : 'default'}
            >
              {isSharing ? 'Arrêter le partage' : 'Démarrer le partage'}
            </Button>
          </div>
          
          <div className="text-sm text-gray-600">
            {isSharing ? (
              <p>📍 Votre position est partagée toutes les 5 secondes</p>
            ) : (
              <p>📍 Activez le partage pour que les clients puissent vous suivre en temps réel</p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Live Map */}
      <Card>
        <CardHeader>
          <CardTitle>Position en temps réel</CardTitle>
          <CardDescription>
            Votre position actuelle sur la carte
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DriverTrackingMap
            driverId={driverId}
            height="400px"
          />
          
          {location && (
            <div className="mt-4 p-3 bg-gray-50 rounded-lg">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                <div>
                  <span className="font-medium">Latitude:</span>
                  <p>{location.latitude.toFixed(6)}</p>
                </div>
                <div>
                  <span className="font-medium">Longitude:</span>
                  <p>{location.longitude.toFixed(6)}</p>
                </div>
                <div>
                  <span className="font-medium">Précision:</span>
                  <p>{location.accuracy ? `${location.accuracy.toFixed(2)}m` : 'N/A'}</p>
                </div>
                <div>
                  <span className="font-medium">Vitesse:</span>
                  <p>{location.speed ? `${location.speed.toFixed(2)} km/h` : 'N/A'}</p>
                </div>
              </div>
              <div className="mt-2 text-xs text-gray-500">
                Dernière mise à jour: {location.timestamp.toLocaleTimeString()}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default DriverLocationSharing;