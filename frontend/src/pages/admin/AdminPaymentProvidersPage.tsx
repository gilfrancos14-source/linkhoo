import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import { apiAdmin } from '../../lib/adminApi';

type ProviderName = 'cinetpay' | 'pawapay';

interface ProviderSummary {
  provider: ProviderName;
  hasConfig: boolean;
  lastUpdated: string | null;
  status: 'active' | 'inactive' | 'error';
  source?: 'db' | 'env' | 'none';
}

interface CinetpayConfig {
  apiKey: string;
  siteId: string;
  secretKey: string;
  env: 'sandbox' | 'production';
  baseUrl: string;
  timeoutMs: number;
  applyEvents: boolean;
  returnUrl?: string;
  transfer?: { apiKey: string; password: string; baseUrl: string; timeoutMs: number };
}

interface PawapayConfig {
  apiKey: string;
  merchantId: string;
  env: 'sandbox' | 'production';
  webhookSecret: string;
  baseUrl: string;
  timeoutMs: number;
  checkoutTtlMinutes: number;
  verifyCallbacks: boolean;
  applyEvents: boolean;
}

type AnyConfig = CinetpayConfig | PawapayConfig | Record<string, unknown>;

const EMPTY_CINETPAY: CinetpayConfig = {
  apiKey: '',
  siteId: '',
  secretKey: '',
  env: 'sandbox',
  baseUrl: 'https://api-checkout.cinetpay.com',
  timeoutMs: 15000,
  applyEvents: true,
  returnUrl: '',
  transfer: { apiKey: '', password: '', baseUrl: 'https://client.cinetpay.com/v1', timeoutMs: 15000 },
};

const EMPTY_PAWAPAY: PawapayConfig = {
  apiKey: '',
  merchantId: '',
  env: 'sandbox',
  webhookSecret: '',
  baseUrl: 'https://api.pawapay.io',
  timeoutMs: 15000,
  checkoutTtlMinutes: 30,
  verifyCallbacks: true,
  applyEvents: true,
};

const LABELS: Record<ProviderName, string> = { cinetpay: 'CinetPay', pawapay: 'PawaPay' };

export default function AdminPaymentProvidersPage() {
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [selected, setSelected] = useState<ProviderName>('cinetpay');
  const [config, setConfig] = useState<AnyConfig>({ ...EMPTY_CINETPAY });
  const [loading, setLoading] = useState(true);
  const [configLoading, setConfigLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  const [audits, setAudits] = useState<Array<{ id: string; provider: string; action: string; created_at: string; details: any }>>([]);

  const summary = useMemo(() => providers.find((p) => p.provider === selected), [providers, selected]);

  const loadProviders = async () => {
    setLoading(true);
    try {
      const res = await apiAdmin.getPaymentProviders();
      setProviders(res.data || []);
    } catch (e: any) {
      setError(e?.message || 'Erreur lors du chargement des providers.');
    } finally {
      setLoading(false);
    }
  };

  const loadAudits = async (provider: ProviderName) => {
    try {
      const res = await apiAdmin.getPaymentProviderAudits(provider);
      setAudits(res.data || []);
    } catch {
      setAudits([]);
    }
  };

  const loadConfig = async (provider: ProviderName) => {
    setConfigLoading(true);
    setError(null);
    try {
      const res = await apiAdmin.getPaymentProviderConfig(provider);
      if (res.data) {
        if (provider === 'cinetpay') {
          const d = res.data as Partial<CinetpayConfig>;
          setConfig({ ...EMPTY_CINETPAY, ...d, transfer: { ...EMPTY_CINETPAY.transfer, ...d.transfer } });
        } else {
          setConfig({ ...EMPTY_PAWAPAY, ...(res.data as Partial<PawapayConfig>) });
        }
      } else {
        setConfig(provider === 'cinetpay' ? { ...EMPTY_CINETPAY } : { ...EMPTY_PAWAPAY });
      }
    } catch (e: any) {
      const msg = String(e?.message || '');
      const notFound = msg.includes('CONFIG_NOT_FOUND') || msg.toLowerCase().includes('not found') || msg.includes('non trouvée') || msg.includes('404');
      if (!notFound) setError(msg || 'Erreur lors du chargement.');
      setConfig(provider === 'cinetpay' ? { ...EMPTY_CINETPAY } : { ...EMPTY_PAWAPAY });
    } finally {
      setConfigLoading(false);
    }
  };

  useEffect(() => { void loadProviders(); }, []);
  useEffect(() => { void loadConfig(selected); void loadAudits(selected); }, [selected]);

  const setField = (field: string, value: any) => setConfig((prev: any) => ({ ...prev, [field]: value }));
  const setTransfer = (field: string, value: any) => setConfig((prev: any) => ({ ...prev, transfer: { ...prev.transfer, [field]: value } }));
  const toggleSecret = (key: string) => setShowSecrets((s) => ({ ...s, [key]: !s[key] }));

  const onSave = async () => {
    setSaving(true); setError(null); setMessage(null);
    try {
      await apiAdmin.savePaymentProviderConfig(selected, config as Record<string, unknown>);
      setMessage('Configuration enregistrée.');
      await Promise.all([loadProviders(), loadConfig(selected), loadAudits(selected)]);
    } catch (e: any) {
      setError(e?.message || 'Erreur lors de la sauvegarde.');
    } finally { setSaving(false); }
  };

  const onTest = async () => {
    setTesting(true); setError(null); setMessage(null);
    try {
      const res = await apiAdmin.testPaymentProviderConnection(selected, config as Record<string, unknown>);
      if (res.data?.success) setMessage(res.data.message || 'Connexion réussie.');
      else setError(res.data?.message || 'Échec du test de connexion.');
    } catch (e: any) {
      setError(e?.message || 'Erreur lors du test.');
    } finally { setTesting(false); }
  };

  const onDelete = async () => {
    if (!window.confirm(`Supprimer la configuration ${LABELS[selected]} ?`)) return;
    setError(null); setMessage(null);
    try {
      await apiAdmin.deletePaymentProviderConfig(selected);
      setMessage('Configuration supprimée.');
      setConfig(selected === 'cinetpay' ? { ...EMPTY_CINETPAY } : { ...EMPTY_PAWAPAY });
      await Promise.all([loadProviders(), loadAudits(selected)]);
    } catch (e: any) {
      setError(e?.message || 'Erreur lors de la suppression.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Providers de paiement</h1>
        <p className="mt-1 text-sm text-slate-500">Configurer les clés CinetPay et PawaPay.</p>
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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200/70">
          <p className="mb-3 text-sm font-semibold text-slate-800">Provider</p>
          <div className="space-y-2">
            {(['cinetpay', 'pawapay'] as ProviderName[]).map((p) => {
              const s = providers.find((x) => x.provider === p);
              const active = selected === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => { setSelected(p); setError(null); setMessage(null); }}
                  className={`w-full rounded-xl px-4 py-3 text-left transition ${active ? 'bg-slate-900 text-white shadow-sm' : 'bg-slate-50 text-slate-900 ring-1 ring-slate-200/70 hover:bg-slate-100'}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className={`font-medium ${active ? 'text-white' : 'text-slate-900'}`}>{LABELS[p]}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${active ? 'bg-white/15 text-white' : s?.hasConfig ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-white text-slate-500 ring-1 ring-slate-200'}`}>
                      {s?.hasConfig ? 'Configuré' : 'Non configuré'}
                    </span>
                  </div>
                  <p className={`mt-1 text-xs ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                    {s?.lastUpdated ? `Mis à jour : ${new Date(s.lastUpdated).toLocaleString('fr-FR')}` : 'Aucune configuration'}
                  </p>
                </button>
              );
            })}
          </div>
          {loading && <p className="mt-3 text-xs text-slate-500">Chargement...</p>}
        </div>

        <div className="rounded-2xl bg-white shadow-sm ring-1 ring-slate-200/70">
          <div className="flex flex-col gap-3 border-b border-slate-100 px-6 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">{LABELS[selected]}</h2>
              <p className="text-sm text-slate-500">
                {summary?.hasConfig ? `Configuré • Dernière mise à jour : ${new Date(summary.lastUpdated || '').toLocaleString('fr-FR')}` : 'Non configuré'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void onTest()} disabled={testing || saving || configLoading} className="inline-flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-200 disabled:opacity-50">
                {testing ? <Loader2 size={15} className="animate-spin" /> : null}
                Tester
              </button>
              <button type="button" onClick={() => void onDelete()} disabled={testing || saving || configLoading} className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50">
                Supprimer
              </button>
              <button type="button" onClick={() => void onSave()} disabled={testing || saving || configLoading} className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-slate-800 disabled:opacity-50">
                {saving ? <Loader2 size={15} className="animate-spin" /> : null}
                Enregistrer
              </button>
            </div>
          </div>

          <div className="p-6">
            {configLoading ? (
              <p className="text-sm text-slate-500">Chargement de la configuration...</p>
            ) : selected === 'cinetpay' ? (
              <CinetpayForm config={config as CinetpayConfig} setField={setField} setTransfer={setTransfer} showSecrets={showSecrets} toggleSecret={toggleSecret} />
            ) : (
              <PawapayForm config={config as PawapayConfig} setField={setField} showSecrets={showSecrets} toggleSecret={toggleSecret} />
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200/70">
          <p className="mb-3 text-sm font-semibold text-slate-800">Historique (audit)</p>
          {audits.length === 0 ? (
            <p className="text-sm text-slate-500">Aucun changement enregistr?.</p>
          ) : (
            <div className="space-y-2">
              {audits.slice(0,8).map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 text-sm">
                  <div>
                    <span className="font-medium text-slate-800">{a.action}</span>
                    <span className="ml-2 text-slate-500">{new Date(a.created_at).toLocaleString('fr-FR')}</span>
                  </div>
                  <span className="text-xs text-slate-500">{a.details?.success === true ? 'OK' : a.details?.success === false ? '?chec' : ''}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`w-full rounded-xl border-0 bg-slate-50 px-4 py-3 text-sm text-slate-900 ring-1 ring-slate-200 outline-none transition placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-900/10 ${props.className || ''}`} />;
}

function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={`w-full rounded-xl border-0 bg-slate-50 px-4 py-3 text-sm text-slate-900 ring-1 ring-slate-200 outline-none transition focus:bg-white focus:ring-2 focus:ring-slate-900/10 ${props.className || ''}`} />;
}

function SecretInput({ value, onChange, placeholder, revealed, onToggle }: { value: string; onChange: (v: string) => void; placeholder?: string; revealed: boolean; onToggle: () => void }) {
  return (
    <div className="relative">
      <Input type={revealed ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="pr-10" />
      <button type="button" onClick={onToggle} className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-400 hover:text-slate-700">
        {revealed ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

function CinetpayForm({ config, setField, setTransfer, showSecrets, toggleSecret }: { config: CinetpayConfig; setField: (k: string, v: any) => void; setTransfer: (k: string, v: any) => void; showSecrets: Record<string, boolean>; toggleSecret: (k: string) => void; }) {
  return (
    <div className="space-y-8">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">Checkout</h3>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="API Key"><Input value={config.apiKey || ''} onChange={(e) => setField('apiKey', e.target.value)} /></Field>
          <Field label="Site ID"><Input value={config.siteId || ''} onChange={(e) => setField('siteId', e.target.value)} /></Field>
          <Field label="Secret Key" hint="Laisser vide ou ******** pour conserver le secret existant.">
            <SecretInput value={config.secretKey || ''} onChange={(v) => setField('secretKey', v)} revealed={!!showSecrets['secretKey']} onToggle={() => toggleSecret('secretKey')} />
          </Field>
          <Field label="Environnement">
            <Select value={config.env || 'sandbox'} onChange={(e) => setField('env', e.target.value)}>
              <option value="sandbox">Sandbox</option>
              <option value="production">Production</option>
            </Select>
          </Field>
          <Field label="Base URL"><Input value={config.baseUrl || ''} onChange={(e) => setField('baseUrl', e.target.value)} /></Field>
          <Field label="Timeout (ms)"><Input type="number" min={1000} value={config.timeoutMs ?? 15000} onChange={(e) => setField('timeoutMs', Number(e.target.value))} /></Field>
          <Field label="Return URL (optionnel)"><Input value={config.returnUrl || ''} onChange={(e) => setField('returnUrl', e.target.value)} /></Field>
          <label className="flex items-center gap-2 self-end pb-3 text-sm text-slate-700">
            <input type="checkbox" checked={!!config.applyEvents} onChange={(e) => setField('applyEvents', e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
            Appliquer les événements webhook
          </label>
        </div>
      </div>

      <div className="border-t border-slate-100 pt-8">
        <h3 className="text-sm font-semibold text-slate-900">Transferts</h3>
        <p className="mt-1 text-sm text-slate-500">Pour les remboursements, reversements gérants et retraits chauffeurs.</p>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="Transfer API Key"><Input value={config.transfer?.apiKey || ''} onChange={(e) => setTransfer('apiKey', e.target.value)} /></Field>
          <Field label="Transfer Password" hint="Laisser vide ou ******** pour conserver le secret existant.">
            <SecretInput value={config.transfer?.password || ''} onChange={(v) => setTransfer('password', v)} revealed={!!showSecrets['transferPassword']} onToggle={() => toggleSecret('transferPassword')} />
          </Field>
          <Field label="Transfer Base URL"><Input value={config.transfer?.baseUrl || ''} onChange={(e) => setTransfer('baseUrl', e.target.value)} /></Field>
          <Field label="Transfer Timeout (ms)"><Input type="number" min={1000} value={config.transfer?.timeoutMs ?? 15000} onChange={(e) => setTransfer('timeoutMs', Number(e.target.value))} /></Field>
        </div>
      </div>
    </div>
  );
}

function PawapayForm({ config, setField, showSecrets, toggleSecret }: { config: PawapayConfig; setField: (k: string, v: any) => void; showSecrets: Record<string, boolean>; toggleSecret: (k: string) => void; }) {
  return (
    <div className="space-y-8">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">Configuration PawaPay</h3>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="API Key" hint="Laisser vide ou ******** pour conserver le secret existant.">
            <SecretInput value={config.apiKey || ''} onChange={(v) => setField('apiKey', v)} revealed={!!showSecrets['apiKey']} onToggle={() => toggleSecret('apiKey')} />
          </Field>
          <Field label="Merchant ID"><Input value={config.merchantId || ''} onChange={(e) => setField('merchantId', e.target.value)} /></Field>
          <Field label="Webhook Secret" hint="Laisser vide ou ******** pour conserver le secret existant.">
            <SecretInput value={config.webhookSecret || ''} onChange={(v) => setField('webhookSecret', v)} revealed={!!showSecrets['webhookSecret']} onToggle={() => toggleSecret('webhookSecret')} />
          </Field>
          <Field label="Environnement">
            <Select value={config.env || 'sandbox'} onChange={(e) => setField('env', e.target.value)}>
              <option value="sandbox">Sandbox</option>
              <option value="production">Production</option>
            </Select>
          </Field>
          <Field label="Base URL"><Input value={config.baseUrl || ''} onChange={(e) => setField('baseUrl', e.target.value)} /></Field>
          <Field label="Timeout (ms)"><Input type="number" min={1000} value={config.timeoutMs ?? 15000} onChange={(e) => setField('timeoutMs', Number(e.target.value))} /></Field>
          <Field label="Checkout TTL (minutes)"><Input type="number" min={3} max={60} value={config.checkoutTtlMinutes ?? 30} onChange={(e) => setField('checkoutTtlMinutes', Number(e.target.value))} /></Field>
          <label className="flex items-center gap-2 self-end pb-3 text-sm text-slate-700">
            <input type="checkbox" checked={!!config.verifyCallbacks} onChange={(e) => setField('verifyCallbacks', e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
            V?rifier les callbacks
          </label>
          <label className="flex items-center gap-2 self-end pb-3 text-sm text-slate-700">
            <input type="checkbox" checked={!!config.applyEvents} onChange={(e) => setField('applyEvents', e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
            Appliquer les ?v?nements webhook
          </label>
        </div>
      </div>
    </div>
  );
}
