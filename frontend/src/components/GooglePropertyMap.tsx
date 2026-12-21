import { useEffect, useRef, useState } from 'react';

/**
 * Carte Google Maps (JavaScript API) pour le back-office.
 * La clé est fournie par l'admin (config publique) ou par VITE_GOOGLE_MAPS_BROWSER_KEY.
 */

type GoogleMaps = any;

let loader: Promise<GoogleMaps> | null = null;
let loadedKey = '';

function loadGoogleMaps(apiKey: string): Promise<GoogleMaps> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if ((window as any).google?.maps) return Promise.resolve((window as any).google.maps);
  if (!apiKey) return Promise.reject(new Error('Clé Google Maps manquante'));
  if (loader && loadedKey === apiKey) return loader;
  loadedKey = apiKey;
  loader = new Promise<GoogleMaps>((resolve, reject) => {
    const script = document.createElement('script');
    const params = new URLSearchParams({ key: apiKey, v: 'weekly', language: 'fr' });
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      const maps = (window as any).google?.maps;
      if (maps) resolve(maps);
      else reject(new Error('Google Maps non disponible'));
    };
    script.onerror = () => reject(new Error('Chargement Google Maps impossible'));
    document.head.appendChild(script);
  }).catch((err) => {
    loader = null; // permet une nouvelle tentative
    throw err;
  });
  return loader;
}

interface GooglePropertyMapProps {
  lat: number;
  lng: number;
  mapsUrl?: string | null;
  height?: number;
  interactive?: boolean;
  zoom?: number;
  showMarker?: boolean;
  onMapClick?: (lat: number, lng: number) => void;
  apiKey: string;
}

export default function GooglePropertyMap({
  lat,
  lng,
  mapsUrl,
  height = 250,
  interactive = false,
  zoom = 17,
  showMarker = true,
  onMapClick,
  apiKey,
}: GooglePropertyMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const infoRef = useRef<any>(null);
  const clickListenerRef = useRef<any>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadGoogleMaps(apiKey)
      .then((maps) => {
        if (cancelled || !containerRef.current || mapRef.current) return;
        const center = { lat, lng };
        const map = new maps.Map(containerRef.current, {
          center,
          zoom,
          disableDefaultUI: true,
          zoomControl: interactive,
          gestureHandling: interactive ? 'greedy' : 'none',
          draggable: interactive,
          scrollwheel: interactive,
          clickableIcons: false,
          mapTypeId: maps.MapTypeId.ROADMAP,
        });
        mapRef.current = map;
        infoRef.current = new maps.InfoWindow();
        if (showMarker) {
          markerRef.current = new maps.Marker({ position: center, map, draggable: false });
          markerRef.current.addListener('click', () => {
            const url = mapsUrl || `https://www.google.com/maps?q=${lat},${lng}`;
            infoRef.current.setContent(
              `<a href="${url}" target="_blank" rel="noopener noreferrer">Ouvrir dans Google Maps</a>`,
            );
            infoRef.current.open(map, markerRef.current);
          });
        }
        if (onMapClick) {
          clickListenerRef.current = map.addListener('click', (event: any) => {
            const clickedLat = Number(event?.latLng?.lat());
            const clickedLng = Number(event?.latLng?.lng());
            if (Number.isFinite(clickedLat) && Number.isFinite(clickedLng)) {
              onMapClick(clickedLat, clickedLng);
            }
          });
        }
      })
      .catch(() => { if (!cancelled) setError(true); });
    return () => {
      cancelled = true;
      if (clickListenerRef.current) {
        try { (window as any).google.maps.event.removeListener(clickListenerRef.current); } catch { /* ignore */ }
        clickListenerRef.current = null;
      }
      if (infoRef.current) { try { infoRef.current.close(); } catch { /* ignore */ } }
      if (markerRef.current) { try { markerRef.current.setMap(null); } catch { /* ignore */ } }
      markerRef.current = null;
      infoRef.current = null;
      mapRef.current = null;
    };
    // La carte est créée une seule fois ; les mises à jour de position sont ci-dessous.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const maps = (window as any).google?.maps;
    if (!map || !maps || !Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const center = { lat, lng };
    map.setCenter(center);
    map.setZoom(zoom);
    if (markerRef.current) markerRef.current.setPosition(center);
  }, [lat, lng, zoom]);

  return (
    <div className="property-map" style={{ height }}>
      <div ref={containerRef} style={{ height: '100%', width: '100%' }} />
      {error && (
        <div className="flex h-full w-full items-center justify-center bg-slate-100 px-4 text-center text-xs text-slate-500">
          Carte indisponible.{' '}
          <a className="ml-1 underline" href={mapsUrl || `https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noopener noreferrer">
            Ouvrir dans Google Maps
          </a>
        </div>
      )}
    </div>
  );
}
