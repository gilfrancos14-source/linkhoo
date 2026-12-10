import { useState, useEffect, useRef, useCallback } from 'react';

export interface LocationData {
  latitude: number;
  longitude: number;
  timestamp: Date;
  accuracy?: number;
  speed?: number;
}

export interface UseLocationTrackingOptions {
  enableHighAccuracy?: boolean;
  timeout?: number;
  maximumAge?: number;
  watchPosition?: boolean;
}

export const useLocationTracking = (options: UseLocationTrackingOptions = {}) => {
  const [location, setLocation] = useState<LocationData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSupported, setIsSupported] = useState(true);
  const [isWatching, setIsWatching] = useState(false);
  const watchIdRef = useRef<number | null>(null);
  const optionsRef = useRef(options);

  useEffect(() => {
    optionsRef.current = options;
  }, [options]);

  const updateLocation = useCallback(
    (position: GeolocationPosition) => {
      const locationData: LocationData = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        timestamp: new Date(),
        accuracy: position.coords.accuracy ?? undefined,
        speed: position.coords.speed ?? undefined,
      };

      setLocation(locationData);
      setError(null);
    },
    []
  );

  const handleError = useCallback(
    (error: GeolocationPositionError) => {
      let errorMessage = 'Failed to get location';
      
      switch (error.code) {
        case error.PERMISSION_DENIED:
          errorMessage = 'Location permission denied';
          break;
        case error.POSITION_UNAVAILABLE:
          errorMessage = 'Location information is unavailable';
          break;
        case error.TIMEOUT:
          errorMessage = 'Location request timed out';
          break;
        default:
          errorMessage = 'An unknown error occurred';
          break;
      }

      setError(errorMessage);
      setLocation(null);
    },
    []
  );

  const getCurrentPosition = useCallback(() => {
    if (!navigator.geolocation) {
      setIsSupported(false);
      setError('Geolocation is not supported by this browser');
      return;
    }

    const { enableHighAccuracy = true, timeout = 5000, maximumAge = 0 } = optionsRef.current;

    navigator.geolocation.getCurrentPosition(
      updateLocation,
      handleError,
      { enableHighAccuracy, timeout, maximumAge }
    );
  }, [updateLocation, handleError]);

  const watchPosition = useCallback(() => {
    if (!navigator.geolocation) {
      setIsSupported(false);
      setError('Geolocation is not supported by this browser');
      return;
    }

    if (isWatching) return;

    const { enableHighAccuracy = true, timeout = 5000, maximumAge = 0 } = optionsRef.current;

    watchIdRef.current = navigator.geolocation.watchPosition(
      updateLocation,
      handleError,
      { enableHighAccuracy, timeout, maximumAge }
    );

    setIsWatching(true);
  }, [updateLocation, handleError, isWatching]);

  const clearWatch = useCallback(() => {
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setIsWatching(false);
  }, []);

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  return {
    location,
    error,
    isSupported,
    isWatching,
    getCurrentPosition,
    watchPosition,
    clearWatch,
  };
};

export default useLocationTracking;