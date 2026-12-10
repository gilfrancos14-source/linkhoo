import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import MissionTracking from '../../components/MissionTracking';
import { useAuth, useUser } from '@clerk/clerk-react';

const MissionTrackingPage: React.FC = () => {
  const { missionId } = useParams<{ missionId: string }>();
  const { isSignedIn } = useAuth();
  const { user } = useUser();
  const [clientId, setClientId] = useState<string>('');

  useEffect(() => {
    if (isSignedIn && user) {
      // In a real app, you would fetch the client ID from your backend
      // using the user's email or clerk user ID
      setClientId(user.id || 'client-id-placeholder');
    }
  }, [isSignedIn, user]);

  if (!isSignedIn) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <h1 className="text-2xl font-bold mb-4">Veuillez vous connecter</h1>
          <p className="text-gray-600">Vous devez être connecté pour suivre votre mission</p>
        </div>
      </div>
    );
  }

  if (!clientId) {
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
        <h1 className="text-3xl font-bold text-center mb-8">Suivi de votre mission</h1>
        <MissionTracking missionId={missionId || ''} clientId={clientId} />
      </div>
    </div>
  );
};

export default MissionTrackingPage;