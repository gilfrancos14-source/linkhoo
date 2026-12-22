import { Router, type Request, type Response } from 'express';
import { query } from 'express-validator';
import { validateRequest } from '../utils/validateRequest';
import { createClientLimiter } from '../utils/rateLimiters';
import { getGoogleMapsApiKey, getResolvedOpenRouteServiceConfig } from '../config/distanceProvider';
import { googleReverseGeocode } from '../services/googleGeocoding';
import { orsGeocodeSearch, orsReverseGeocode } from '../services/orsGeocoding';

const router = Router();
const geocodeLimiter = createClientLimiter({ prefix: 'geocode', limit: 30 });

type NominatimItem = { display_name?: string; lat?: string; lon?: string };
type PhotonItem = { properties?: { name?: string; city?: string; country?: string; state?: string; street?: string; housenumber?: string }; geometry?: { coordinates?: [number, number] } };
type GoogleGeocodeItem = { formatted_address?: string; geometry?: { location?: { lat?: number; lng?: number } } };

function normalizeLabel(parts: Array<string | undefined>) {
  return parts.map((p) => (p || '').trim()).filter(Boolean).join(', ');
}

router.get(
  '/search',
  geocodeLimiter,
  [
    query('q').isString().trim().isLength({ min: 3, max: 120 }).withMessage('Query is required'),
    query('limit').optional().isInt({ min: 1, max: 8 }).toInt(),
    query('countrycodes').optional().isString().trim().isLength({ min: 2, max: 20 }),
    validateRequest,
  ],
  async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q || '').trim();
      const limit = Math.min(Math.max(Number(req.query.limit || 5), 1), 8);
      const countrycodes = String(req.query.countrycodes || '').trim().toLowerCase();
      const googleKey = await getGoogleMapsApiKey();
      const orsCfg = await getResolvedOpenRouteServiceConfig().catch(() => null);
      const AFRICAN_CC = new Set(['ci','bj','sn','tg','cm','bf','cg','ga','gn','ml','ne','cd']);
      const cc = countrycodes.split(',')[0]?.trim().toLowerCase() || '';
      const isAfrican = !cc || AFRICAN_CC.has(cc);
      const orsPrimary = !!orsCfg?.enabled && orsCfg.mode === 'primary_africa' && isAfrican && !!orsCfg.apiKey;
      const orsFallback = !!orsCfg?.enabled && orsCfg.mode !== 'off' && !!orsCfg.apiKey && !orsPrimary;

      if (orsPrimary) {
        const orsResults = await orsGeocodeSearch(q, { countryCode: cc || null, limit });
        if (orsResults.length > 0) return res.json({ results: orsResults.slice(0, limit), provider: 'ors' });
      }

      if (googleKey) {
        const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
        url.searchParams.set('address', q);
        url.searchParams.set('key', googleKey);
        if (countrycodes) url.searchParams.set('components', `country:${countrycodes.split(',')[0]}`);
        const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
        if (response.ok) {
          const data = (await response.json()) as { status?: string; results?: GoogleGeocodeItem[] };
          if (!data.status || ['OK', 'ZERO_RESULTS'].includes(data.status)) {
            const results = (data.results || [])
              .map((item) => {
                const lat = Number(item.geometry?.location?.lat);
                const lng = Number(item.geometry?.location?.lng);
                const label = item.formatted_address;
                if (!Number.isFinite(lat) || !Number.isFinite(lng) || !label) return null;
                return { label, lat, lng };
              })
              .filter((v): v is { label: string; lat: number; lng: number } => Boolean(v))
              .slice(0, limit);
            if (results.length > 0) return res.json({ results, provider: 'google' });
          }
        }
        // Google indisponible/erreur -> fallback ORS/OSM
      }

      if (orsFallback) {
        const orsResults = await orsGeocodeSearch(q, { countryCode: cc || null, limit });
        if (orsResults.length > 0) return res.json({ results: orsResults.slice(0, limit), provider: 'ors' });
      }

      // Open-source/free: Photon (OSM) first, then Nominatim fallback.
      const photonUrl = new URL('https://photon.komoot.io/api/');
      photonUrl.searchParams.set('q', q);
      photonUrl.searchParams.set('limit', String(limit));
      photonUrl.searchParams.set('lang', 'fr');
      const photonRes = await fetch(photonUrl.toString(), { headers: { Accept: 'application/json' } });
      let results: Array<{ label: string; lat: number; lng: number }> = [];
      if (photonRes.ok) {
        const data = (await photonRes.json()) as { features?: PhotonItem[] };
        results = (data.features || [])
          .map((f) => {
            const coords = f.geometry?.coordinates;
            const lng = Number(coords?.[0]);
            const lat = Number(coords?.[1]);
            const p = f.properties || {};
            const label = normalizeLabel([p.name, p.housenumber && p.street ? `${p.housenumber} ${p.street}` : p.street, p.city, p.state, p.country]);
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || !label) return null;
            return { label, lat, lng };
          })
          .filter((v): v is { label: string; lat: number; lng: number } => Boolean(v));
      }

      if (results.length < limit) {
        const url = new URL('https://nominatim.openstreetmap.org/search');
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('q', q);
        url.searchParams.set('limit', String(limit));
        url.searchParams.set('addressdetails', '0');
        if (countrycodes) url.searchParams.set('countrycodes', countrycodes);
        const response = await fetch(url.toString(), {
          headers: { Accept: 'application/json', 'User-Agent': 'Ilehya/1.0 (taxi-booking geocoding)' },
        });
        if (response.ok) {
          const data = (await response.json()) as NominatimItem[];
          const nominatim = (Array.isArray(data) ? data : [])
            .map((item) => {
              const lat = Number(item.lat);
              const lng = Number(item.lon);
              if (!Number.isFinite(lat) || !Number.isFinite(lng) || !item.display_name) return null;
              return { label: item.display_name, lat, lng };
            })
            .filter((v): v is { label: string; lat: number; lng: number } => Boolean(v));
          const seen = new Set(results.map((r) => `${r.label}|${r.lat.toFixed(5)}|${r.lng.toFixed(5)}`));
          for (const r of nominatim) {
            const k = `${r.label}|${r.lat.toFixed(5)}|${r.lng.toFixed(5)}`;
            if (seen.has(k)) continue;
            results.push(r);
            seen.add(k);
            if (results.length >= limit) break;
          }
        }
      }

      return res.json({ results: results.slice(0, limit), provider: results.length > 0 ? 'osm' : 'none' });
    } catch (error) {
      console.error('Geocode search error:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },
);


function extractCoordsFromUrl(raw: string): { lat: number; lng: number } | null {
  try {
    const url = new URL(raw);
    const patterns = [
      /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
      /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    ];
    for (const re of patterns) {
      const m = raw.match(re);
      if (m) {
        const lat = Number(m[1]); const lng = Number(m[2]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
      }
    }
    for (const key of ['q', 'query', 'll', 'center', 'saddr', 'daddr']) {
      const v = url.searchParams.get(key);
      if (!v) continue;
      const m = v.match(/(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
      if (m) {
        const lat = Number(m[1]); const lng = Number(m[2]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
      }
    }
    return null;
  } catch {
    return null;
  }
}

router.get(
  '/resolve-map-link',
  geocodeLimiter,
  [query('url').isString().trim().isLength({ min: 10, max: 2000 }).withMessage('URL is required'), validateRequest],
  async (req: Request, res: Response) => {
    try {
      const input = String(req.query.url || '').trim();
      let finalUrl = input;
      // Resolve short links (maps.app.goo.gl / goo.gl/maps)
      if (/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl)\//i.test(input)) {
        const r = await fetch(input, { redirect: 'follow', headers: { Accept: 'text/html' } });
        finalUrl = r.url || input;
      }
      const coords = extractCoordsFromUrl(finalUrl) || extractCoordsFromUrl(input);
      if (!coords) return res.status(400).json({ error: 'Impossible de trouver les coordonnées dans ce lien.' });

      // Prefer place name from Google Maps URL path (/place/<name>/...)
      let label = '';
      try {
        const u = new URL(finalUrl);
        const m = u.pathname.match(/\/place\/([^/]+)/);
        if (m && m[1]) {
          const name = decodeURIComponent(m[1].replace(/\+/g, ' ')).trim();
          if (name && !/^[-\d.,\s]+$/.test(name)) label = name;
        }
      } catch { /* ignore */ }

      // Reverse geocode: ORS (si primaire/fallback configur?) / Google / Nominatim.
      const orsCfg = await getResolvedOpenRouteServiceConfig().catch(() => null);
      const orsEnabled = !!orsCfg?.enabled && orsCfg.mode !== 'off' && !!orsCfg.apiKey;
      let reverseName = '';
      if (orsEnabled && orsCfg?.mode === 'primary_africa') {
        reverseName = (await orsReverseGeocode(coords.lat, coords.lng)) || '';
      }
      if (!reverseName) {
        reverseName = (await googleReverseGeocode(coords.lat, coords.lng)) || '';
      }
      if (!reverseName && orsEnabled) {
        reverseName = (await orsReverseGeocode(coords.lat, coords.lng)) || '';
      }
      if (!reverseName) {
        try {
          const rev = new URL('https://nominatim.openstreetmap.org/reverse');
          rev.searchParams.set('format', 'jsonv2');
          rev.searchParams.set('lat', String(coords.lat));
          rev.searchParams.set('lon', String(coords.lng));
          const rr = await fetch(rev.toString(), { headers: { Accept: 'application/json', 'User-Agent': 'Ilehya/1.0 (taxi-booking geocoding)' } });
          if (rr.ok) {
            const data = await rr.json() as { display_name?: string; name?: string };
            reverseName = data.display_name || data.name || '';
          }
        } catch { /* keep fallback */ }
      }
      if (reverseName) label = label ? `${label} (${reverseName})` : reverseName;

      if (!label) label = `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`;

      return res.json({ result: { label, lat: coords.lat, lng: coords.lng } });
    } catch (error) {
      console.error('Resolve map link error:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },
);

export default router;
