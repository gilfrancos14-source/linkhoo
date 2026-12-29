import { useMemo, useState } from 'react';
import type { ClientMineReservationData } from '../../lib/api';
import { canPayReservation } from '../../lib/reservations';
import { formatPrice } from '../../lib/roomDisplay';
import ClientIcon from '../../components/client/ClientIcon';
import RoomHeartButton from '../../components/RoomHeartButton';

const DAY = 86_400_000;
const ROOM_IMG = 'https://lh3.googleusercontent.com/aida/ALJJyrApVp3dIx09p4eekp02lhwFOSB1gkwuB4_-WdEmi3MWPc4XHylC04FgWyP63QmwO7Y6NzMumvoVUwEJHCMgy7wP9eV7nIYY6j6vyOQEXuIJ1ZwIxzvT2Ad89LHxe09ksIKx3cVjdZWRKvffHl5_vBCpKjZidZr3b5tozVm5mu-J_HBPo6Vf4HIEmKxVtmoIR6K2V0RIIJFHqgcbn9TQ0i89g2aAYWOxs8zjtTiijWQHNmmqdbgl3Zpi';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
function isoOf(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function utcToIso(ts: number): string {
  const d = new Date(ts);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
function statutOf(r: ClientMineReservationData): string {
  const s = (r.statut || '').toLowerCase();
  if (s.includes('annul')) return 'annulee';
  if (s.includes('confirm') || s.includes('paid')) return 'confirmee';
  if (s.includes('cours') || s.includes('progress')) return 'en_cours';
  if (s.includes('termin') || s.includes('done') || s.includes('complete')) return 'terminee';
  return 'en_attente';
}
function totalOf(r: ClientMineReservationData): number | null {
  // `montant` est déjà le total facturé par le backend (prix × durée,
  // promo déduite) : ne pas le recomplacer par le nombre de nuits.
  if (typeof r.montant !== 'number' || r.montant <= 0) return null;
  return r.montant;
}

interface Props {
  reservations: ClientMineReservationData[];
  todayIso: string;
  onDetail?: (reservation: ClientMineReservationData) => void;
  onPay?: (reservation: ClientMineReservationData) => void;
  onCancel?: (id: string) => void;
  cancellingId?: string | null;
}

export default function ClientReservationsCalendar({ reservations, todayIso, onDetail, onPay, onCancel, cancellingId }: Props) {
  const today = new Date();
  const effectiveTodayIso = todayIso || isoOf(today);
  const [viewDate, setViewDate] = useState(() => new Date(Date.UTC(today.getFullYear(), today.getMonth(), 1)));
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const year = viewDate.getUTCFullYear();
  const month = viewDate.getUTCMonth();
  const monthStartTs = Date.UTC(year, month, 1);
  const monthNextTs = Date.UTC(year, month + 1, 1);
  const monthStartIso = utcToIso(monthStartTs);
  const monthEndIso = utcToIso(monthNextTs - DAY);
  const monthLabel = new Date(monthStartTs)
    .toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .replace(/^./, (c) => c.toUpperCase());

  const firstWeekday = (new Date(monthStartTs).getUTCDay() + 6) % 7;
  const gridStartTs = monthStartTs - firstWeekday * DAY;

  const weeks = useMemo(() => Array.from({ length: 6 }, (_, wi) => {
    const startTs = gridStartTs + wi * 7 * DAY;
    return Array.from({ length: 7 }, (_, di) => {
      const ts = startTs + di * DAY;
      const iso = utcToIso(ts);
      const inMonth = iso >= monthStartIso && iso <= monthEndIso;
      const dayReservations = reservations.filter((r) => r.date_debut && r.date_fin && r.date_debut <= iso && iso < r.date_fin && statutOf(r) !== 'annulee');
      return { key: `${wi}-${di}`, iso, dayNumber: new Date(ts).getUTCDate(), inMonth, isToday: iso === effectiveTodayIso, reservations: dayReservations };
    });
  }), [gridStartTs, monthStartIso, monthEndIso, effectiveTodayIso, reservations]);

  const monthStays = reservations.filter((r) => r.date_debut >= monthStartIso && r.date_debut <= monthEndIso && statutOf(r) !== 'annulee');
  const selected = monthStays.find((r) => r.id === selectedId) ?? monthStays[0] ?? null;

  const changeMonth = (offset: number) => setViewDate(new Date(Date.UTC(year, month + offset, 1)));

  return (
    <section aria-label="Calendrier des réservations" className="rounded-lg bg-light-surface-container-lowest shadow-sm p-gutter-md sm:p-gutter-lg flex flex-col gap-gutter-md">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h2 className="font-headline text-title-lg text-light-on-surface">{monthLabel}</h2>
          <span className="px-2.5 py-0.5 rounded-full bg-light-secondary-container text-light-on-secondary-container font-label text-label-md tabular-nums">{monthStays.length} séjour{monthStays.length > 1 ? 's' : ''}</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-1.5 text-body-sm text-light-on-surface-variant">
            <span className="w-2.5 h-2.5 rounded-full bg-light-secondary" />
            <span>Séjour confirmé</span>
          </div>
          <div className="inline-flex items-center gap-1">
            <button type="button" aria-label="Mois précédent" onClick={() => changeMonth(-1)} className="w-8 h-8 rounded-full border border-light-surface-variant flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low">
              <ClientIcon name="chevron_left" className="text-title-sm" />
            </button>
            <button type="button" aria-label="Mois suivant" onClick={() => changeMonth(1)} className="w-8 h-8 rounded-full border border-light-surface-variant flex items-center justify-center text-light-on-surface-variant hover:bg-light-surface-container-low">
              <ClientIcon name="chevron_right" className="text-title-sm" />
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center">
        {['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((d) => (
          <div key={d} className="py-2 font-label text-label-md text-light-on-surface-variant">{d}</div>
        ))}
        {weeks.flat().map((day) => {
          const r = day.reservations[0];
          if (r) {
            const isFirst = day.iso === r.date_debut;
            const isLast = day.iso === r.date_fin;
            return (
              <button key={day.key} type="button" onClick={() => setSelectedId(r.id)} className={`h-14 sm:h-20 p-1.5 ${isFirst ? 'rounded-l-md' : ''} ${isLast ? 'rounded-r-md' : ''} ${isLast ? 'bg-light-primary-container text-light-on-primary' : 'bg-light-secondary text-light-on-secondary'} text-left flex flex-col justify-between hover:opacity-95 transition-opacity`}>
                <span className="font-label text-label-md tabular-nums">{day.dayNumber}</span>
                <span className="hidden sm:block font-label text-label-md truncate">{isFirst ? 'Arrivée' : isLast ? 'Départ' : r.room_title.split(' - ')[0]}</span>
                <span className="sm:hidden w-2 h-2 rounded-full bg-light-on-secondary" />
              </button>
            );
          }
          return (
            <div key={day.key} className={`h-14 sm:h-20 p-1.5 rounded-md ${day.inMonth ? 'bg-light-surface text-light-on-surface' : 'bg-light-surface text-light-on-surface-variant/50'} text-left text-body-sm tabular-nums ${day.isToday ? 'border border-light-primary-container text-light-primary-container font-semibold flex flex-col justify-between' : ''}`}>
              <span>{day.dayNumber}</span>
              {day.isToday && <span className="hidden sm:inline font-label text-label-md text-light-primary-container">Auj.</span>}
            </div>
          );
        })}
      </div>

      {selected && (() => {
        const canPay = !!onPay && canPayReservation(selected.payment_status, selected.statut);
        const deadline = selected.cancellation_deadline ? new Date(selected.cancellation_deadline) : null;
        // Seules les réservations confirmées sont soumises à la fenêtre 24 h
        // (règle serveur identique) : une demande `en_attente` reste annulable
        // librement, même après sa date d'arrivée.
        const cancellable =
          selected.statut !== 'confirmee' ||
          !deadline ||
          Number.isNaN(deadline.getTime()) ||
          deadline.getTime() >= Date.now();
        const showCancel = !canPay && !!onCancel && selected.statut !== 'annulee' && cancellable;
        const isCancelling = cancellingId === selected.id;
        return (
        <div className="rounded-md bg-light-surface-container-low border border-light-surface-variant p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="relative shrink-0">
              <img src={selected.room?.img || ROOM_IMG} alt={selected.room?.alt || selected.room_title} className="w-14 h-14 rounded-md object-cover" />
              <RoomHeartButton roomId={selected.room_id} title={selected.room_title} className="absolute top-0.5 right-0.5 w-6 h-6 rounded-full bg-light-surface-container-lowest/95 text-light-on-surface shadow-sm" />
            </div>
            <div className="flex flex-col gap-0.5">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="font-headline text-title-sm text-light-on-surface">{selected.room_title}</h3>
                <span className="px-2 py-0.5 rounded-full bg-light-success-container text-light-on-success-container font-label text-label-md">{statutOf(selected) === 'confirmee' ? 'Confirmée' : 'En cours'}</span>
              </div>
              <p className="text-body-sm text-light-on-surface-variant tabular-nums">{selected.date_debut} — {selected.date_fin}</p>
              <p className="font-headline text-title-sm text-light-primary-container tabular-nums">{totalOf(selected) != null ? `${formatPrice(totalOf(selected)!)} FCFA total` : 'Prix communiqué par le gérant'}</p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button type="button" onClick={() => onDetail?.(selected)} className="px-4 py-2 rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low">Voir le détail</button>
            {canPay && <button type="button" onClick={() => onPay?.(selected)} className="px-4 py-2 rounded-full bg-light-secondary text-light-on-secondary font-label text-label-md hover:opacity-95">Payer maintenant</button>}
            {showCancel && <button type="button" disabled={isCancelling} onClick={() => onCancel?.(selected.id)} className="px-4 py-2 rounded-full border border-light-outline-variant bg-light-surface-container-lowest text-light-primary-container font-label text-label-md hover:bg-light-surface-container-low disabled:opacity-60">{isCancelling ? 'Annulation…' : 'Annuler'}</button>}
          </div>
        </div>
        );
      })()}
    </section>
  );
}
