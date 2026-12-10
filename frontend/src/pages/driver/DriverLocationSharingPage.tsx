import React, { useEffect, useState } from 'react';
import { useAuth, useUser } from '@clerk/clerk-react';
import DriverLocationSharing from '../../components/DriverLocationSharing';

const DriverLocationSharingPage: React.FC = () => {
  const { isSignedIn } = useAuth();
  const { user } = useUser();
  const [driverId, setDriverId] = useState<string>('');

  useEffect(() => {
    if (isSignedIn && user) {
      // In a real app, you would fetch the driver ID from your backend
      // using the user's email or clerk user ID
      setDriverId(user.id || 'driver-id-placeholder');
    }
  }, [isSignedIn, user]);

  if (!isSignedIn) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <h1 className="text-2xl font-bold mb-4">Veuillez vous connecter</h1>
          <p className="text-gray-600">Vous devez être connecté pour partager votre position</p>
        </div>
      </div>
    );
  }

  if (!driverId) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="mt-4 text-gray-600">Chargement...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8">
      <div className="container mx-auto px-4">
        <h1 className="text-3xl font-bold text-center mb-8">Partage de position</h1>
        <DriverLocationSharing driverId={driverId} />
      </div>
    </div>
  );
};

export default DriverLocationSharingPage;