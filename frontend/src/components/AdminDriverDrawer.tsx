import { useEffect, useState } from 'react';
import { apiAdmin, type AdminDriver, type AdminDriverDocument } from '../lib/adminApi';

const DOC_LABELS: Record<string, string> = {
  face_photo: 'Photo de profil',
  driver_license: 'Permis de conduire',
};

interface AdminDriverDrawerProps {
  driver: AdminDriver;
  onClose: () => void;
  onUpdated: (driver: AdminDriver) => void;
}

/**
 * Panneau latéral de vérification chauffeur : documents soumis (face_photo,
 * driver_license), leur arbitrage, puis décision globale sur le compte.
 */
export default function AdminDriverDrawer({ driver, onClose, onUpdated }: AdminDriverDrawerProps) {
  const [documents, setDocuments] = useState<AdminDriverDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectInput, setShowRejectInput] = useState(false);
  const [docRejectReason, setDocRejectReason] = useState('');
  const [showDocRejectInput, setShowDocRejectInput] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const data = await apiAdmin.getDriverDocuments(driver.id);
        if (!cancelled) setDocuments(data.documents);
      } catch {
        if (!cancelled) setError('Erreur lors du chargement des documents');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    requestAnimationFrame(() => setVisible(true));
    void load();
    return () => {
      cancelled = true;
    };
  }, [driver.id]);

  const allApproved = documents.every((doc) => doc.status === 'approved');

  const handleClose = () => {
    setVisible(false);
    setTimeout(onClose, 300);
  };

  const handleReviewDocument = async (
    doc: AdminDriverDocument,
    status: 'approved' | 'rejected',
    reason?: string,
  ) => {
    setActionLoading(doc.id);
    try {
      const updated = await apiAdmin.reviewDriverDocument(driver.id, doc.id, status, reason);
      setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setShowDocRejectInput(null);
      setDocRejectReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const handleApprove = async () => {
    setActionLoading('approve');
    try {
      const result = await apiAdmin.approveDriver(driver.id);
      onUpdated(result.driver);
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const handleReject = async () => {
    if (!rejectReason.trim()) return;
    setActionLoading('reject');
    try {
      const result = await apiAdmin.rejectDriver(driver.id, rejectReason.trim());
      onUpdated(result.driver);
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const handleSuspend = async () => {
    setActionLoading('suspend');
    try {
      const result = await apiAdmin.suspendDriver(driver.id);
      onUpdated(result.driver);
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const handleReactivate = async () => {
    setActionLoading('reactivate');
    try {
      const result = await apiAdmin.reactivateDriver(driver.id);
      onUpdated(result.driver);
      handleClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const statusBadge = (status: AdminDriverDocument['status']) =>
    status === 'approved' ? (
      <span className="admin-badge admin-badge--success">
        <span className="badge-dot" />
        Approuvé
      </span>
    ) : status === 'rejected' ? (
      <span className="admin-badge admin-badge--danger">
        <span className="badge-dot" />
        Rejeté
      </span>
    ) : (
      <span className="admin-badge admin-badge--warning">
        <span className="badge-dot" />
        En attente
      </span>
    );

  const driverStatusBadge =
    driver.status === 'pending_verification' ? (
      <span className="admin-badge admin-badge--warning">
        <span className="badge-dot" />
        En attente
      </span>
    ) : driver.status === 'verified' ? (
      <span className="admin-badge admin-badge--success">
        <span className="badge-dot" />
        Vérifié
      </span>
    ) : (
      <span className="admin-badge admin-badge--danger">
        <span className="badge-dot" />
        Suspendu
      </span>
    );

  const docBusy = (docId: string) => actionLoading === docId;

  return (
    <div
      className="verify-overlay"
      style={{ zIndex: 1100 }}
      data-testid="driver-drawer"
      onClick={() => !actionLoading && handleClose()}
    >
      <div
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          width: 'min(560px, 100%)',
          maxWidth: '100%',
          background: '#fff',
          boxShadow: '-4px 0 24px rgba(0,0,0,0.12)',
          transform: visible ? 'translateX(0)' : 'translateX(100%)',
          transition: 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '20px 24px',
            borderBottom: '1px solid var(--admin-line)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            flexShrink: 0,
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 700 }}>
              {driver.first_name} {driver.last_name}
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--admin-ink-soft)' }}>
              {driver.email}
            </p>
            <div style={{ display: 'flex', gap: '6px', marginTop: '10px' }}>{driverStatusBadge}</div>
          </div>
          <button
            onClick={handleClose}
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: 'var(--admin-ink-soft)', flexShrink: 0 }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div style={{ flex: 1, overflow: 'auto', padding: '20px 24px' }}>
          {error && (
            <div className="auth-error" style={{ marginBottom: '12px' }}>
              {error}
            </div>
          )}

          <div style={{ border: '1px solid var(--admin-line)', borderRadius: '10px', padding: '16px', marginBottom: '16px' }}>
            <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>Informations du chauffeur</h3>
            <dl style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '8px 12px', margin: '12px 0 0', fontSize: '13px' }}>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Nom complet</dt>
              <dd style={{ margin: 0 }}>
                {`${driver.first_name} ${driver.last_name}`.trim() || '—'}
              </dd>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Email</dt>
              <dd style={{ margin: 0 }}>{driver.email || '—'}</dd>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Téléphone</dt>
              <dd style={{ margin: 0 }}>{driver.phone_number || '—'}</dd>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Adresse</dt>
              <dd style={{ margin: 0 }}>{driver.address || '—'}</dd>
            </dl>
          </div>

          <div style={{ border: '1px solid var(--admin-line)', borderRadius: '10px', padding: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>Documents de vérification</h3>
              <span
                className={`admin-badge ${
                  documents.length > 0 && allApproved
                    ? 'admin-badge--success'
                    : 'admin-badge--warning'
                }`}
              >
                <span className="badge-dot" />
                {documents.length > 0 && allApproved ? 'Tous approuvés' : 'En cours'}
              </span>
            </div>

            {loading ? (
              <div style={{ display: 'flex', justifyContent: 'center', padding: '24px 0', color: 'var(--admin-ink-soft)', fontSize: '13px' }}>
                Chargement des documents...
              </div>
            ) : documents.length === 0 ? (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--admin-ink-soft)' }}>Aucun document soumis.</p>
            ) : (
              <div style={{ display: 'grid', gap: '16px' }}>
                {documents.map((doc) => (
                  <div
                    key={doc.id}
                    style={{ border: '1px solid var(--admin-line)', borderRadius: '10px', padding: '16px' }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
                      <h4 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>
                        {DOC_LABELS[doc.type] || doc.type}
                      </h4>
                      {statusBadge(doc.status)}
                    </div>

                    <div style={{ borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--admin-line)', marginBottom: '12px' }}>
                      {doc.signedUrl ? (
                        <img src={doc.signedUrl} alt={doc.type} style={{ width: '100%', maxHeight: '300px', objectFit: 'contain', background: '#f8fafc' }} />
                      ) : (
                        <div style={{ height: '120px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', color: '#64748b', fontSize: '13px' }}>
                          Document
                        </div>
                      )}
                    </div>

                    {doc.status === 'rejected' && doc.rejection_reason && (
                      <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#DC2626' }}>Raison du rejet : {doc.rejection_reason}</p>
                    )}

                    {doc.status === 'pending' && (
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }} data-testid={`driver-doc-actions-${doc.id}`}>
                        <button
                          type="button"
                          className="admin-btn admin-btn--success admin-btn--sm"
                          onClick={() => void handleReviewDocument(doc, 'approved')}
                          disabled={docBusy(doc.id)}
                        >
                          {docBusy(doc.id) ? '...' : 'Approuver'}
                        </button>
                        {showDocRejectInput === doc.id ? (
                          <div style={{ display: 'flex', gap: '6px', flex: 1, minWidth: '200px' }}>
                            <input
                              type="text"
                              className="admin-input"
                              placeholder="Raison du rejet..."
                              value={docRejectReason}
                              onChange={(e) => setDocRejectReason(e.target.value)}
                            />
                            <button
                              type="button"
                              className="admin-btn admin-btn--danger admin-btn--sm"
                              onClick={() => {
                                if (docRejectReason.trim()) void handleReviewDocument(doc, 'rejected', docRejectReason.trim());
                              }}
                              disabled={!docRejectReason.trim() || docBusy(doc.id)}
                              style={{ fontSize: '12px' }}
                            >
                              Confirmer
                            </button>
                            <button
                              type="button"
                              className="admin-btn admin-btn--sm"
                              style={{ fontSize: '12px' }}
                              onClick={() => {
                                setShowDocRejectInput(null);
                                setDocRejectReason('');
                              }}
                            >
                              Annuler
                            </button>
                          </div>
                        ) : (
                          <button type="button" className="admin-btn admin-btn--danger admin-btn--sm" onClick={() => setShowDocRejectInput(doc.id)}>
                            Rejeter
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {driver.status === 'pending_verification' && (
          <div style={{ padding: '16px 24px', borderTop: '1px solid var(--admin-line)', flexShrink: 0 }}>
            {showRejectInput ? (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Raison du rejet</label>
                  <input
                    type="text"
                    className="admin-input"
                    placeholder="Expliquez pourquoi la demande est rejetée..."
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                  />
                </div>
                <div style={{ display: 'flex', gap: '6px', marginTop: '20px' }}>
                  <button type="button" className="admin-btn admin-btn--danger" onClick={() => void handleReject()} disabled={!rejectReason.trim() || actionLoading === 'reject'}>
                    {actionLoading === 'reject' ? '...' : 'Confirmer'}
                  </button>
                  <button type="button" className="admin-btn" onClick={() => { setShowRejectInput(false); setRejectReason(''); }}>
                    Annuler
                  </button>
                </div>
              </div>
            ) : (
              <div
                style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}
                data-testid="driver-decision-actions"
              >
                <button
                  type="button"
                  className="admin-btn admin-btn--success"
                  onClick={() => void handleApprove()}
                  disabled={!allApproved || actionLoading === 'approve'}
                  title={!allApproved ? 'Les documents doivent être approuvés avant de valider le chauffeur' : undefined}
                >
                  {actionLoading === 'approve' ? '...' : 'Approuver le chauffeur'}
                </button>
                <button type="button" className="admin-btn admin-btn--danger" onClick={() => setShowRejectInput(true)} disabled={actionLoading !== null}>
                  Rejeter
                </button>
              </div>
            )}
          </div>
        )}

        {driver.status === 'verified' && (
          <div style={{ padding: '16px 24px', borderTop: '1px solid var(--admin-line)', flexShrink: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="admin-btn admin-btn--danger admin-btn--sm" onClick={() => void handleSuspend()} disabled={actionLoading === 'suspend'}>
                {actionLoading === 'suspend' ? '...' : 'Suspendre le chauffeur'}
              </button>
            </div>
          </div>
        )}

        {driver.status === 'suspended' && (
          <div style={{ padding: '16px 24px', borderTop: '1px solid var(--admin-line)', flexShrink: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="admin-btn admin-btn--success admin-btn--sm" onClick={() => void handleReactivate()} disabled={actionLoading === 'reactivate'}>
                {actionLoading === 'reactivate' ? '...' : 'Réactiver le chauffeur'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
