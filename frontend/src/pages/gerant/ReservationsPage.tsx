import { useState, useEffect } from 'react';
import { getReservations, updateReservationStatut, checkDateConflict, statutLabels, paymentLabels, paymentColors, type Reservation } from '../../lib/reservations';
import { addClientNotification } from '../../lib/notifications';
import { priceWithCurrency } from '../../lib/roomDisplay';
import { formatDate } from '../../lib/formatDate';
import GerantSidebar from '../../components/gerant/GerantSidebar';
import MobileMenuButton from '../../components/gerant/MobileMenuButton';

interface VerifyState {
  reservation: Reservation;
  loading: boolean;
  available: boolean | null;
  error?: string;
  actionLoading?: boolean;
  actionError?: string;
}

export default function ReservationsPage() {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterStatut, setFilterStatut] = useState<string>('all');
  const [search, setSearch] = useState('');
  const [verify, setVerify] = useState<VerifyState | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [loadError, setLoadError] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);
  const itemsPerPage = 8;

  const loadData = async () => {
    try {
      const data = await getReservations();
      setReservations(data);
    } catch (err) {
      // La page resterait vide sans explication : on affiche toujours l'erreur.
      setLoadError(err instanceof Error ? err.message : 'Impossible de charger vos réservations.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, []);

  const filtered = reservations.filter((r) => {
    const matchSearch = r.roomTitle.toLowerCase().includes(search.toLowerCase());
    const matchStatut = filterStatut === 'all' || r.statut === filterStatut;
    return matchSearch && matchStatut;
  });

  const totalPages = Math.ceil(filtered.length / itemsPerPage);
  const paginated = filtered.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  const handleVerify = async (res: Reservation) => {
    setVerify({ reservation: res, loading: true, available: null });

    if (!res.dateDebut || !res.dateFin) {
      setVerify((prev) => prev ? { ...prev, loading: false, available: false } : null);
      return;
    }

    try {
      const result = await checkDateConflict(res.roomId, res.dateDebut, res.dateFin, res.id);
      setVerify((prev) => prev ? { ...prev, loading: false, available: !result.hasConflict } : null);
    } catch {
      // Sans try/catch la modal restait en « Vérification… » jusqu'à la mort
      // de l'onglet : l'échec réseau/RPC devenait une impasse sans bouton.
      setVerify((prev) => prev
        ? { ...prev, loading: false, available: null, error: 'Impossible de vérifier la disponibilité. Réessayez.' }
        : null);
    }
  };

  const handleConfirmFromPopup = async () => {
    if (!verify) return;
    const r = verify.reservation;
    const gerantLabel = r.gerantIsVerified && r.gerantPrenom
      ? `${r.gerantPrenom} ${r.gerantNom || ''}`.trim()
      : "l'administrateur";
    setVerify((prev) => prev ? { ...prev, actionLoading: true, actionError: undefined } : null);
    try {
      await updateReservationStatut(r.id, 'confirmee');
      await addClientNotification({
        type: 'reservation_confirmed',
        roomTitle: r.roomTitle,
        roomId: r.roomId,
        clientEmail: r.clientEmail,
        message: `Votre réservation pour "${r.roomTitle}" a été confirmée par ${gerantLabel}.`,
      });
      setVerify(null);
      await loadData();
    } catch {
      setVerify((prev) => prev
        ? { ...prev, actionLoading: false, actionError: 'La confirmation a échoué. Réessayez.' }
        : null);
    }
  };

  const handleRejectFromPopup = async () => {
    if (!verify) return;
    const r = verify.reservation;
    setVerify((prev) => prev ? { ...prev, actionLoading: true, actionError: undefined } : null);
    try {
      await updateReservationStatut(r.id, 'annulee');
      await addClientNotification({
        type: 'reservation_rejected',
        roomTitle: r.roomTitle,
        roomId: r.roomId,
        clientEmail: r.clientEmail,
        message: `Désolé, "${r.roomTitle}" n'est pas disponible pour les dates souhaitées.`,
      });
      setVerify(null);
      await loadData();
    } catch {
      setVerify((prev) => prev
        ? { ...prev, actionLoading: false, actionError: 'Le refus a échoué. Réessayez.' }
        : null);
    }
  };

  const totalRevenu = reservations
    .filter((r) => r.statut === 'confirmee')
    .reduce((sum, r) => sum + r.montant, 0);

  if (loading) {
    return (
      <div className="flex min-h-screen">
        {mobileOpen && <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setMobileOpen(false)} aria-hidden="true" />}
        <div className={mobileOpen ? 'fixed inset-y-0 left-0 z-50 lg:static' : 'hidden lg:block'}>
          <GerantSidebar className={mobileOpen ? '!flex' : ''} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 px-4 py-3 lg:hidden">
            <MobileMenuButton onOpen={() => setMobileOpen(true)} />
          </div>
          <div className="admin-page">
            <div className="admin-page__header">
              <h2 className="dash-page-head">Gestion des réservations</h2>
            </div>
            <p>Chargement...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      {mobileOpen && <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setMobileOpen(false)} aria-hidden="true" />}
      <div className={mobileOpen ? 'fixed inset-y-0 left-0 z-50 lg:static' : 'hidden lg:block'}>
        <GerantSidebar className={mobileOpen ? '!flex' : ''} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 px-4 py-3 lg:hidden">
          <MobileMenuButton onOpen={() => setMobileOpen(true)} />
        </div>
        <div className="admin-page">
      <div className="admin-page__header">
        <h2 className="dash-page-head">Gestion des réservations</h2>
        <span className="admin-page__subtitle">
          Montant cumulé (confirmées) : <strong>{priceWithCurrency(totalRevenu)}</strong>
        </span>
      </div>

      {loadError && (
        <p className="verif-alert verif-alert--danger" role="alert">{loadError}</p>
      )}

      <div className="admin-filters">
        <input
          type="text"
          placeholder="Rechercher par chambre..."
          value={search}
          onChange={(e) => { setSearch(e.target.value); setCurrentPage(1); }}
          className="admin-input"
        />
        <select value={filterStatut} onChange={(e) => { setFilterStatut(e.target.value); setCurrentPage(1); }} className="admin-select">
          <option value="all">Tous statuts</option>
          <option value="en_attente">En attente</option>
          <option value="confirmee">Confirmée</option>
          <option value="annulee">Annulée</option>
        </select>
      </div>

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>Chambre</th>
              <th>Dates</th>
              <th>Montant</th>
              <th>Paiement</th>
              <th>Statut</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {paginated.map((res) => (
              <tr key={res.id}>
                <td>{res.roomTitle}</td>
                <td className="admin-table__dates">
                  {res.dateDebut ? (
                    <>
                      <span>{formatDate(res.dateDebut)}</span>
                      <span>→ {formatDate(res.dateFin)}</span>
                    </>
                  ) : (
                    <span className="admin-table__pending">Dates à confirmer</span>
                  )}
                </td>
                <td className="admin-table__price">{priceWithCurrency(res.montant)}</td>
                <td>
                  {res.paymentStatus ? (
                    <div className="admin-table__payment">
                      <span
                        className={`admin-badge admin-badge--${res.paymentStatus === 'paid' ? 'success' : res.paymentStatus === 'failed' ? 'danger' : res.paymentStatus === 'refunded' ? 'muted' : 'warning'}`}
                        style={{ color: paymentColors[res.paymentStatus], borderColor: paymentColors[res.paymentStatus] }}
                      >
                        {paymentLabels[res.paymentStatus]}
                      </span>
                      {res.refundedAmount ? (
                        <span className="admin-table__refund">
                          Remboursé : {priceWithCurrency(res.refundedAmount)}
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <span className="admin-table__pending">—</span>
                  )}
                </td>
                <td>
                  <span className={`admin-badge admin-badge--${res.statut === 'confirmee' ? 'success' : res.statut === 'annulee' ? 'danger' : 'warning'}`}>
                    {statutLabels[res.statut]}
                  </span>
                </td>
                <td>
                  <div className="admin-table__actions">
                    {res.statut === 'en_attente' && (
                      <button className="admin-btn admin-btn--sm admin-btn--primary" onClick={() => handleVerify(res)}>
                        Vérifier
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={6} className="admin-table__empty">Aucune réservation trouvée</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="admin-pagination">
          <button
            className="admin-pagination__btn"
            disabled={currentPage === 1}
            onClick={() => setCurrentPage(currentPage - 1)}
          >
            ←
          </button>
          {Array.from({ length: totalPages }, (_, i) => i + 1).map((page) => (
            <button
              key={page}
              className={`admin-pagination__btn ${page === currentPage ? 'admin-pagination__btn--active' : ''}`}
              onClick={() => setCurrentPage(page)}
            >
              {page}
            </button>
          ))}
          <button
            className="admin-pagination__btn"
            disabled={currentPage === totalPages}
            onClick={() => setCurrentPage(currentPage + 1)}
          >
            →
          </button>
        </div>
      )}

      {verify && (
        <div className="verify-overlay" onClick={() => !verify.loading && !verify.actionLoading && setVerify(null)}>
          <div className="verify-modal" onClick={(e) => e.stopPropagation()}>
            {verify.loading ? (
              <div className="verify-modal__loading">
                <div className="verify-spinner" />
                <p>Vérification de la disponibilité...</p>
                <span className="verify-modal__room">{verify.reservation.roomTitle}</span>
              </div>
            ) : verify.error ? (
              <div className="verify-modal__result verify-modal__result--unavailable">
                <div className="verify-modal__icon verify-modal__icon--unavailable">
                  <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>
                  </svg>
                </div>
                <h3>Erreur de vérification</h3>
                <p>{verify.error}</p>
                <div className="verify-modal__actions">
                  <button className="verify-btn verify-btn--confirm" onClick={() => handleVerify(verify.reservation)}>
                    Réessayer
                  </button>
                  <button className="verify-btn verify-btn--cancel" onClick={() => setVerify(null)}>
                    Fermer
                  </button>
                </div>
              </div>
            ) : verify.available ? (
              <div className="verify-modal__result verify-modal__result--available">
                <div className="verify-modal__icon verify-modal__icon--available">
                  <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"/><path d="M8 12l3 3 5-5"/>
                  </svg>
                </div>
                <h3>Disponible</h3>
                <p>La chambre <strong>{verify.reservation.roomTitle}</strong> est disponible pour les dates demandées.</p>
                {verify.actionError && (
                  <p className="verif-alert verif-alert--danger" role="alert">{verify.actionError}</p>
                )}
                <div className="verify-modal__actions">
                  <button className="verify-btn verify-btn--confirm" onClick={handleConfirmFromPopup} disabled={verify.actionLoading}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 7"/></svg>
                    {verify.actionLoading ? 'Confirmation…' : 'Disponible — Confirmer'}
                  </button>
                  <button className="verify-btn verify-btn--cancel" onClick={() => setVerify(null)} disabled={verify.actionLoading}>
                    Annuler
                  </button>
                </div>
              </div>
            ) : (
              <div className="verify-modal__result verify-modal__result--unavailable">
                <div className="verify-modal__icon verify-modal__icon--unavailable">
                  <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="10"/><path d="M15 9l-6 6M9 9l6 6"/>
                  </svg>
                </div>
                <h3>Non disponible</h3>
                <p>La chambre <strong>{verify.reservation.roomTitle}</strong> n'est pas disponible pour les dates demandées.</p>
                {verify.actionError && (
                  <p className="verif-alert verif-alert--danger" role="alert">{verify.actionError}</p>
                )}
                <div className="verify-modal__actions">
                  <button className="verify-btn verify-btn--reject" onClick={handleRejectFromPopup} disabled={verify.actionLoading}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg>
                    {verify.actionLoading ? 'Refus…' : 'Non disponible — Refuser'}
                  </button>
                  <button className="verify-btn verify-btn--cancel" onClick={() => setVerify(null)} disabled={verify.actionLoading}>
                    Annuler
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
        </div>
      </div>
    </div>
  );
}
