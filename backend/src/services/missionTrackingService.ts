import { pool } from '../db/pool';
import type { LatLng, RouteResult } from './routing/types';
import { getConfiguredRoutingProviders } from './routing/providerSelection';
import { isQuotaOrRateLimitError, recordRoutingMetric } from './routing/metrics';

export interface DriverLocationInput {
  lat: number;
  lng: number;
  accuracy?: number;
  speed?: number;
  heading?: number;
  timestamp?: string | Date;
}

export interface NormalizedLocationPoint {
  lat: number;
  lng: number;
  accuracyM: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  capturedAt: Date;
}

export interface MissionTrackingSnapshot {
  missionId: string;
  status: string;
  driverId: string | null;
  market: string | null;
  pickup: LatLng | null;
  destination: LatLng | null;
  driverLocation: (NormalizedLocationPoint & { isStale: boolean; ageSeconds: number | null; lowAccuracy: boolean }) | null;
  route: {
    provider: string | null;
    polyline: string | null;
    distanceMeters: number | null;
    durationSeconds: number | null;
    steps: any[];
    updatedAt: string | null;
  };
  eta: {
    seconds: number | null;
    etaAt: string | null;
    remainingDistanceMeters: number | null;
    // 'osrm' reste accepté pour les missions historiques ; les nouvelles écritures utilisent 'google' ou 'ors'.
    source: 'google' | 'ors' | 'osrm' | 'estimated' | 'none';
  };
}

const STALE_AFTER_MS = Number(process.env.TRACKING_STALE_AFTER_MS || 20000);
const ROUTE_RECOMPUTE_AFTER_MS = Number(process.env.ROUTING_RECOMPUTE_AFTER_MS || 15000);
const MAX_ACCURACY_M = Number(process.env.TRACKING_MAX_ACCURACY_M || 100);
const MAX_SPEED_MPS = Number(process.env.TRACKING_MAX_SPEED_MPS || 60); // ~216km/h

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function driverLocationAccuracyIsLow(rawAccuracy: unknown): boolean {
  return rawAccuracy != null && Number(rawAccuracy) > MAX_ACCURACY_M;
}

export function normalizeLocationInput(input: DriverLocationInput, now = new Date()): NormalizedLocationPoint {
  if (!isFiniteNumber(input.lat) || !isFiniteNumber(input.lng)) {
    throw new Error('Invalid coordinates');
  }
  if (input.lat < -90 || input.lat > 90 || input.lng < -180 || input.lng > 180) {
    throw new Error('Coordinates out of range');
  }
  const accuracyM = isFiniteNumber(input.accuracy) && input.accuracy >= 0 ? Math.min(input.accuracy, 10000) : null;
  const speedMps = isFiniteNumber(input.speed) && input.speed >= 0 ? Math.min(input.speed, MAX_SPEED_MPS * 2) : null;
  const headingDeg = isFiniteNumber(input.heading) ? ((input.heading % 360) + 360) % 360 : null;

  let capturedAt = now;
  if (input.timestamp) {
    const d = new Date(input.timestamp);
    if (!Number.isNaN(d.getTime())) {
      // reject far-future / too-old points (keep 10 min)
      const delta = Math.abs(now.getTime() - d.getTime());
      if (delta <= 10 * 60 * 1000) capturedAt = d;
    }
  }
  return { lat: input.lat, lng: input.lng, accuracyM, speedMps, headingDeg, capturedAt };
}

export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (v: number) => (v * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

function parsePoint(raw: unknown): LatLng | null {
  if (!raw) return null;
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw as any;
    const lat = Number(obj?.lat ?? obj?.latitude);
    const lng = Number(obj?.lng ?? obj?.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
    return null;
  } catch {
    return null;
  }
}

async function getMissionRow(missionId: string) {
  const r = await pool.query(
    `SELECT m.id, m.driver_id, m.client_id, m.status, m.pickup_location, m.destination_location,
            m.pickup_lat, m.pickup_lng, m.destination_lat, m.destination_lng,
            m.route_provider, m.route_polyline, m.route_distance_m, m.route_duration_s, m.route_steps, m.route_updated_at,
            m.last_driver_lat, m.last_driver_lng, m.last_driver_accuracy_m, m.last_driver_speed_mps, m.last_driver_heading_deg, m.last_driver_location_at,
            m.eta_seconds, m.eta_at, m.remaining_distance_m, m.eta_source, m.tracking_updated_at,
            COALESCE(m.market, d.market) as market
     FROM missions m
     LEFT JOIN drivers d ON d.id = m.driver_id
     WHERE m.id = $1`,
    [missionId]
  );
  return r.rows[0] ?? null;
}

function computeEtaFromFreshRoute(route: { distanceMeters: number; durationSeconds: number }, now: Date) {
  // Route was computed from current driver position to destination.
  const remainingMeters = Math.max(0, Math.round(route.distanceMeters));
  const etaSeconds = Math.max(0, Math.round(route.durationSeconds));
  const etaAt = new Date(now.getTime() + etaSeconds * 1000).toISOString();
  return { etaSeconds, etaAt, remainingMeters };
}

function estimateEtaFromExistingRoute(route: { distanceMeters: number; durationSeconds: number }, driver: LatLng, destination: LatLng, now: Date) {
  // Repli borné quand un itinéraire réel existe déjà : on interpole la part
  // restante par le ratio vol d'oiseau / distance routière totale, borné à la
  // distance routière connue (jamais de valeur supérieure à l'itinéraire).
  const total = Math.max(1, route.distanceMeters);
  const straight = haversineMeters(driver, destination);
  const remainingMeters = Math.max(0, Math.min(total, Math.round(straight)));
  const ratio = remainingMeters / total;
  const etaSeconds = Math.max(0, Math.round(route.durationSeconds * Math.max(ratio, 0)));
  const etaAt = new Date(now.getTime() + etaSeconds * 1000).toISOString();
  return { etaSeconds, etaAt, remainingMeters };
}

async function maybeRecomputeRoute(mission: any, driverPoint: NormalizedLocationPoint, now: Date): Promise<{ route: RouteResult | null; eta: { etaSeconds: number; etaAt: string; remainingMeters: number } | null; source: 'google' | 'ors' | 'estimated' | 'none' }> {
  const destination = (isFiniteNumber(mission.destination_lat) && isFiniteNumber(mission.destination_lng))
    ? { lat: Number(mission.destination_lat), lng: Number(mission.destination_lng) }
    : parsePoint(mission.destination_location);
  const pickup = (isFiniteNumber(mission.pickup_lat) && isFiniteNumber(mission.pickup_lng))
    ? { lat: Number(mission.pickup_lat), lng: Number(mission.pickup_lng) }
    : parsePoint(mission.pickup_location);

  if (!destination) return { route: null, eta: null, source: 'none' };

  // Ensure destination coords are stored for future use
  if (!(isFiniteNumber(mission.destination_lat) && isFiniteNumber(mission.destination_lng))) {
    await pool.query(`UPDATE missions SET destination_lat=$2, destination_lng=$3, updated_at=now() WHERE id=$1 AND destination_lat IS NULL`, [mission.id, destination.lat, destination.lng]).catch(() => {});
  }
  if (pickup && !(isFiniteNumber(mission.pickup_lat) && isFiniteNumber(mission.pickup_lng))) {
    await pool.query(`UPDATE missions SET pickup_lat=$2, pickup_lng=$3, updated_at=now() WHERE id=$1 AND pickup_lat IS NULL`, [mission.id, pickup.lat, pickup.lng]).catch(() => {});
  }

  const hasRoute = typeof mission.route_polyline === 'string' && mission.route_polyline.length > 0
    && mission.route_duration_s != null && mission.route_distance_m != null
    && isFiniteNumber(Number(mission.route_duration_s)) && isFiniteNumber(Number(mission.route_distance_m));
  const routeUpdatedAt = mission.route_updated_at ? new Date(mission.route_updated_at).getTime() : 0;
  const ageMs = routeUpdatedAt ? (now.getTime() - routeUpdatedAt) : Infinity;
  const shouldRecompute = !hasRoute || ageMs > ROUTE_RECOMPUTE_AFTER_MS;

  // Route encore fraîche : on conserve telles quelles la distance et l'ETA
  // routières déjà stockées (pas de réécriture haversine à chaque point GPS).
  if (!shouldRecompute) return { route: null, eta: null, source: 'none' };

  let route: RouteResult | null = null;
  const market = mission.market ?? null;
  const providers = await getConfiguredRoutingProviders(market);
  let firstFailed: 'google' | 'ors' | null = null;
  for (const provider of providers) {
    const started = Date.now();
    const source = provider.name === 'google' || provider.name === 'ors' ? provider.name : null;
    try {
      route = await provider.route({ lat: driverPoint.lat, lng: driverPoint.lng }, destination);
      if (source) {
        recordRoutingMetric({
          provider: source,
          market,
          ok: true,
          durationMs: Date.now() - started,
          fallbackFrom: firstFailed ?? undefined,
        });
      }
      break;
    } catch (error: any) {
      if (source) {
        const quotaHit = isQuotaOrRateLimitError(error);
        recordRoutingMetric({
          provider: source,
          market,
          ok: false,
          durationMs: Date.now() - started,
          error: error?.message || String(error),
          quotaHit,
        });
        if (!firstFailed) firstFailed = source;
      }
      console.warn('[tracking] route provider unavailable:', source ?? provider.name, error?.message || String(error));
    }
  }

  if (route) {
    const eta = computeEtaFromFreshRoute(route, now);
    const etaSource = route.provider === 'ors' ? 'ors' : 'google';
    await pool.query(
      `UPDATE missions
       SET route_provider=$2, route_polyline=$3, route_distance_m=$4, route_duration_s=$5, route_steps=$6::jsonb, route_updated_at=now(),
           eta_seconds=$7, eta_at=$8, remaining_distance_m=$9, eta_source=$10, tracking_updated_at=now(), updated_at=now()
       WHERE id=$1`,
      [mission.id, route.provider, route.polyline, route.distanceMeters, route.durationSeconds, JSON.stringify(route.steps || []), eta.etaSeconds, eta.etaAt, eta.remainingMeters, etaSource]
    );
    return { route, eta, source: etaSource };
  }

  // Repli borné : uniquement si une route réelle existe déjà, on interpole
  // la distance restante à partir de cette base routière (marqué 'estimated').
  if (hasRoute) {
    const existing = { distanceMeters: Number(mission.route_distance_m), durationSeconds: Number(mission.route_duration_s) };
    const eta = estimateEtaFromExistingRoute(existing, { lat: driverPoint.lat, lng: driverPoint.lng }, destination, now);
    await pool.query(
      `UPDATE missions SET eta_seconds=$2, eta_at=$3, remaining_distance_m=$4, eta_source='estimated', tracking_updated_at=now(), updated_at=now() WHERE id=$1`,
      [mission.id, eta.etaSeconds, eta.etaAt, eta.remainingMeters]
    );
    return { route: null, eta, source: 'estimated' };
  }

  // Aucune route réelle disponible : on n'invente pas d'ETA/distance en ligne
  // droite ; le suivi reste sans ETA tant qu'aucun itinéraire n'aboutit.
  return { route: null, eta: null, source: 'none' };
}

export async function ingestMissionDriverLocation(params: {
  missionId: string;
  driverId: string;
  location: DriverLocationInput;
  now?: Date;
}): Promise<MissionTrackingSnapshot> {
  const now = params.now ?? new Date();
  const point = normalizeLocationInput(params.location, now);

  const mission = await getMissionRow(params.missionId);
  if (!mission) throw new Error('Mission not found');
  if (String(mission.driver_id) !== String(params.driverId)) {
    throw new Error('Driver does not belong to this mission');
  }
  if (!['accepted', 'in_progress'].includes(String(mission.status))) {
    // still accept location but mark as not active; keeps last location fresh
  }

  // Champs de qualité : vitesse aberrante rejetée, ancien point ignoré.
  if (point.speedMps !== null && point.speedMps > MAX_SPEED_MPS) {
    throw new Error('Implausible speed');
  }
  const lastAt = mission.last_driver_location_at ? new Date(mission.last_driver_location_at).getTime() : 0;
  if (lastAt && point.capturedAt.getTime() < lastAt) {
    // Un point en retard ne doit jamais écraser une position plus récente.
    return getMissionTracking(params.missionId, now);
  }

  // Persist last driver location on mission
  await pool.query(
    `UPDATE missions
     SET last_driver_lat=$2, last_driver_lng=$3, last_driver_accuracy_m=$4, last_driver_speed_mps=$5, last_driver_heading_deg=$6,
         last_driver_location_at=$7, tracking_updated_at=now(), updated_at=now()
     WHERE id=$1`,
    [mission.id, point.lat, point.lng, point.accuracyM, point.speedMps, point.headingDeg, point.capturedAt.toISOString()]
  );

  // Persist history (best-effort, non-blocking failure)
  await pool.query(
    `INSERT INTO mission_location_points (mission_id, driver_id, lat, lng, accuracy_m, speed_mps, heading_deg, captured_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [mission.id, params.driverId, point.lat, point.lng, point.accuracyM, point.speedMps, point.headingDeg, point.capturedAt.toISOString()]
  ).catch((e) => console.warn('[tracking] history insert failed:', e.message));

  // Recompute route/ETA (throttled, fallback-safe)
  await maybeRecomputeRoute(mission, point, now).catch((e) => {
    console.warn('[tracking] route/eta compute failed:', e.message);
    return { route: null, eta: null, source: 'none' as const };
  });

  return getMissionTracking(params.missionId, now);
}

/**
 * Alimente le suivi de la mission active du chauffeur (s'il y en a une).
 * Retourne null si le chauffeur n'a ni mission `accepted` ni `in_progress`.
 */
export async function ingestActiveMissionLocation(
  driverId: string,
  location: DriverLocationInput,
): Promise<MissionTrackingSnapshot | null> {
  const active = await pool.query(
    `SELECT id FROM missions
     WHERE driver_id = $1 AND status IN ('accepted', 'in_progress')
     ORDER BY updated_at DESC NULLS LAST
     LIMIT 1`,
    [driverId],
  );
  const missionId = active.rows[0]?.id;
  if (!missionId) return null;
  return ingestMissionDriverLocation({ missionId: String(missionId), driverId, location });
}

export async function getMissionTracking(missionId: string, now = new Date()): Promise<MissionTrackingSnapshot> {
  const mission = await getMissionRow(missionId);
  if (!mission) throw new Error('Mission not found');

  const destination = (isFiniteNumber(mission.destination_lat) && isFiniteNumber(mission.destination_lng))
    ? { lat: Number(mission.destination_lat), lng: Number(mission.destination_lng) }
    : parsePoint(mission.destination_location);
  const pickup = (isFiniteNumber(mission.pickup_lat) && isFiniteNumber(mission.pickup_lng))
    ? { lat: Number(mission.pickup_lat), lng: Number(mission.pickup_lng) }
    : parsePoint(mission.pickup_location);

  let driverLocation: MissionTrackingSnapshot['driverLocation'] = null;
  if (isFiniteNumber(mission.last_driver_lat) && isFiniteNumber(mission.last_driver_lng)) {
    const capturedAt = mission.last_driver_location_at ? new Date(mission.last_driver_location_at) : null;
    const ageSeconds = capturedAt ? Math.max(0, Math.round((now.getTime() - capturedAt.getTime()) / 1000)) : null;
    driverLocation = {
      lat: Number(mission.last_driver_lat),
      lng: Number(mission.last_driver_lng),
      accuracyM: mission.last_driver_accuracy_m == null ? null : Number(mission.last_driver_accuracy_m),
      speedMps: mission.last_driver_speed_mps == null ? null : Number(mission.last_driver_speed_mps),
      headingDeg: mission.last_driver_heading_deg == null ? null : Number(mission.last_driver_heading_deg),
      capturedAt: capturedAt ?? now,
      ageSeconds,
      isStale: ageSeconds == null ? true : ageSeconds * 1000 > STALE_AFTER_MS,
      lowAccuracy: driverLocationAccuracyIsLow(mission.last_driver_accuracy_m),
    };
  }

  let steps: any[] = [];
  if (mission.route_steps) {
    try { steps = typeof mission.route_steps === 'string' ? JSON.parse(mission.route_steps) : mission.route_steps; } catch { steps = []; }
    if (!Array.isArray(steps)) steps = [];
  }

  const etaSeconds = mission.eta_seconds == null ? null : Number(mission.eta_seconds);
  const remainingDistanceMeters = mission.remaining_distance_m == null ? null : Number(mission.remaining_distance_m);
  const etaAt = mission.eta_at ? new Date(mission.eta_at).toISOString() : null;
  const hasRoute = !!mission.route_polyline;

  return {
    missionId: String(mission.id),
    status: String(mission.status),
    driverId: mission.driver_id ?? null,
    market: mission.market ?? null,
    pickup,
    destination,
    driverLocation,
    route: {
      provider: mission.route_provider ?? (hasRoute ? 'google' : null),
      polyline: mission.route_polyline ?? null,
      distanceMeters: mission.route_distance_m == null ? null : Number(mission.route_distance_m),
      durationSeconds: mission.route_duration_s == null ? null : Number(mission.route_duration_s),
      steps,
      updatedAt: mission.route_updated_at ? new Date(mission.route_updated_at).toISOString() : null,
    },
    eta: {
      seconds: etaSeconds,
      etaAt,
      remainingDistanceMeters,
      source: mission.eta_source === 'google' || mission.eta_source === 'ors' || mission.eta_source === 'osrm' || mission.eta_source === 'estimated'
        ? mission.eta_source
        : (etaSeconds != null ? 'estimated' : 'none'),
    },
  };
}
