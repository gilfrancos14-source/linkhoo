import { useEffect, useMemo, useState } from 'react';
import {
  apiAdmin,
  type AdminDriver,
  type AdminPendingDriverDocument,
} from '../../lib/adminApi';
import AdminDriverDrawer from '../../components/AdminDriverDrawer';
import { formatDate } from '../../lib/formatDate';
import {
  driverDocumentLabel,
  isPdfDocument,
  notifyDriverDocsChanged,
} from '../../lib/driverDocuments';

const STATUS_LABELS: Record<string, string> = {
  pending_verification: 'En attente',
  verified: 'Vérifié',
  suspended: 'Suspendu',
  active: 'Actif',
};

const statusBadgeClass = (status: string) =>
  status === 'verified'
    ? 'admin-badge admin-badge--success'
    : status === 'suspended'
      ? 'admin-badge admin-badge--danger'
      : status === 'active'
        ? 'admin-badge admin-badge--muted'
        : 'admin-badge admin-badge--warning';

type QueueTab = 'drivers' | 'documents';

function driverFromQueueDoc(doc: AdminPendingDriverDocument): AdminDriver {
  return {
    id: doc.driver_id,
    first_name: doc.driver_first_name,
    last_name: doc.driver_last_name,
    email: doc.driver_email,
    phone_number: doc.driver_phone_number ?? '',
    address: '',
    status: doc.driver_status,
    suspension_source: doc.driver_suspension_source ?? null,
    current_step: 'completed',
    is_available: false,
    is_online: false,
    last_location: null,
    created_at: doc.created_at,
    updated_at: doc.created_at,
    total_documents: 0,
    approved_documents: null,
    rejected_documents: null,
  };
}

/**
 * Vérification chauffeur : deux files complémentaires.
 *  - « Chauffeurs » : comptes en attente de validation (décision globale).
 *  - « Documents » : file globale des documents en attente, y compris les
 *    remplacements envoyés par des chauffeurs déjà actifs ou vérifiés.
 */
export default function AdminDriversPage() {
  const [tab, setTab] = useState<QueueTab>('drivers');
  const [drivers, setDrivers] = useState<AdminDriver[]>([]);
  const [pendingDocs, setPendingDocs] = useState<AdminPendingDriverDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [docsLoading, setDocsLoading] = useState(true);
  const [error, setError] = useState('');
  const [docsError, setDocsError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedDriver, setSelectedDriver] = useState<AdminDriver | null>(null);
  const [queueActionId, setQueueActionId] = useState<string | null>(null);
  const [queueRejectId, setQueueRejectId] = useState<string | null>(null);
  const [queueRejectReason, setQueueRejectReason] = useState('');
  const [failedPreviews, setFailedPreviews] = useState<Record<string, boolean>>({});

  const loadDrivers = async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setError('');
    try {
      const data = await apiAdmin.getPendingDrivers();
      setDrivers(data);
    } catch {
      setError('Impossible de charger la liste des chauffeurs.');
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  };

  const loadPendingDocs = async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setDocsLoading(true);
    setDocsError('');
    try {
      const data = await apiAdmin.getPendingDriverDocuments();
      setPendingDocs(data.documents);
      setFailedPreviews({});
    } catch {
      setDocsError('Impossible de charger les documents en attente.');
    } finally {
      if (!opts?.silent) setDocsLoading(false);
    }
  };

  useEffect(() => {
    void loadDrivers();
    void loadPendingDocs();
  }, []);

  const driverQuery = search.trim().toLowerCase();

  const filteredDrivers = useMemo(() => {
    if (tab !== 'drivers') return drivers;
    const q = driverQuery;
    if (!q) return drivers;
    return drivers.filter(
      (d) =>
        d.first_name?.toLowerCase().includes(q) ||
        d.last_name?.toLowerCase().includes(q) ||
        d.email?.toLowerCase().includes(q) ||
        d.phone_number?.includes(q),
    );
  }, [drivers, driverQuery, tab]);

  const filteredPendingDocs = useMemo(() => {
    const q = driverQuery;
    if (!q) return pendingDocs;
    return pendingDocs.filter(
      (doc) =>
        doc.driver_first_name?.toLowerCase().includes(q) ||
        doc.driver_last_name?.toLowerCase().includes(q) ||
        doc.driver_email?.toLowerCase().includes(q) ||
        driverDocumentLabel(doc.type).toLowerCase().includes(q),
    );
  }, [pendingDocs, driverQuery]);

  const handleDriverUpdated = (updated: AdminDriver) => {
    setDrivers((prev) =>
      prev
        .map((d) => (d.id === updated.id ? updated : d))
        .filter((d) => d.status === 'pending_verification'),
    );
    void loadPendingDocs({ silent: true });
  };

  const handleDocumentsChanged = () => {
    void loadDrivers({ silent: true });
    void loadPendingDocs({ silent: true });
    notifyDriverDocsChanged();
  };

  const switchTab = (next: QueueTab) => {
    setTab(next);
    setQueueRejectId(null);
    setQueueRejectReason('');
  };

  const handleQueueReview = async (
    doc: AdminPendingDriverDocument,
    status: 'approved' | 'rejected',
    reason?: string,
  ) => {
    setQueueActionId(doc.id);
    setDocsError('');
    try {
      await apiAdmin.reviewDriverDocument(doc.driver_id, doc.id, status, reason);
      setPendingDocs((prev) => prev.filter((d) => d.id !== doc.id));
      setQueueRejectId(null);
      setQueueRejectReason('');
      notifyDriverDocsChanged();
      void loadDrivers({ silent: true });
    } catch (err) {
      setDocsError(err instanceof Error ? err.message : 'Erreur lors de l’arbitrage du document.');
    } finally {
      setQueueActionId(null);
    }
  };

  const renderStatus = (driver: AdminDriver) => (
    <span className={statusBadgeClass(driver.status)}>
      <span className="badge-dot" />
      {STATUS_LABELS[driver.status] || driver.status}
    </span>
  );

  const renderQueueStatus = (doc: AdminPendingDriverDocument) => (
    <span className={statusBadgeClass(doc.driver_status)}>
      <span className="badge-dot" />
      {STATUS_LABELS[doc.driver_status] || doc.driver_status}
    </span>
  );

  const queueBusy = (docId: string) => queueActionId === docId;

  return (
    <div className="dash drivers-page">
      <div className="dash-page-head">
        <h1>Chauffeurs</h1>
        <p>
          File de vérification des comptes et des documents, y compris les remplacements
          envoyés par les chauffeurs actifs.
        </p>
      </div>

      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
        <button
          type="button"
          className={`admin-btn admin-btn--sm ${tab === 'drivers' ? 'admin-btn--primary' : ''}`}
          onClick={() => switchTab('drivers')}
        >
          Chauffeurs en attente
          <span
            className="admin-badge"
            style={{ marginLeft: '6px', background: 'rgba(255,255,255,0.22)', color: 'inherit' }}
          >
            {drivers.length}
          </span>
        </button>
        <button
          type="button"
          className={`admin-btn admin-btn--sm ${tab === 'documents' ? 'admin-btn--primary' : ''}`}
          onClick={() => switchTab('documents')}
        >
          Documents en attente
          <span
            className="admin-badge"
            style={{ marginLeft: '6px', background: 'rgba(255,255,255,0.22)', color: 'inherit' }}
          >
            {pendingDocs.length}
          </span>
        </button>
      </div>

      {tab === 'drivers' && error && (
        <div className="auth-error" style={{ marginBottom: '12px' }}>
          {error}
        </div>
      )}
      {tab === 'documents' && docsError && (
        <div className="auth-error" style={{ marginBottom: '12px' }}>
          {docsError}
        </div>
      )}

      <div className="drivers-filters">
        <div className="drivers-filters__top">
          <div className="drivers-filters__search">
            <svg className="drivers-filters__search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <circle cx="11" cy="11" r="8" />
              <path d="M21 21l-4.35-4.35" />
            </svg>
            <input
              type="text"
              className="admin-input drivers-filters__input"
              placeholder={tab === 'drivers' ? 'Rechercher un chauffeur...' : 'Rechercher un chauffeur ou un document...'}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <span style={{ fontSize: '13px', color: 'var(--admin-ink-soft)', whiteSpace: 'nowrap' }}>
            {tab === 'drivers'
              ? `${filteredDrivers.length} chauffeur${filteredDrivers.length > 1 ? 's' : ''} en attente`
              : `${filteredPendingDocs.length} document${filteredPendingDocs.length > 1 ? 's' : ''} en attente`}
          </span>
        </div>
      </div>

      {tab === 'drivers' ? (
        loading ? (
          <div className="panel" style={{ padding: '40px', textAlign: 'center', color: 'var(--admin-ink-soft)' }}>
            Chargement...
          </div>
        ) : filteredDrivers.length === 0 ? (
          <div className="panel" style={{ padding: '40px', textAlign: 'center', color: 'var(--admin-ink-soft)' }}>
            {search ? 'Aucun chauffeur ne correspond à la recherche.' : 'Aucun chauffeur en attente de vérification.'}
          </div>
        ) : (
          <>
            <div className="panel drivers-desktop-table">
              <div className="admin-table-wrap">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>Chauffeur</th>
                      <th>Contact</th>
                      <th>Documents</th>
                      <th>Inscrit le</th>
                      <th>Statut</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDrivers.map((driver) => (
                      <tr key={driver.id}>
                        <td>
                          <div className="cell-customer">
                            <div
                              className="cell-avatar"
                              style={{
                                background: 'var(--admin-line)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                fontSize: '14px',
                                fontWeight: 700,
                                color: 'var(--admin-ink-soft)',
                              }}
                            >
                              {(driver.first_name?.[0] || driver.email[0]).toUpperCase()}
                            </div>
                            <span className="cell-name">
                              {driver.first_name} {driver.last_name}
                            </span>
                          </div>
                        </td>
                        <td>
                          <div style={{ fontSize: '13px' }}>{driver.email}</div>
                          <div style={{ fontSize: '12px', color: 'var(--admin-ink-soft)' }}>{driver.phone_number}</div>
                        </td>
                        <td style={{ fontSize: '13px' }}>
                          {driver.approved_documents ?? 0}/{driver.total_documents ?? 0} documents approuvés
                        </td>
                        <td style={{ fontSize: '13px', color: 'var(--admin-ink-soft)' }}>
                          {formatDate(driver.created_at)}
                        </td>
                        <td>{renderStatus(driver)}</td>
                        <td>
                          <button
                            type="button"
                            className="admin-btn admin-btn--sm"
                            onClick={() => setSelectedDriver(driver)}
                          >
                            Vérifier
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="panel drivers-mobile-cards">
              {filteredDrivers.map((driver) => (
                <div className="drivers-card" key={driver.id}>
                  <div className="drivers-card__header">
                    <div className="drivers-card__avatar">
                      {(driver.first_name?.[0] || driver.email[0]).toUpperCase()}
                    </div>
                    <div className="drivers-card__info">
                      <span className="drivers-card__name">
                        {driver.first_name} {driver.last_name}
                      </span>
                      <span className="drivers-card__email">{driver.email}</span>
                    </div>
                    {renderStatus(driver)}
                  </div>
                  <div className="drivers-card__meta">
                    <span>{driver.approved_documents ?? 0}/{driver.total_documents ?? 0} documents approuvés</span>
                    <span>Inscrit le {formatDate(driver.created_at)}</span>
                  </div>
                  <div className="drivers-card__actions">
                    <button type="button" className="admin-btn admin-btn--sm" onClick={() => setSelectedDriver(driver)}>
                      Vérifier
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )
      ) : docsLoading ? (
        <div className="panel" style={{ padding: '40px', textAlign: 'center', color: 'var(--admin-ink-soft)' }}>
          Chargement des documents...
        </div>
      ) : filteredPendingDocs.length === 0 ? (
        <div className="panel" style={{ padding: '40px', textAlign: 'center', color: 'var(--admin-ink-soft)' }}>
          {search ? 'Aucun document ne correspond à la recherche.' : 'Aucun document en attente de vérification.'}
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: '16px',
          }}
        >
          {filteredPendingDocs.map((doc) => {
            const pdf = isPdfDocument(doc);
            const failed = Boolean(failedPreviews[doc.id]);
            return (
              <div
                key={doc.id}
                style={{
                  background: 'var(--admin-surface)',
                  border: '1px solid var(--admin-line)',
                  borderRadius: '14px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 700 }}>
                      {driverDocumentLabel(doc.type)}
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--admin-ink-soft)', marginTop: '2px' }}>
                      {`${doc.driver_first_name ?? ''} ${doc.driver_last_name ?? ''}`.trim() || doc.driver_email}
                      {' · '}
                      {doc.driver_email}
                    </div>
                  </div>
                  {renderQueueStatus(doc)}
                </div>

                <div
                  style={{
                    borderRadius: '8px',
                    overflow: 'hidden',
                    border: '1px solid var(--admin-line)',
                    background: '#f8fafc',
                  }}
                >
                  {doc.signedUrl ? (
                    pdf ? (
                      <div>
                        <iframe
                          src={doc.signedUrl}
                          title={`${driverDocumentLabel(doc.type)} — PDF`}
                          style={{ width: '100%', height: '240px', border: 'none', display: 'block', background: '#f8fafc' }}
                        />
                        <div style={{ padding: '8px 12px', borderTop: '1px solid var(--admin-line)', fontSize: '12px' }}>
                          <a href={doc.signedUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--admin-primary)', fontWeight: 600 }}>
                            Ouvrir dans un nouvel onglet
                          </a>
                        </div>
                      </div>
                    ) : failed ? (
                      <div style={{ height: '140px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--admin-ink-soft)', fontSize: '13px' }}>
                        Aperçu indisponible —{' '}
                        <a href={doc.signedUrl} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--admin-primary)', fontWeight: 600, marginLeft: '4px' }}>
                          Ouvrir
                        </a>
                      </div>
                    ) : (
                      <img
                        src={doc.signedUrl}
                        alt={driverDocumentLabel(doc.type)}
                        style={{ width: '100%', maxHeight: '240px', objectFit: 'contain', display: 'block', background: '#f8fafc' }}
                        onError={() => setFailedPreviews((prev) => ({ ...prev, [doc.id]: true }))}
                      />
                    )
                  ) : (
                    <div style={{ height: '100px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--admin-ink-soft)', fontSize: '13px' }}>
                      Document indisponible
                    </div>
                  )}
                </div>

                <div style={{ fontSize: '12px', color: 'var(--admin-ink-soft)' }}>
                  Envoyé le {formatDate(doc.created_at)}
                  {doc.driver_suspension_source === 'document_rejection' ? ' · Suspension documentaire' : ''}
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="admin-btn admin-btn--success admin-btn--sm"
                    onClick={() => void handleQueueReview(doc, 'approved')}
                    disabled={queueBusy(doc.id)}
                  >
                    {queueBusy(doc.id) ? '...' : 'Approuver'}
                  </button>
                  {queueRejectId === doc.id ? (
                    <div style={{ display: 'flex', gap: '6px', flex: 1, minWidth: '180px' }}>
                      <input
                        type="text"
                        className="admin-input"
                        placeholder="Raison du rejet..."
                        value={queueRejectReason}
                        onChange={(e) => setQueueRejectReason(e.target.value)}
                      />
                      <button
                        type="button"
                        className="admin-btn admin-btn--danger admin-btn--sm"
                        onClick={() => {
                          if (queueRejectReason.trim()) {
                            void handleQueueReview(doc, 'rejected', queueRejectReason.trim());
                          }
                        }}
                        disabled={!queueRejectReason.trim() || queueBusy(doc.id)}
                      >
                        Confirmer
                      </button>
                      <button
                        type="button"
                        className="admin-btn admin-btn--sm"
                        onClick={() => {
                          setQueueRejectId(null);
                          setQueueRejectReason('');
                        }}
                      >
                        Annuler
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="admin-btn admin-btn--danger admin-btn--sm"
                      onClick={() => {
                        setQueueRejectId(doc.id);
                        setQueueRejectReason('');
                      }}
                      disabled={queueBusy(doc.id)}
                    >
                      Rejeter
                    </button>
                  )}
                  <button
                    type="button"
                    className="admin-btn admin-btn--sm"
                    onClick={() => setSelectedDriver(driverFromQueueDoc(doc))}
                  >
                    Voir le dossier
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selectedDriver && (
        <AdminDriverDrawer
          driver={selectedDriver}
          onClose={() => setSelectedDriver(null)}
          onUpdated={handleDriverUpdated}
          onDocumentsChanged={handleDocumentsChanged}
        />
      )}
    </div>
  );
}
