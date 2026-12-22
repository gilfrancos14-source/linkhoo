import { useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { apiAdmin } from '../../lib/adminApi';

type GoogleMapsConfig = { enabled: boolean; apiKey: string; browserApiKey: string; mobileApiKey: string; iosApiKey: string; timeoutMs: number };
type OrsConfig = { enabled: boolean; apiKey: string; timeoutMs: number; baseUrl: string; mode: 'off' | 'fallback' | 'primary_africa' };
const EMPTY_G: GoogleMapsConfig = { enabled: false, apiKey: '', browserApiKey: '', mobileApiKey: '', iosApiKey: '', timeoutMs: 8000 };
const EMPTY_O: OrsConfig = { enabled: false, apiKey: '', timeoutMs: 8000, baseUrl: 'https://api.heigit.org/openrouteservice', mode: 'primary_africa' };

function Field({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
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
  const [config, setConfig] = useState<GoogleMapsConfig>({ ...EMPTY_G });
  const [ors, setOrs] = useState<OrsConfig>({ ...EMPTY_O });
  const [loading, setLoading] = useState(true);
  const [metrics, setMetrics] = useState<any>(null);
  const [loadingMetrics, setLoadingMetrics] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [savingOrs, setSavingOrs] = useState(false);
  const [testingOrs, setTestingOrs] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [showOrsKey, setShowOrsKey] = useState(false);

  const loadMetrics = async () => {
    setLoadingMetrics(true);
    try {
      const res = await apiAdmin.getDistanceProviderMetrics();
      setMetrics(res.data || null);
    } catch {
      // m?triques non bloquantes
    } finally { setLoadingMetrics(false); }
  };

  const load = async () => {
    setLoading(true); setError(null);
    try {
      const [g, o] = await Promise.all([apiAdmin.getGoogleMapsDistanceConfig(), apiAdmin.getOpenRouteServiceConfig()]);
      if (g.data) setConfig({ ...EMPTY_G, ...g.data });
      if (o.data) setOrs({ ...EMPTY_O, ...o.data });
      void loadMetrics();
    } catch (e: any) { setError(e?.message || 'Erreur lors du chargement de la configuration.'); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, []);

  const setField = <K extends keyof GoogleMapsConfig>(key: K, value: GoogleMapsConfig[K]) => setConfig((p) => ({ ...p, [key]: value }));
  const setOrsField = <K extends keyof OrsConfig>(key: K, value: OrsConfig[K]) => setOrs((p) => ({ ...p, [key]: value }));
  const run = async (fn: () => Promise<void>, setBusy: (v: boolean) => void) => {
    setBusy(true); setError(null); setMessage(null);
    try { await fn(); } catch (e: any) { setError(e?.message || 'Erreur.'); } finally { setBusy(false); }
  };

  const onSave = () => run(async () => { await apiAdmin.saveGoogleMapsDistanceConfig(config); setMessage('Configuration Google Maps enregistrée.'); await load(); }, setSaving);
  const onTest = () => run(async () => {
    const res = await apiAdmin.testGoogleMapsDistanceConnection({ apiKey: config.apiKey, timeoutMs: config.timeoutMs });
    if (res.data?.success) setMessage(res.data.message || 'Connexion Google Maps OK.'); else setError(res.data?.message || 'Échec du test Google Maps.');
  }, setTesting);
  const onSaveOrs = () => run(async () => { await apiAdmin.saveOpenRouteServiceConfig(ors); setMessage('Configuration OpenRouteService enregistrée.'); await load(); }, setSavingOrs);
  const onTestOrs = () => run(async () => {
    const res = await apiAdmin.testOpenRouteServiceConnection({ apiKey: ors.apiKey, timeoutMs: ors.timeoutMs, baseUrl: ors.baseUrl });
    if (res.data?.success) setMessage(res.data.message || 'Connexion OpenRouteService OK.'); else setError(res.data?.message || 'Échec du test OpenRouteService.');
  }, setTestingOrs);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Distance & prix taxi</h1>
        <p className="mt-1 text-sm text-slate-500">Configurez les fournisseurs de distance (OpenRouteService / Google Maps) utilisés pour le calcul du prix taxi.</p>
      </div>

      {error && <div className="flex items-center gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-100"><AlertCircle size={16} /><span>{error}</span></div>}
      {message && <div className="flex items-center gap-2 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700 ring-1 ring-emerald-100"><CheckCircle2 size={16} /><span>{message}</span></div>}

      {loading ? (
        <div className="rounded-2xl bg-white p-8 text-sm text-slate-500 shadow-sm ring-1 ring-slate-200/70">Chargement…</div>
      ) : (
        <>
          <div className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
            <div className="flex flex-col gap-3 border-b border-slate-100 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">OpenRouteService (recommandé marchés africains)</h2>
                <p className="text-sm text-slate-500">Primaire pour les marchés africains quand activé (fallback Google possible).</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void onTestOrs()} disabled={savingOrs || testingOrs} className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50">
                  {testingOrs ? <Loader2 size={15} className="animate-spin" /> : null}Tester
                </button>
                <button type="button" onClick={() => void onSaveOrs()} disabled={savingOrs || testingOrs} className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-50">
                  {savingOrs ? <Loader2 size={15} className="animate-spin" /> : null}Enregistrer
                </button>
              </div>
            </div>
            <div className="space-y-5 p-6">
              <label className="flex items-start gap-3">
                <input type="checkbox" checked={ors.enabled} onChange={(e) => setOrsField('enabled', e.target.checked)} className="mt-1 h-4 w-4 rounded border-slate-300" />
                <span>
                  <span className="block text-sm font-medium text-slate-900">Activer OpenRouteService</span>
                  <span className="block text-xs text-slate-500">Utilisé pour le calcul de distance/prix taxi (routing voiture).</span>
                </span>
              </label>
              <Field label="Mode">
                <select value={ors.mode} onChange={(e) => setOrsField('mode', e.target.value as OrsConfig['mode'])} className={inputCls + ' max-w-md'}>
                  <option value="primary_africa">Primaire pour les marchés africains (recommandé)</option>
                  <option value="fallback">Fallback (Google primaire, ORS secours)</option>
                  <option value="off">Désactivé (ignoré)</option>
                </select>
              </Field>
              <Field label="Clé API OpenRouteService (secrète)" hint="Utilisée uniquement par le backend. Obtenez-la sur openrouteservice.org.">
                <div className="flex gap-2">
                  <input type={showOrsKey ? 'text' : 'password'} value={ors.apiKey} onChange={(e) => setOrsField('apiKey', e.target.value)} placeholder="Clé ORS..." className={`min-w-0 flex-1 ${inputCls}`} />
                  <button type="button" onClick={() => setShowOrsKey((v) => !v)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">{showOrsKey ? 'Masquer' : 'Afficher'}</button>
                </div>
              </Field>
              <Field label="URL API (avancé)" hint="Par défaut : https://api.heigit.org/openrouteservice">
                <input type="text" value={ors.baseUrl} onChange={(e) => setOrsField('baseUrl', e.target.value)} className={inputCls} />
              </Field>
              <Field label="Timeout (ms)">
                <input type="number" min={1000} max={30000} step={500} value={ors.timeoutMs} onChange={(e) => setOrsField('timeoutMs', Number(e.target.value) || 8000)} className={`${inputCls} max-w-xs`} />
              </Field>
            </div>
          </div>

          <div className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
            <div className="flex flex-col gap-3 border-b border-slate-100 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Google Maps</h2>
                <p className="text-sm text-slate-500">Distance/ETA serveur + géocodage + cartes (clés publiques web/mobile).</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void onTest()} disabled={saving || testing} className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50">
                  {testing ? <Loader2 size={15} className="animate-spin" /> : null}Tester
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
                  <span className="block text-sm font-medium text-slate-900">Activer Google Maps (distance/ETA/géocodage/cartes)</span>
                  <span className="block text-xs text-slate-500">Peut servir de fallback si ORS est indisponible. Si aucun fournisseur n'est disponible, le prix taxi échoue explicitement.</span>
                </span>
              </label>
              <Field label="Clé serveur (Routes / Geocoding) — secrète" hint="Utilisée uniquement par le backend. Ne jamais restreindre par domaine navigateur.">
                <div className="flex gap-2">
                  <input type={showKey ? 'text' : 'password'} value={config.apiKey} onChange={(e) => setField('apiKey', e.target.value)} placeholder="AIza..." className={`min-w-0 flex-1 ${inputCls}`} />
                  <button type="button" onClick={() => setShowKey((v) => !v)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50">{showKey ? 'Masquer' : 'Afficher'}</button>
                </div>
              </Field>
              <Field label="Clé navigateur (site web / carte admin)" hint="Clé publique restreinte aux domaines du site.">
                <input type="text" value={config.browserApiKey} onChange={(e) => setField('browserApiKey', e.target.value)} placeholder="AIza..." className={inputCls} />
              </Field>
              <Field label="Clé application mobile Android (chauffeur)" hint={<>Clé publique restreinte au package Android <span className="font-mono">com.ilehya.taxi.driver</span> (et SHA-1).</>}>
                <input type="text" value={config.mobileApiKey} onChange={(e) => setField('mobileApiKey', e.target.value)} placeholder="AIza..." className={inputCls} />
              </Field>
              <Field label="Clé application mobile iOS (chauffeur)" hint="Clé publique restreinte à l'app iOS.">
                <input type="text" value={config.iosApiKey} onChange={(e) => setField('iosApiKey', e.target.value)} placeholder="AIza..." className={inputCls} />
              </Field>
              <Field label="Timeout (ms)">
                <input type="number" min={1000} max={30000} step={500} value={config.timeoutMs} onChange={(e) => setField('timeoutMs', Number(e.target.value) || 8000)} className={`${inputCls} max-w-xs`} />
              </Field>
            </div>
          </div>

          <div className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-5">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Monitoring / quotas (phase 3)</h2>
                <p className="text-sm text-slate-500">Compteurs locaux du processus API (r?initialis?s au red?marrage). Surveille les ?checs/quota et les fallbacks.</p>
              </div>
              <button type="button" onClick={() => void loadMetrics()} disabled={loadingMetrics} className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50">
                {loadingMetrics ? <Loader2 size={15} className="animate-spin" /> : null}Rafra?chir
              </button>
            </div>
            <div className="p-6">
              {!metrics ? (
                <p className="text-sm text-slate-500">Aucune m?trique charg?e.</p>
              ) : (
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-3">
                    {(['ors', 'google'] as const).map((name) => {
                      const p = metrics.providers?.[name] || {};
                      return (
                        <div key={name} className="rounded-xl border border-slate-200 p-4">
                          <div className="mb-2 flex items-center justify-between">
                            <span className="text-sm font-semibold text-slate-900">{name === 'ors' ? 'OpenRouteService' : 'Google Maps'}</span>
                            <span className={`rounded-full px-2 py-0.5 text-xs ${(p.quotaErrors || 0) > 0 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                              {(p.quotaErrors || 0) > 0 ? `quota: ${p.quotaErrors}` : 'quota OK'}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-slate-600">
                            <span>Total</span><span className="font-medium text-slate-900">{p.total ?? 0}</span>
                            <span>Succ?s</span><span className="font-medium text-emerald-700">{p.success ?? 0}</span>
                            <span>?checs</span><span className="font-medium text-red-700">{p.failure ?? 0}</span>
                            <span>Derni?re dur?e</span><span className="font-medium text-slate-900">{p.lastDurationMs != null ? `${p.lastDurationMs} ms` : '-'}</span>
                          </div>
                          {p.lastError ? <p className="mt-2 text-xs text-red-600 break-words">Derni?re erreur: {String(p.lastError)}</p> : null}
                          {p.lastQuotaAt ? <p className="mt-1 text-xs text-amber-700">Dernier quota/rate-limit: {new Date(p.lastQuotaAt).toLocaleString()}</p> : null}
                        </div>
                      );
                    })}
                    <div className="rounded-xl border border-slate-200 p-4">
                      <div className="mb-2 text-sm font-semibold text-slate-900">Fallbacks</div>
                      <div className="text-2xl font-bold text-slate-900">{metrics.fallbackCount ?? 0}</div>
                      <p className="mt-1 text-xs text-slate-500">Nombre de requ?tes ayant bascul? sur un fournisseur secondaire.</p>
                      <p className="mt-2 text-xs text-slate-500">Depuis: {metrics.startedAt ? new Date(metrics.startedAt).toLocaleString() : '-'}</p>
                    </div>
                  </div>
                  {Array.isArray(metrics.recentEvents) && metrics.recentEvents.length > 0 ? (
                    <div>
                      <div className="mb-2 text-sm font-medium text-slate-700">?v?nements r?cents</div>
                      <div className="max-h-56 overflow-auto rounded-xl border border-slate-200">
                        <table className="min-w-full text-xs">
                          <thead className="bg-slate-50 text-slate-600">
                            <tr>
                              <th className="px-3 py-2 text-left">Heure</th>
                              <th className="px-3 py-2 text-left">Provider</th>
                              <th className="px-3 py-2 text-left">March?</th>
                              <th className="px-3 py-2 text-left">Statut</th>
                              <th className="px-3 py-2 text-left">D?tail</th>
                            </tr>
                          </thead>
                          <tbody>
                            {metrics.recentEvents.slice(0, 15).map((ev: any, i: number) => (
                              <tr key={i} className="border-t border-slate-100">
                                <td className="px-3 py-2 text-slate-600">{ev.at ? new Date(ev.at).toLocaleTimeString() : '-'}</td>
                                <td className="px-3 py-2 font-medium text-slate-900">{ev.provider}{ev.fallbackFrom ? ` (fallback de ${ev.fallbackFrom})` : ''}</td>
                                <td className="px-3 py-2 text-slate-600">{ev.market || '-'}</td>
                                <td className={`px-3 py-2 ${ev.ok ? 'text-emerald-700' : 'text-red-700'}`}>{ev.ok ? 'OK' : (ev.quotaHit ? 'QUOTA/RATE-LIMIT' : 'ERREUR')}</td>
                                <td className="px-3 py-2 text-slate-600">{ev.ok ? `${ev.durationMs ?? '-'} ms` : String(ev.error || '-')}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
