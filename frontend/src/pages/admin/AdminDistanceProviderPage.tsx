import { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { apiAdmin } from '../../lib/adminApi';

type GoogleMapsConfig = { enabled: boolean; apiKey: string; browserApiKey: string; mobileApiKey: string; iosApiKey: string; timeoutMs: number };
const EMPTY: GoogleMapsConfig = { enabled: false, apiKey: '', browserApiKey: '', mobileApiKey: '', iosApiKey: '', timeoutMs: 8000 };

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-medium text-slate-700">{label}</label>
      {children}
      {hint ? <p className="mt-1.5 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}
const inputCls = 'w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-900 focus:border-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-100';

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

  const setField = <K extends keyof GoogleMapsConfig>(key: K, value: GoogleMapsConfig[K]) => setConfig((p) => ({ ...p, [key]: value }));
  const run = async (fn: () => Promise<void>, setBusy: (v: boolean) => void) => {
    setBusy(true); setError(null); setMessage(null);
    try { await fn(); } catch (e: any) { setError(e?.message || 'Erreur.'); } finally { setBusy(false); }
  };

  const onSave = () => run(async () => { await apiAdmin.saveGoogleMapsDistanceConfig(config); setMessage('Configuration Google Maps enregistrée.'); await load(); }, setSaving);
  const onTest = () => run(async () => {
    const res = await apiAdmin.testGoogleMapsDistanceConnection({ apiKey: config.apiKey, timeoutMs: config.timeoutMs });
    if (res.data?.success) setMessage(res.data.message || 'Connexion Google Maps OK.'); else setError(res.data?.message || 'Échec du test Google Maps.');
  }, setTesting);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Distance & prix taxi (Google Maps)</h1>
        <p className="mt-1 text-sm text-slate-500">Configurez les clés Google Maps utilisées pour le calcul de distance (serveur) et l’affichage des cartes (site/app).</p>
      </div>

      {error && <div className="flex items-center gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-100"><AlertCircle size={16} /><span>{error}</span></div>}
      {message && <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700 ring-1 ring-emerald-100"><CheckCircle2 size={16} /><span>{message}</span></div>}

      {loading ? (
        <div className="rounded-2xl bg-white p-8 text-sm text-slate-500 shadow-sm ring-1 ring-slate-200/70">Chargement…</div>
      ) : (
        <div className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
          <div className="flex flex-col gap-3 border-b border-slate-100 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">Google Maps</h2>
              <p className="text-sm text-slate-500">Les clés sont enregistrées par l’administrateur (pas besoin du développeur).</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void onTest()} disabled={saving || testing} className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50">
                {testing ? <Loader2 size={15} className="animate-spin" /> : null}Tester la connexion
              </button>
              <button type="button" onClick={() => void onSave()} disabled={saving || testing} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
                {saving ? <Loader2 size={15} className="animate-spin" /> : null}Enregistrer
              </button>
            </div>
          </div>

          <div className="space-y-5 p-6">
            <label className="flex items-start gap-3">
              <input type="checkbox" checked={config.enabled} onChange={(e) => setField('enabled', e.target.checked)} className="mt-1 h-4 w-4 rounded border-slate-300" />
              <span>
                <span className="block text-sm font-medium text-slate-900">Activer Google Maps pour la distance taxi</span>
                <span className="block text-xs text-slate-500">Si désactivé, le calcul de distance échoue et aucune course ne peut être créée.</span>
              </span>
            </label>

            <Field label="Clé serveur (Routes / Geocoding) — secrète" hint="Utilisée uniquement par le backend (calcul de distance/ETA/géocodage). Ne jamais restreindre par domaine navigateur.">
              <div className="flex gap-2">
                <input type={showKey ? 'text' : 'password'} value={config.apiKey} onChange={(e) => setField('apiKey', e.target.value)} placeholder="AIza..." className={`min-w-0 flex-1 ${inputCls}`} />
                <button type="button" onClick={() => setShowKey((v) => !v)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">{showKey ? 'Masquer' : 'Afficher'}</button>
              </div>
            </Field>

            <Field label="Clé navigateur (site web / carte admin)" hint="Clé publique restreinte aux domaines du site. Active l’affichage Google Maps sur le site.">
              <input type="text" value={config.browserApiKey} onChange={(e) => setField('browserApiKey', e.target.value)} placeholder="AIza... (clé restreinte aux domaines linkehoo.com)" className={inputCls} />
            </Field>

            <Field label="Clé application mobile Android (chauffeur)" hint={<>Clé publique restreinte au package Android <span className="font-mono">com.ilehya.taxi.driver</span> (et empreinte SHA-1). L’app la récupère automatiquement.</>}>
              <input type="text" value={config.mobileApiKey} onChange={(e) => setField('mobileApiKey', e.target.value)} placeholder="AIza... (clé restreinte au package Android + SHA-1)" className={inputCls} />
            </Field>

            <Field label="Clé application mobile iOS (chauffeur)" hint="Clé publique pour la version iOS de l’app chauffeur. L’app la récupère automatiquement au démarrage.">
              <input type="text" value={config.iosApiKey} onChange={(e) => setField('iosApiKey', e.target.value)} placeholder="AIza... (clé restreinte à l'app iOS)" className={inputCls} />
            </Field>

            <Field label="Timeout (ms)">
              <input type="number" min={1000} max={30000} step={500} value={config.timeoutMs} onChange={(e) => setField('timeoutMs', Number(e.target.value) || 8000)} className={`${inputCls} max-w-xs`} />
            </Field>

            <p className="rounded-xl bg-slate-50 px-4 py-3 text-xs text-slate-500 ring-1 ring-slate-200/70">
              Sans Google activé ou en cas d'erreur API, le calcul échoue explicitement (aucune course n'est créée avec un prix arbitraire). Activez Google Maps et vérifiez la clé avant d'ouvrir les réservations taxi.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
