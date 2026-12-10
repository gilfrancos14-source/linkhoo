import { useEffect, useMemo, useState } from 'react';
import { apiAdmin, type AdminDriver } from '../../lib/adminApi';
import AdminDriverDrawer from '../../components/AdminDriverDrawer';
import { formatDate } from '../../lib/formatDate';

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

/**
 * File de vérification chauffeur : les comptes en attente (documents non
 * encore tous validés), avec accès à l'arbitrage documentaire et aux décisions
 * d'acceptation / rejet / suspension.
 */
export default function AdminDriversPage() {
  const [drivers, setDrivers] = useState<AdminDriver[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);

  const loadDrivers = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiAdmin.getPendingDrivers();
      setDrivers(data);
    } catch {
      setError('Impossible de charger la liste des chauffeurs.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDrivers();
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return drivers;
    return drivers.filter(
      (d) =>
        d.first_name?.toLowerCase().includes(q) ||
        d.last_name?.toLowerCase().includes(q) ||
        d.email?.toLowerCase().includes(q) ||
        d.phone_number?.includes(q),
    );
  }, [drivers, search]);

  const selectedDriver = drivers.find((d) => d.id === selectedDriverId) ?? null;

  const handleDriverUpdated = (updated: AdminDriver) => {
    setDrivers((prev) =>
      prev
        .map((d) => (d.id === updated.id ? updated : d))
        .filter((d) => d.status === 'pending_verification'),
    );
  };

  const renderStatus = (driver: AdminDriver) => (
    <span className={statusBadgeClass(driver.status)}>
      <span className="badge-dot" />
      {STATUS_LABELS[driver.status] || driver.status}
    </span>
  );

  return (
    <div className="dash drivers-page">
      <div className="dash-page-head">
        <h1>Chauffeurs</h1>
        <p>File de vérification : les chauffeurs en attente de validation de compte et de documents.</p>
      </div>

      {error && (
        <div className="auth-error" style={{ marginBottom: '12px' }}>
          {error}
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
              placeholder="Rechercher un chauffeur..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <span style={{ fontSize: '13px', color: 'var(--admin-ink-soft)', whiteSpace: 'nowrap' }}>
            {filtered.length} chauffeur{filtered.length > 1 ? 's' : ''} en attente
          </span>
        </div>
      </div>

      {loading ? (
        <div className="panel" style={{ padding: '40px', textAlign: 'center', color: 'var(--admin-ink-soft)' }}>
          Chargement...
        </div>
      ) : filtered.length === 0 ? (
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
                  {filtered.map((driver) => (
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
                          onClick={() => setSelectedDriverId(driver.id)}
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
            {filtered.map((driver) => (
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
                  <button type="button" className="admin-btn admin-btn--sm" onClick={() => setSelectedDriverId(driver.id)}>
                    Vérifier
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {selectedDriver && (
        <AdminDriverDrawer
          driver={selectedDriver}
          onClose={() => setSelectedDriverId(null)}
          onUpdated={handleDriverUpdated}
        />
      )}
    </div>
  );
}
