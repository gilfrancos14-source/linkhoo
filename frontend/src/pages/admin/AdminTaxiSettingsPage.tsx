import { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { MARKETS } from '../../config/markets';

type Setting = { market: string; price_per_km: number; currency: string; updated_at: string | null };

export default function AdminTaxiSettingsPage() {
  const [settings, setSettings] = useState<Setting[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ settings: Setting[] }>('/admin/taxi-settings');
      setSettings(res.settings || []);
    } catch (e: any) {
      setError(e?.message || 'Erreur de chargement');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const update = async (market: string, price_per_km: number) => {
    setSaving(market);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<{ setting: Setting }>(`/admin/taxi-settings/${market}`, {
        method: 'PUT',
        body: JSON.stringify({ price_per_km }),
      });
      setSettings((prev) => prev.map((s) => (s.market === market ? res.setting : s)));
      setMessage(`Tarif ${market} mis à jour.`);
    } catch (e: any) {
      setError(e?.message || 'Erreur de sauvegarde');
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Paramètres Taxi</h1>
        <p className="text-sm text-slate-500 mt-1">Configurez le prix par kilomètre pour chaque marché.</p>
      </div>

      {error && <div className="rounded-lg bg-red-50 text-red-700 px-4 py-3 text-sm">{error}</div>}
      {message && <div className="rounded-lg bg-green-50 text-green-700 px-4 py-3 text-sm">{message}</div>}

      {loading ? (
        <div className="text-sm text-slate-500">Chargement…</div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-4 py-3">Marché</th>
                <th className="text-left px-4 py-3">Prix / km (XOF)</th>
                <th className="text-left px-4 py-3">Dernière mise à jour</th>
                <th className="text-right px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {settings.map((s) => {
                const market = MARKETS.find((m) => m.code === s.market);
                return (
                  <Row key={s.market} label={market?.label || s.market} code={s.market} value={s.price_per_km} updatedAt={s.updated_at} saving={saving === s.market} onSave={update} />
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Row({ label, code, value, updatedAt, saving, onSave }: { label: string; code: string; value: number; updatedAt: string | null; saving: boolean; onSave: (market: string, price: number) => Promise<void>; }) {
  const [price, setPrice] = useState(String(value));
  useEffect(() => { setPrice(String(value)); }, [value]);
  return (
    <tr className="border-t border-slate-100">
      <td className="px-4 py-3 font-medium text-slate-800">{label} <span className="text-slate-400">({code})</span></td>
      <td className="px-4 py-3">
        <input
          type="number"
          min={1}
          step={1}
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          className="w-40 rounded-lg border border-slate-300 px-3 py-2"
        />
      </td>
      <td className="px-4 py-3 text-slate-500">{updatedAt ? new Date(updatedAt).toLocaleString('fr-FR') : '—'}</td>
      <td className="px-4 py-3 text-right">
        <button
          type="button"
          disabled={saving}
          onClick={() => void onSave(code, Number(price))}
          className="rounded-lg bg-slate-900 text-white px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {saving ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </td>
    </tr>
  );
}
