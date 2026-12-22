import { pool } from '../db/pool';
import { orsMatrix } from './orsMatrix';
import { isValidLatLng, parseDriverLocation } from './taxiPricing';
import type { LatLng } from './routing/types';

export interface ReplacementDriverCandidate {
  vehicle_id: string;
  driver_id: string;
  device_token?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  brand?: string | null;
  model?: string | null;
  license_plate?: string | null;
  last_location?: unknown;
}

/** Libellé lisible du chauffeur de remplacement : « Awa Traoré — Toyota Corolla (AB-123-CD) ». */
export function formatReplacementDriverLabel(
  candidate: Pick<
    ReplacementDriverCandidate,
    'first_name' | 'last_name' | 'brand' | 'model' | 'license_plate'
  >,
): string {
  const name = [candidate.first_name, candidate.last_name]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' ');
  const vehicle = [candidate.brand, candidate.model]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(' ');
  const plate = String(candidate.license_plate ?? '').trim();
  const vehicleLabel = [vehicle, plate ? `(${plate})` : ''].filter(Boolean).join(' ');
  return [name || 'Nouveau chauffeur', vehicleLabel].filter(Boolean).join(' — ');
}

function parsePickupCoords(lat: unknown, lng: unknown): LatLng | null {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
  const latN = Number(lat);
  const lngN = Number(lng);
  if (!Number.isFinite(latN) || !Number.isFinite(lngN)) return null;
  const point = { lat: latN, lng: lngN };
  return isValidLatLng(point) ? point : null;
}

/**
 * Choisit le chauffeur de remplacement après un refus / annulation.
 *
 * Les candidats éligibles sont triés par ETA d'approche (durée routière réelle)
 * via `orsMatrix` quand ORS est disponible. Si Matrix échoue ou si aucun
 * candidat n'a de position exploitable, on retombe sur l'ordre déterministe
 * de la requête (chauffeurs localisés d'abord, activité la plus récente).
 */
export async function findReplacementDriver(params: {
  missionId: string;
  excludeDriverId?: string | null;
  market: string;
  pickupLat?: unknown;
  pickupLng?: unknown;
}): Promise<ReplacementDriverCandidate | null> {
  const result = await pool.query(
    `SELECT v.id AS vehicle_id, d.id AS driver_id, d.device_token,
            d.first_name, d.last_name, v.brand, v.model, v.license_plate,
            d.last_location
     FROM vehicles v
     JOIN drivers d ON d.id = v.driver_id
     WHERE v.is_active = true
       AND d.status = 'active'
       AND COALESCE(d.is_available, true) = true
       AND ($2::text IS NULL OR d.id::text <> $2::text)
       AND NOT EXISTS (
         SELECT 1 FROM missions m
          WHERE m.driver_id = d.id
            AND m.id <> $1
            AND m.status IN ('pending', 'accepted', 'in_progress')
       )
       AND NOT (d.id::text = ANY(COALESCE((SELECT declined_driver_ids FROM missions WHERE id = $1), '{}')))
       AND UPPER(COALESCE(d.market, 'CI')) = $3
     ORDER BY (CASE WHEN d.last_location IS NULL THEN 1 ELSE 0 END) ASC, d.updated_at DESC NULLS LAST
     LIMIT 50`,
    [params.missionId, params.excludeDriverId ?? null, params.market],
  );
  const candidates = result.rows as ReplacementDriverCandidate[];
  if (candidates.length === 0) return null;

  const located = candidates
    .map((candidate, index) => ({ index, location: parseDriverLocation(candidate.last_location) }))
    .filter((entry): entry is { index: number; location: LatLng } => Boolean(entry.location));

  const fallback = located.length > 0 ? candidates[located[0].index] : candidates[0];
  if (located.length < 2) return fallback;

  const pickup = parsePickupCoords(params.pickupLat, params.pickupLng);
  if (!pickup) return fallback;

  const matrix = await orsMatrix(
    [pickup, ...located.map((entry) => entry.location)],
    {
      sources: located.map((_, i) => i + 1),
      destinations: [0],
      market: params.market,
    },
  );
  if (!matrix) return fallback;

  let bestIndex: number | null = null;
  let bestDuration = Infinity;
  located.forEach((entry, i) => {
    const duration = matrix.durationsSeconds[i]?.[0];
    if (duration === null || duration === undefined || !Number.isFinite(duration)) return;
    if (duration < bestDuration) {
      bestDuration = duration;
      bestIndex = entry.index;
    }
  });
  return bestIndex === null ? fallback : candidates[bestIndex];
}
