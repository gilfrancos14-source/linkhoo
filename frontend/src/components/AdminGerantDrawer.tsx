import { useState, useEffect } from 'react';
import { apiAdmin, type AdminGerant } from '../lib/adminApi';
import type { VerificationDocument, VerificationDocType } from '../lib/api';
import PropertyMap from './PropertyMap';

const DOC_LABELS: Record<VerificationDocType, string> = {
  national_id: 'Pièce d\'identité',
  proof_of_address: 'Justificatif de domicile',
  selfie: 'Selfie',
};

const REQUIRED_DOC_ORDER: VerificationDocType[] = [
  'national_id',
  'proof_of_address',
  'selfie',
];

interface AdminGerantDrawerProps {
  gerant: AdminGerant;
  onClose: () => void;
  onUpdated: (gerant: AdminGerant) => void;
}

export default function AdminGerantDrawer({ gerant, onClose, onUpdated }: AdminGerantDrawerProps) {
  const [documents, setDocuments] = useState<VerificationDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [showRejectInput, setShowRejectInput] = useState(false);
  const [docRejectReason, setDocRejectReason] = useState('');
  const [showDocRejectInput, setShowDocRejectInput] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [payoutVerifiedAt, setPayoutVerifiedAt] = useState<string | null>(
    gerant.payout_verified_at ?? null,
  );

  useEffect(() => {
    requestAnimationFrame(() => setVisible(true));
    loadDocuments();
  }, [gerant.id]);

  useEffect(() => {
    setPayoutVerifiedAt(gerant.payout_verified_at ?? null);
  }, [gerant.id, gerant.payout_verified_at]);

  const handleClose = () => {
    setVisible(false);
    setTimeout(onClose, 300);
  };

  const loadDocuments = async () => {
    setLoading(true);
    try {
      const docs = await apiAdmin.getVerificationDocuments(gerant.id);
      setDocuments(docs);
    } catch {
      setError('Erreur lors du chargement des documents');
    } finally {
      setLoading(false);
    }
  };

  const handleStartReview = async () => {
    setActionLoading('start-review');
    try {
      const updated = await apiAdmin.startGerantReview(gerant.id);
      onUpdated(updated);
    } catch (err: any) {
      setError(err.message || 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const handleReviewDocument = async (docId: string, status: 'approved' | 'rejected', reason?: string) => {
    setActionLoading(docId);
    try {
      const updated = await apiAdmin.reviewDocument(docId, status, reason);
      setDocuments((prev) => prev.map((d) => (d.id === docId ? updated : d)));
      setShowDocRejectInput(null);
      setDocRejectReason('');
    } catch (err: any) {
      setError(err.message || 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const handleApprove = async () => {
    setActionLoading('approve');
    try {
      const updated = await apiAdmin.approveGerantVerification(gerant.id);
      onUpdated(updated);
      handleClose();
    } catch (err: any) {
      setError(err.message || 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const handleReject = async () => {
    if (!rejectReason.trim()) return;
    setActionLoading('reject');
    try {
      const updated = await apiAdmin.rejectGerantVerification(gerant.id, rejectReason);
      onUpdated(updated);
      handleClose();
    } catch (err: any) {
      setError(err.message || 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const handlePayoutVerification = async (verified: boolean) => {
    setActionLoading('payout');
    setError('');
    try {
      const result = await apiAdmin.setPayoutVerification(gerant.id, verified);
      setPayoutVerifiedAt(result.verified_at);
      onUpdated({ ...gerant, payout_verified_at: result.verified_at });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur');
    } finally {
      setActionLoading(null);
    }
  };

  const requiredDocs = REQUIRED_DOC_ORDER.map((type) =>
    documents.find((doc) => doc.document_type === type),
  ).filter((doc): doc is VerificationDocument => Boolean(doc));
  const allApproved =
    requiredDocs.length === REQUIRED_DOC_ORDER.length &&
    requiredDocs.every((doc) => doc.status === 'approved');
  const hasPending = gerant.verification_status === 'pending' || gerant.verification_status === 'under_review';
  const hasAddress = gerant.property_lat != null && gerant.property_lng != null && Boolean(gerant.property_maps_url);
  const orderedDocs = REQUIRED_DOC_ORDER.map((type) =>
    documents.find((doc) => doc.document_type === type),
  ).filter((doc): doc is VerificationDocument => Boolean(doc));

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 1000, pointerEvents: visible ? 'auto' : 'none' }}>
      <div
        onClick={handleClose}
        style={{
          position: 'absolute', inset: 0, background: '#00000040',
          opacity: visible ? 1 : 0, transition: 'opacity 0.3s ease',
        }}
      />
      <div style={{
        position: 'absolute', top: 0, right: 0, bottom: 0, width: '480px', maxWidth: '100%',
        background: '#fff', boxShadow: '-4px 0 24px rgba(0,0,0,0.12)',
        transform: visible ? 'translateX(0)' : 'translateX(100%)',
        transition: 'transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        display: 'flex', flexDirection: 'column', overflow: 'hidden',
      }}>

        <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--admin-line)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexShrink: 0 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 700 }}>
              {gerant.prenom} {gerant.nom}
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: 'var(--admin-ink-soft)' }}>{gerant.email}</p>
            <div style={{ display: 'flex', gap: '6px', marginTop: '10px' }}>
              <span className={`admin-badge ${gerant.market === 'CI' ? 'admin-badge--info' : 'admin-badge--success'}`}>{gerant.market}</span>
              <span className={`admin-badge ${gerant.is_verified ? 'admin-badge--success' : gerant.verification_status === 'pending' ? 'admin-badge--warning' : gerant.verification_status === 'under_review' ? 'admin-badge--info' : 'admin-badge--danger'}`}>
                {gerant.is_verified ? 'Vérifié' : gerant.verification_status === 'pending' ? 'En attente' : gerant.verification_status === 'under_review' ? 'En révision' : gerant.verification_status === 'rejected' ? 'Rejeté' : 'Non vérifié'}
              </span>
              {gerant.principal_scope === 'global' && <span className="admin-badge admin-badge--info">Principal global</span>}
              {gerant.principal_scope === 'market' && <span className="admin-badge admin-badge--info">Principal {gerant.market}</span>}
              {!gerant.principal_scope && gerant.is_principal && <span className="admin-badge admin-badge--info">Gérant principal</span>}
            </div>
          </div>
          <button onClick={handleClose} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: 'var(--admin-ink-soft)', flexShrink: 0 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>

        <div style={{ flex: 1, overflow: 'auto', padding: '20px 24px' }}>
          {error && <div className="auth-error" style={{ marginBottom: '12px' }}>{error}</div>}

          <div style={{ border: '1px solid var(--admin-line)', borderRadius: '10px', padding: '16px', marginBottom: '16px' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 600 }}>Informations personnelles</h3>
            <dl style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '8px 12px', margin: 0, fontSize: '13px' }}>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Nom complet</dt>
              <dd style={{ margin: 0 }}>{`${gerant.prenom} ${gerant.nom}`.trim() || '—'}</dd>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Email</dt>
              <dd style={{ margin: 0 }}>{gerant.email || '—'}</dd>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Téléphone</dt>
              <dd style={{ margin: 0 }}>{gerant.phone || '—'}</dd>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Date de naissance</dt>
              <dd style={{ margin: 0 }}>
                {gerant.date_of_birth
                  ? new Date(`${gerant.date_of_birth}T00:00:00`).toLocaleDateString('fr-FR')
                  : '—'}
              </dd>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Nationalité</dt>
              <dd style={{ margin: 0 }}>{gerant.nationality || '—'}</dd>
              <dt style={{ color: 'var(--admin-ink-soft)' }}>Adresse</dt>
              <dd style={{ margin: 0 }}>{gerant.address || '—'}</dd>
            </dl>
          </div>

                    <div style={{ border: '1px solid var(--admin-line)', borderRadius: '10px', padding: '16px', marginBottom: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>Rôle principal</h3>
                <p style={{ margin: '6px 0 0', fontSize: '12px', color: 'var(--admin-ink-soft)' }}>
                  Global = tous marchés. Marché = mêmes fonctions principal, limité au marché du gérant ({gerant.market}).
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexShrink: 0 }}>
                <select
                  value={gerant.principal_scope ?? (gerant.is_principal ? 'global' : 'none')}
                  disabled={actionLoading === 'principal'}
                  onChange={async (e) => {
                    const scope = e.target.value as 'none' | 'market' | 'global';
                    setActionLoading('principal');
                    setError('');
                    try {
                      const updated = await apiAdmin.setGerantPrincipal(gerant.id, scope);
                      onUpdated(updated);
                    } catch (err: any) {
                      setError(err.message || 'Erreur lors de la modification');
                    } finally {
                      setActionLoading(null);
                    }
                  }}
                  className="admin-input"
                  style={{ minWidth: 170 }}
                >
                  <option value="none">Non principal</option>
                  <option value="market">Principal du marché ({gerant.market})</option>
                  <option value="global">Principal global</option>
                </select>
              </div>
            </div>
          </div>

<div style={{ border: '1px solid var(--admin-line)', borderRadius: '10px', padding: '16px', marginBottom: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>Coordonnées de reversement</h3>
              <span className={`admin-badge ${payoutVerifiedAt ? 'admin-badge--success' : 'admin-badge--warning'}`}>
                <span className="badge-dot"></span>
                {payoutVerifiedAt ? 'Vérifiées' : gerant.payout_method ? 'À vérifier' : 'Non renseignées'}
              </span>
            </div>

            {gerant.payout_method ? (
              <>
                <dl style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '8px 12px', margin: 0, fontSize: '13px' }}>
                  <dt style={{ color: 'var(--admin-ink-soft)' }}>Moyen</dt>
                  <dd style={{ margin: 0 }}>
                    {gerant.payout_method === 'mobile_money' ? 'Mobile money' : 'Virement bancaire'}
                  </dd>
                  <dt style={{ color: 'var(--admin-ink-soft)' }}>Titulaire</dt>
                  <dd style={{ margin: 0 }}>{gerant.payout_holder_name || '—'}</dd>
                  <dt style={{ color: 'var(--admin-ink-soft)' }}>Numéro</dt>
                  <dd style={{ margin: 0 }}>{gerant.payout_phone || '—'}</dd>
                  {gerant.payout_method === 'mobile_money' ? (
                    <>
                      <dt style={{ color: 'var(--admin-ink-soft)' }}>Opérateur</dt>
                      <dd style={{ margin: 0 }}>{gerant.payout_provider || '—'}</dd>
                    </>
                  ) : (
                    <>
                      <dt style={{ color: 'var(--admin-ink-soft)' }}>Banque</dt>
                      <dd style={{ margin: 0 }}>
                        {[gerant.payout_bank_name, gerant.payout_bank_code].filter(Boolean).join(' · ') || '—'}
                      </dd>
                      <dt style={{ color: 'var(--admin-ink-soft)' }}>Compte</dt>
                      <dd style={{ margin: 0 }}>{gerant.payout_account_number || '—'}</dd>
                    </>
                  )}
                  {payoutVerifiedAt && (
                    <>
                      <dt style={{ color: 'var(--admin-ink-soft)' }}>Vérifiées le</dt>
                      <dd style={{ margin: 0 }}>{new Date(payoutVerifiedAt).toLocaleDateString('fr-FR')}</dd>
                    </>
                  )}
                </dl>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' }}>
                  {payoutVerifiedAt ? (
                    <button
                      className="admin-btn admin-btn--danger admin-btn--sm"
                      onClick={() => handlePayoutVerification(false)}
                      disabled={actionLoading === 'payout'}
                    >
                      {actionLoading === 'payout' ? '...' : 'Révoquer'}
                    </button>
                  ) : (
                    <button
                      className="admin-btn admin-btn--success admin-btn--sm"
                      onClick={() => handlePayoutVerification(true)}
                      disabled={actionLoading === 'payout'}
                    >
                      {actionLoading === 'payout' ? '...' : 'Valider les coordonnées'}
                    </button>
                  )}
                </div>
              </>
            ) : (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--admin-ink-soft)' }}>
                Le gérant n&apos;a pas encore déclaré de coordonnées de reversement.
              </p>
            )}
          </div>

          <div style={{ border: '1px solid var(--admin-line)', borderRadius: '10px', padding: '16px', marginBottom: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>Position de l&apos;appartement</h3>
              {hasAddress ? (
                <span className="admin-badge admin-badge--success">
                  <span className="badge-dot"></span>
                  Fournie
                </span>
              ) : (
                <span className="admin-badge admin-badge--danger">
                  <span className="badge-dot"></span>
                  Absente
                </span>
              )}
            </div>

            {hasAddress ? (
              <>
                <PropertyMap
                  lat={gerant.property_lat!}
                  lng={gerant.property_lng!}
                  mapsUrl={gerant.property_maps_url}
                  height={240}
                  interactive={false}
                />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginTop: '10px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '12px', color: 'var(--admin-ink-soft)', fontVariantNumeric: 'tabular-nums' }}>
                    {gerant.property_lat!.toFixed(5)}, {gerant.property_lng!.toFixed(5)}
                  </span>
                  <a
                    href={gerant.property_maps_url || undefined}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="admin-btn admin-btn--sm"
                    style={{ textDecoration: 'none' }}
                  >
                    Ouvrir dans Google Maps ↗
                  </a>
                </div>
              </>
            ) : (
              <p style={{ margin: 0, fontSize: '13px', color: 'var(--admin-ink-soft)' }}>
                Adresse non fournie par le gérant.
              </p>
            )}
          </div>

          {loading ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: '40px 0', color: 'var(--admin-ink-soft)' }}>Chargement...</div>
          ) : orderedDocs.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--admin-ink-soft)' }}>Aucun document soumis.</div>
          ) : (
            <div style={{ display: 'grid', gap: '16px' }}>
              {orderedDocs.map((doc) => (
                <div key={doc.id} style={{ border: '1px solid var(--admin-line)', borderRadius: '10px', padding: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                    <h3 style={{ margin: 0, fontSize: '14px', fontWeight: 600 }}>
                      {DOC_LABELS[doc.document_type] || doc.document_type}
                    </h3>
                    <span className={`admin-badge ${doc.status === 'approved' ? 'admin-badge--success' : doc.status === 'rejected' ? 'admin-badge--danger' : 'admin-badge--warning'}`}>
                      <span className="badge-dot"></span>
                      {doc.status === 'approved' ? 'Approuvé' : doc.status === 'rejected' ? 'Rejeté' : 'En attente'}
                    </span>
                  </div>

                  <div style={{ borderRadius: '8px', overflow: 'hidden', border: '1px solid var(--admin-line)', marginBottom: '12px' }}>
                    {doc.file_url && doc.mime_type?.startsWith('image/') ? (
                      <img src={doc.file_url} alt={doc.document_type} style={{ width: '100%', maxHeight: '300px', objectFit: 'contain', background: '#f8fafc' }} />
                    ) : (
                      <div style={{ height: '120px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', color: '#64748b', fontSize: '13px' }}>
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px' }}>
                          <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/>
                        </svg>
                        {doc.original_filename || 'Document'}
                      </div>
                    )}
                  </div>

                  {doc.status === 'rejected' && doc.rejection_reason && (
                    <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#DC2626' }}>Raison du rejet : {doc.rejection_reason}</p>
                  )}

                  {hasPending && doc.status === 'pending' && (
                    <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                      <button className="admin-btn admin-btn--success admin-btn--sm" onClick={() => handleReviewDocument(doc.id, 'approved')} disabled={actionLoading === doc.id}>
                        {actionLoading === doc.id ? '...' : 'Approuver'}
                      </button>
                      {showDocRejectInput === doc.id ? (
                        <div style={{ display: 'flex', gap: '6px', flex: 1, minWidth: '200px' }}>
                          <input type="text" className="admin-input" placeholder="Raison du rejet..." value={docRejectReason} onChange={(e) => setDocRejectReason(e.target.value)} />
                          <button className="admin-btn admin-btn--danger admin-btn--sm" onClick={() => { if (docRejectReason.trim()) handleReviewDocument(doc.id, 'rejected', docRejectReason); }}
                            disabled={!docRejectReason.trim() || actionLoading === doc.id} style={{ fontSize: '12px' }}>Confirmer</button>
                          <button className="admin-btn admin-btn--sm" onClick={() => { setShowDocRejectInput(null); setDocRejectReason(''); }} style={{ fontSize: '12px' }}>Annuler</button>
                        </div>
                      ) : (
                        <button className="admin-btn admin-btn--danger admin-btn--sm" onClick={() => setShowDocRejectInput(doc.id)}>Rejeter</button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {hasPending && orderedDocs.length > 0 && (
          <div style={{ padding: '16px 24px', borderTop: '1px solid var(--admin-line)', flexShrink: 0 }}>
            {showRejectInput ? (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>Raison du rejet</label>
                  <input type="text" className="admin-input" placeholder="Expliquez pourquoi la demande est rejetée..." value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
                </div>
                <div style={{ display: 'flex', gap: '6px', marginTop: '20px' }}>
                  <button className="admin-btn admin-btn--danger" onClick={handleReject} disabled={!rejectReason.trim() || actionLoading === 'reject'}>
                    {actionLoading === 'reject' ? '...' : 'Confirmer'}
                  </button>
                  <button className="admin-btn" onClick={() => { setShowRejectInput(false); setRejectReason(''); }}>Annuler</button>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                {gerant.verification_status === 'pending' && (
                  <button className="admin-btn" onClick={handleStartReview} disabled={actionLoading === 'start-review'}>
                    {actionLoading === 'start-review' ? '...' : 'Commencer la révision'}
                  </button>
                )}
                <button className="admin-btn admin-btn--success" onClick={handleApprove} disabled={!allApproved || actionLoading === 'approve'}
                  title={!allApproved ? 'Les 3 documents doivent être approuvés' : undefined}>
                  {actionLoading === 'approve' ? '...' : 'Approuver'}
                </button>
                <button className="admin-btn admin-btn--danger" onClick={() => setShowRejectInput(true)}>
                  Rejeter
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
