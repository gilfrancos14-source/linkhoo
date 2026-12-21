import { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { apiAdmin } from '../../lib/adminApi';

interface GoogleMapsConfig {
  enabled: boolean;
  apiKey: string;
  timeoutMs: number;
  fallbackToOsrm: boolean;
}

const EMPTY: GoogleMapsConfig = {
  enabled: false,
  apiKey: '',
  timeoutMs: 8000,
  fallbackToOsrm: true,
};

export default function AdminDistanceProviderPage() {
  const [config, setConfig] = useState<GoogleMapsConfig>({ ...EMPTY });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiAdmin.getGoogleMapsDistanceConfig();
      if (res.data) setConfig({ ...EMPTY, ...res.data });
    } catch (e: any) {
      setError(e?.message || 'Erreur lors du chargement de la configuration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const setField = <K extends keyof GoogleMapsConfig>(key: K, value: GoogleMapsConfig[K]) =>
    setConfig((prev) => ({ ...prev, [key]: value }));

  const onSave = async () => {
    setSaving(true); setError(null); setMessage(null);
    try {
      await apiAdmin.saveGoogleMapsDistanceConfig(config);
      setMessage('Configuration Google Maps enregistrée.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Erreur lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  };

  const onTest = async () => {
    setTesting(true); setError(null); setMessage(null);
    try {
      const res = await apiAdmin.testGoogleMapsDistanceConnection({
        apiKey: config.apiKey,
        timeoutMs: config.timeoutMs,
      });
      if (res.data?.success) setMessage(res.data.message || 'Connexion Google Maps OK.');
      else setError(res.data?.message || 'Échec du test Google Maps.');
    } catch (e: any) {
      setError(e?.message || 'Erreur lors du test.');
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Distance & prix taxi (Google Maps)</h1>
        <p className="mt-1 text-sm text-slate-500">
          Configurez la clé API Google Maps (Routes API) utilisée pour calculer la distance routière réelle des courses.
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-100">
          <AlertCircle size={16} /> <span>{error}</span>
        </div>
      )}
      {message && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700 ring-1 ring-emerald-100">
          <CheckCircle2 size={16} /> <span>{message}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 rounded-2xl bg-white px-6 py-8 text-sm text-slate-500 shadow-sm ring-1 ring-slate-200/70">
          <Loader2 size={16} className="animate-spin" /> Chargement...
        </div>
      ) : (
        <div className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
          <div className="flex flex-col gap-3 border-b border-slate-100 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Google Maps Routes API</h2>
              <p className="text-sm text-slate-500">
                Prioritaire lorsqu'activée et configurée ; OSRM / estimation servent de secours.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void onTest()}
                disabled={saving || testing}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50"
              >
                {testing ? <Loader2 size={15} className="animate-spin" /> : null}
                Tester la connexion
              </button>
              <button
                type="button"
                onClick={() => void onSave()}
                disabled={saving || testing}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-slate-800 disabled:opacity-50"
              >
                {saving ? <Loader2 size={15} className="animate-spin" /> : null}
                Enregistrer
              </button>
            </div>
          </div>

          <div className="space-y-5 px-6 py-6">
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={config.enabled}
                onChange={(e) => setField('enabled', e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300"
              />
              <span>
                <span className="block text-sm font-medium text-slate-900">Activer Google Maps pour la distance</span>
                <span className="block text-xs text-slate-500">
                  Si désactivé, le calcul reste sur OSRM (ou estimation).
                </span>
              </span>
            </label>

            <div>
              <label className="mb-1 block text-sm font-medium text-slate-700">Clé API Google Maps</label>
              <div className="flex gap-2">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={config.apiKey}
                  onChange={(e) => setField('apiKey', e.target.value)}
                  placeholder="AIza..."
                  autoComplete="off"
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  className="rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200"
                >
                  {showKey ? 'Masquer' : 'Afficher'}
                </button>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                La clé est chiffrée en base. Une clé existante reste affichée masquée : laissez-la telle quelle pour la conserver.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-medium text-slate-700">Délai max (ms)</label>
                <input
                  type="number"
                  min={1000}
                  max={30000}
                  step={500}
                  value={config.timeoutMs}
                  onChange={(e) => setField('timeoutMs', Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10"
                />
              </div>
            </div>

            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                checked={config.fallbackToOsrm}
                onChange={(e) => setField('fallbackToOsrm', e.target.checked)}
                className="mt-1 h-4 w-4 rounded border-slate-300"
              />
              <span>
                <span className="block text-sm font-medium text-slate-900">Fallback OSRM si Google échoue</span>
                <span className="block text-xs text-slate-500">Retente le calcul via OSRM quand Google renvoie une erreur.</span>
              </span>
            </label>

            <p className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500 ring-1 ring-slate-200/70">
              Dernier recours automatique : une estimation locale (distance à vol d'oiseau × facteur routier) est toujours
              utilisée si aucun fournisseur ne répond, pour ne jamais bloquer une course avec un prix nul.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
