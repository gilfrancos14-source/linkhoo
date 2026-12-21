import { MapContainer, TileLayer, Marker, Popup, LayersControl, useMap } from 'react-leaflet';
import { useEffect, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import markerIconUrl from 'leaflet/dist/images/marker-icon.png';
import markerIcon2xUrl from 'leaflet/dist/images/marker-icon-2x.png';
import markerShadowUrl from 'leaflet/dist/images/marker-shadow.png';
import GooglePropertyMap from './GooglePropertyMap';
import { getPublicMapsConfig } from '../lib/publicConfig';

const ENV_GOOGLE_BROWSER_KEY = (import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY || '').trim();

const markerIcon = new L.Icon({
  iconUrl: markerIconUrl,
  iconRetinaUrl: markerIcon2xUrl,
  shadowUrl: markerShadowUrl,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
  shadowSize: [41, 41],
});

// MapContainer est immuable après montage : on recentre via useMap
function Recenter({ lat, lng, zoom }: { lat: number; lng: number; zoom: number }) {
  const map = useMap();
  useEffect(() => {
    map.setView([lat, lng], zoom);
  }, [map, lat, lng, zoom]);
  return null;
}

interface PropertyMapProps {
  lat: number;
  lng: number;
  mapsUrl?: string | null;
  height?: number;
  interactive?: boolean;
  zoom?: number;
  showMarker?: boolean;
  onMapClick?: (lat: number, lng: number) => void;
}

function LeafletFallback({
  lat,
  lng,
  mapsUrl,
  height = 250,
  interactive = false,
  zoom = 17,
  showMarker = true,
  onMapClick,
}: PropertyMapProps) {
  const googleUrl = mapsUrl || `https://www.google.com/maps?q=${lat},${lng}`;

  return (
    <div className="property-map" style={{ height }}>
      <MapContainer
        center={[lat, lng]}
        zoom={zoom}
        style={{ height: '100%', width: '100%' }}
        zoomControl={interactive}
        dragging={interactive}
        touchZoom={interactive}
        doubleClickZoom={interactive}
        scrollWheelZoom={false}
        {...(onMapClick
          ? {
              eventHandlers: {
                click: (e: L.LeafletMouseEvent) => {
                  onMapClick(e.latlng.lat, e.latlng.lng);
                },
              },
            }
          : {})}
      >
        {onMapClick && <Recenter lat={lat} lng={lng} zoom={zoom} />}
        <LayersControl position="topright">
          <LayersControl.BaseLayer checked name="Plan">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer name="Satellite">
            <TileLayer
              attribution="&copy; Esri, Maxar, Earthstar Geographics"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              maxNativeZoom={19}
              maxZoom={20}
            />
          </LayersControl.BaseLayer>
        </LayersControl>
        {showMarker && (
          <Marker position={[lat, lng]} icon={markerIcon}>
            {interactive && (
              <Popup>
                <a href={googleUrl} target="_blank" rel="noopener noreferrer">
                  Ouvrir dans Google Maps
                </a>
              </Popup>
            )}
          </Marker>
        )}
      </MapContainer>
    </div>
  );
}

export default function PropertyMap(props: PropertyMapProps) {
  const [runtimeKey, setRuntimeKey] = useState<string>(ENV_GOOGLE_BROWSER_KEY);
  const [loaded, setLoaded] = useState<boolean>(Boolean(ENV_GOOGLE_BROWSER_KEY));

  useEffect(() => {
    if (ENV_GOOGLE_BROWSER_KEY) return;
    let cancelled = false;
    void getPublicMapsConfig().then((cfg) => {
      if (cancelled) return;
      setRuntimeKey(cfg.browserApiKey || '');
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Google Maps est utilisé dès qu'une clé est configurée (env ou admin).
  // Sans clé, on conserve la carte Leaflet (repli).
  if (runtimeKey) {
    return <GooglePropertyMap {...props} apiKey={runtimeKey} />;
  }

  // Pendant le chargement de la config publique, on affiche Leaflet (repli neutre).
  if (!loaded) {
    return <LeafletFallback {...props} />;
  }

  return <LeafletFallback {...props} />;
}
