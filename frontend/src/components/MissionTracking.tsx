import React, { useState, useEffect } from 'react';
import { Clock, MapPin, Navigation, Car, Phone } from 'lucide-react';
import DriverTrackingMap from './DriverTrackingMap';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';

interface Mission {
  id: string;
  status: 'pending' | 'accepted' | 'in_progress' | 'completed';
  pickupAddress: string;
  destinationAddress: string;
  price: number;
  pickupTime: string;
  clientPhoneNumber: string;
  driver?: {
    id: string;
    firstName: string;
    lastName: string;
    vehicle: {
      brand: string;
      model: string;
      licensePlate: string;
      color?: string;
    };
  };
}

interface MissionTrackingProps {
  missionId: string;
  clientId: string;
}

const MissionTracking: React.FC<MissionTrackingProps> = ({ missionId, clientId }) => {
  const [mission, setMission] = useState<Mission | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [timeRemaining, setTimeRemaining] = useState<string>('');

  useEffect(() => {
    fetchMissionDetails();
    
    // Set up interval to update time remaining
    const interval = setInterval(() => {
      if (mission?.status === 'pending' && mission.pickupTime) {
        updateTimeRemaining(mission.pickupTime);
      }
    }, 60000); // Update every minute
    
    return () => clearInterval(interval);
  }, [missionId]);

  const fetchMissionDetails = async () => {
    try {
      setIsLoading(true);
      setError(null);
      
      const response = await fetch(`/api/taxi-bookings/client-missions?clientId=${clientId}`);
      if (!response.ok) {
        throw new Error('Failed to fetch mission details');
      }
      
      const missions = await response.json();
      const missionData = missions.missions.find((m: Mission) => m.id === missionId);
      
      if (!missionData) {
        throw new Error('Mission not found');
      }
      
      setMission(missionData);
      updateTimeRemaining(missionData.pickupTime);
    } catch (err) {
      console.error('Error fetching mission details:', err);
      setError('Failed to load mission details');
    } finally {
      setIsLoading(false);
    }
  };

  const updateTimeRemaining = (pickupTime: string) => {
    const pickupDate = new Date(pickupTime);
    const now = new Date();
    const diff = pickupDate.getTime() - now.getTime();
    
    if (diff <= 0) {
      setTimeRemaining('Le chauffeur est en route');
      return;
    }
    
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
    
    if (hours > 0) {
      setTimeRemaining(`Dans ${hours}h ${minutes}m`);
    } else {
      setTimeRemaining(`Dans ${minutes}m`);
    }
  };

  const handleCallDriver = () => {
    if (mission?.clientPhoneNumber) {
      window.open(`tel:${mission.clientPhoneNumber}`, '_blank');
    }
  };

  const handleAction = async (action: 'pickup_client' | 'go_to_destination') => {
    try {
      const response = await fetch(`/api/taxi-bookings/missions/${missionId}/action`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          action,
          driverId: mission?.driver?.id
        }),
      });
      
      if (!response.ok) {
        throw new Error('Failed to update mission status');
      }
      
      // Refresh mission details
      fetchMissionDetails();
    } catch (err) {
      console.error('Error updating mission:', err);
      setError('Failed to update mission status');
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'pending':
        return 'bg-yellow-100 text-yellow-800';
      case 'accepted':
        return 'bg-blue-100 text-blue-800';
      case 'in_progress':
        return 'bg-green-100 text-green-800';
      case 'completed':
        return 'bg-gray-100 text-gray-800';
      default:
        return 'bg-gray-100 text-gray-800';
    }
  };

  const getStatusText = (status: string) => {
    switch (status) {
      case 'pending':
        return 'En attente';
      case 'accepted':
        return 'Acceptée';
      case 'in_progress':
        return 'En cours';
      case 'completed':
        return 'Terminée';
      default:
        return status;
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Chargement des détails de la mission...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-center">
          <p className="text-red-600">{error}</p>
          <Button onClick={fetchMissionDetails} className="mt-4">
            Réessayer
          </Button>
        </div>
      </div>
    );
  }

  if (!mission) {
    return (
      <div className="flex items-center justify-center h-96">
        <p className="text-gray-600">Mission non trouvée</p>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto p-4 space-y-6">
      {/* Mission Header */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Car className="h-5 w-5" />
                Mission de taxi
              </CardTitle>
              <CardDescription>
                {getStatusText(mission.status)}
              </CardDescription>
            </div>
            <div className={`px-3 py-1 rounded-full text-sm font-medium ${getStatusColor(mission.status)}`}>
              {getStatusText(mission.status)}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm">
                <MapPin className="h-4 w-4 text-blue-600" />
                <span className="font-medium">Départ:</span>
                <span>{mission.pickupAddress}</span>
              </div>
              <div className="flex items-center gap-2 text-sm">
                <MapPin className="h-4 w-4 text-red-600" />
                <span className="font-medium">Destination:</span>
                <span>{mission.destinationAddress}</span>
              </div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm">
                <Clock className="h-4 w-4 text-green-600" />
                <span className="font-medium">Heure de départ:</span>
                <span>{new Date(mission.pickupTime).toLocaleString()}</span>
              </div>
              <div className="flex items-center gap-2 text-sm">
                <span className="font-medium">Prix:</span>
                <span className="text-lg font-bold text-green-600">{mission.price} XOF</span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Driver Information */}
      {mission.driver && (
        <Card>
          <CardHeader>
            <CardTitle>Informations du chauffeur</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 bg-gray-200 rounded-full flex items-center justify-center">
                  <span className="text-xl font-bold">
                    {mission.driver.firstName.charAt(0)}{mission.driver.lastName.charAt(0)}
                  </span>
                </div>
                <div>
                  <h3 className="font-semibold">
                    {mission.driver.firstName} {mission.driver.lastName}
                  </h3>
                  <p className="text-sm text-gray-600">
                    {mission.driver.vehicle.brand} {mission.driver.vehicle.model}
                  </p>
                  <p className="text-sm text-gray-600">
                    Plaque: {mission.driver.vehicle.licensePlate}
                  </p>
                </div>
              </div>
              <Button
                onClick={handleCallDriver}
                variant="outline"
                className="flex items-center gap-2"
              >
                <Phone className="h-4 w-4" />
                Appeler
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Tracking Map */}
      <Card>
        <CardHeader>
          <CardTitle>Suivi en temps réel</CardTitle>
          <CardDescription>
            Suivez la position de votre chauffeur en temps réel
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DriverTrackingMap
            driverId={mission.driver?.id}
            clientId={clientId}
            missionId={missionId}
            height="500px"
          />
        </CardContent>
      </Card>

      {/* Action Buttons */}
      {mission.status === 'in_progress' && mission.driver && (
        <div className="flex gap-4">
          <Button
            onClick={() => handleAction('pickup_client')}
            className="flex-1 flex items-center gap-2"
            size="lg"
          >
            <Navigation className="h-5 w-5" />
            Récupérer le client
          </Button>
          <Button
            onClick={() => handleAction('go_to_destination')}
            variant="outline"
            className="flex-1 flex items-center gap-2"
            size="lg"
          >
            <MapPin className="h-5 w-5" />
            Aller vers la destination
          </Button>
        </div>
      )}

      {/* Time Remaining */}
      {mission.status === 'pending' && (
        <div className="text-center p-4 bg-blue-50 rounded-lg">
          <Clock className="h-6 w-6 mx-auto text-blue-600 mb-2" />
          <p className="text-blue-800 font-medium">{timeRemaining}</p>
          <p className="text-sm text-blue-600 mt-1">
            Le chauffeur est en route pour vous récupérer
          </p>
        </div>
      )}
    </div>
  );
};

export default MissionTracking;