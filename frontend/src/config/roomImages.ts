/** Types de pièces qu'un gérant peut associer à une photo de chambre. */

export const ROOM_IMAGE_LABELS = [
  'chambre',
  'salon',
  'douche',
  'cuisine',
  'cour',
] as const;

export type RoomImageLabel = (typeof ROOM_IMAGE_LABELS)[number];

export const ROOM_IMAGE_LABEL_TEXT: Record<RoomImageLabel, string> = {
  chambre: 'Chambre',
  salon: 'Salon',
  douche: 'Douche',
  cuisine: 'Cuisine',
  cour: 'Cour',
};

export function isRoomImageLabel(value: unknown): value is RoomImageLabel {
  return typeof value === 'string' && (ROOM_IMAGE_LABELS as readonly string[]).includes(value);
}
