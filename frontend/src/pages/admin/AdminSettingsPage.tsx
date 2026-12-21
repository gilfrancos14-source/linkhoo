import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { apiAdmin, type AdminData } from '../../lib/adminApi';
import AdminTaxiSettingsPage from './AdminTaxiSettingsPage';
import AdminPaymentProvidersPage from './AdminPaymentProvidersPage';
import AdminDistanceProviderPage from './AdminDistanceProviderPage';

type SettingsTabKey = 'taxi' | 'paiement' | 'distance';

interface SettingsTab {
  key: SettingsTabKey;
  label: string;
  description: string;
}

export default function AdminSettingsPage() {
  const [admin, setAdmin] = useState<AdminData | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    let cancelled = false;
    apiAdmin.getMe()
      .then((data) => { if (!cancelled) setAdmin(data); })
      .catch(() => { if (!cancelled) setAdmin(null); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, []);

  const isSuperAdmin = Boolean(admin?.is_superadmin);
  const canManageTaxi = isSuperAdmin || Boolean(admin?.permissions?.includes('gerants'));

  const tabs = useMemo<SettingsTab[]>(() => {
    const list: SettingsTab[] = [];
    if (canManageTaxi) {
      list.push({
        key: 'taxi',
        label: 'Taxi & tarifs',
        description: 'Prix au kilomètre par marché',
      });
    }
    if (isSuperAdmin) {
      list.push({
        key: 'paiement',
        label: 'Paiement',
        description: 'Clés CinetPay et PawaPay',
      });
      list.push({
        key: 'distance',
        label: 'Distance (Google Maps)',
        description: 'Clé API et fallback distance',
      });
    }
    return list;
  }, [isSuperAdmin, canManageTaxi]);

  const requestedTab = searchParams.get('tab') as SettingsTabKey | null;
  const activeTab = tabs.find((t) => t.key === requestedTab)?.key ?? tabs[0]?.key ?? null;

  const selectTab = (key: SettingsTabKey) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', key);
    setSearchParams(next, { replace: true });
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-sm text-slate-500">
        <Loader2 size={16} className="animate-spin" /> Chargement des paramètres...
      </div>
    );
  }

  if (tabs.length === 0) {
    return (
      <div className="rounded-2xl bg-white p-6 text-sm text-slate-500 shadow-sm ring-1 ring-slate-200/70">
        Vous n'avez pas accès aux paramètres.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Paramètres</h1>
        <p className="mt-1 text-sm text-slate-500">
          Toutes les configurations de la plateforme au même endroit.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 rounded-2xl bg-white p-2 shadow-sm ring-1 ring-slate-200/70">
        {tabs.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => selectTab(tab.key)}
              className={`rounded-xl px-4 py-2.5 text-left transition ${
                active
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-50 text-slate-900 hover:bg-slate-100'
              }`}
            >
              <span className="block text-sm font-medium">{tab.label}</span>
              <span className={`block text-xs ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                {tab.description}
              </span>
            </button>
          );
        })}
      </div>

      <div>
        {activeTab === 'taxi' && <AdminTaxiSettingsPage />}
        {activeTab === 'paiement' && <AdminPaymentProvidersPage />}
        {activeTab === 'distance' && <AdminDistanceProviderPage />}
      </div>
    </div>
  );
}
