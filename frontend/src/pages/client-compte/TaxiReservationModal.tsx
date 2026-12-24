import TaxiBookingFlow from './TaxiBookingFlow';

/**
 * Modale "Réserver un taxi" ouverte depuis la fiche d'un séjour ("Mes séjours").
 * Le flux métier est partagé avec la page autonome /taxi via TaxiBookingFlow.
 */

export interface TaxiReservationModalProps {
  open: boolean;
  onClose: () => void;
  reservationId: string;
  roomId?: string | null;
  stayTitle: string;
  cityLabel: string;
  defaultDestination: string;
  defaultDate: string;
  /** Mission existante pour cette réservation : ouverture directe sur les détails. */
  mission?: any | null;
  /** Rafraîchir la liste des courses après création. */
  onMissionCreated?: (missionId: string) => void;
}

export default function TaxiReservationModal({
  open,
  onClose,
  reservationId,
  roomId,
  stayTitle,
  cityLabel,
  defaultDestination,
  defaultDate,
  mission,
  onMissionCreated,
}: TaxiReservationModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="taxi-modal-title"
      className="cdash-maq fixed inset-0 z-50 bg-light-primary/60 flex items-start sm:items-center justify-center p-4 overflow-y-auto font-body"
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
    >
      <div className="w-full max-w-2xl my-auto">
        <TaxiBookingFlow
          mode="with_reservation"
          reservationId={reservationId}
          roomId={roomId}
          stayTitle={stayTitle}
          cityLabel={cityLabel}
          defaultDestination={defaultDestination}
          defaultDate={defaultDate}
          mission={mission}
          onMissionCreated={onMissionCreated}
          onClose={onClose}
        />
      </div>
    </div>
  );
}
