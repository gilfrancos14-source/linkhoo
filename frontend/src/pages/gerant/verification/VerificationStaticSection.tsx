import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CircleDot,
  FileText,
  Headset,
  IdCard,
  Lightbulb,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import { useOnlineStatus } from '../../../hooks/useOnlineStatus';
import GerantPageFrame from '../../../components/gerant/chrome/GerantPageFrame';
import {
  apiGerants,
  apiUpload,
  type GerantData,
  type VerificationDocument,
  type VerificationStatusResponse,
} from '../../../lib/api';

interface VerificationStaticSectionProps {
  gerantPath: string;
}

type DocKey = 'national_id' | 'proof_of_address' | 'selfie';

interface DocState {
  file: File | null;
  preview: string | null;
  uploading: boolean;
  uploaded: VerificationDocument | null;
  error: string | null;
}

type DocStates = Record<DocKey, DocState>;

const EMPTY_DOC: DocState = { file: null, preview: null, uploading: false, uploaded: null, error: null };
const EMPTY_DOCS: DocStates = { national_id: { ...EMPTY_DOC }, proof_of_address: { ...EMPTY_DOC }, selfie: { ...EMPTY_DOC } };

interface PersonalInfoForm {
  prenom: string;
  nom: string;
  date_of_birth: string;
  nationality: string;
  phone: string;
  address: string;
}
type PersonalInfoFields = { [K in keyof PersonalInfoForm]?: string | null };

const EMPTY_PERSONAL_INFO: PersonalInfoForm = { prenom: '', nom: '', date_of_birth: '', nationality: '', phone: '', address: '' };

const PERSONAL_INFO_FIELDS = [
  ['prenom', 'Prénom', 'text', 'Ex. Awa', 'given-name'],
  ['nom', 'Nom', 'text', 'Ex. Kouassi', 'family-name'],
  ['date_of_birth', 'Date de naissance', 'date', '', 'bday'],
  ['nationality', 'Nationalité', 'text', 'Ex. Ivoirienne', 'country-name'],
  ['phone', 'Téléphone', 'tel', 'Ex. +225 07 00 00 00', 'tel'],
] as const;

function isPersonalInfoComplete(info: PersonalInfoFields): boolean {
  return Object.values(info).every((value) => Boolean(value?.trim()));
}

function personalInfoFromGerant(gerant: GerantData): PersonalInfoForm {
  return {
    prenom: gerant.prenom ?? '',
    nom: gerant.nom ?? '',
    date_of_birth: gerant.date_of_birth?.slice(0, 10) ?? '',
    nationality: gerant.nationality ?? '',
    phone: gerant.phone ?? '',
    address: gerant.address ?? '',
  };
}

const MAX_FILE_SIZE = 5 * 1024 * 1024;

function IdPreview() {
  return (
    <div className="h-[56px] overflow-hidden rounded-md">
      <svg viewBox="0 0 114 56" preserveAspectRatio="xMidYMid slice" className="h-full w-full" aria-label="Aperçu de la pièce d'identité">
        <defs><linearGradient id="verif-id-gradient" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#D9E0EF" /><stop offset="1" stopColor="#A9B7D6" /></linearGradient></defs>
        <rect width="114" height="56" fill="url(#verif-id-gradient)" />
        <rect x="6" y="4" width="64" height="4" rx="1" fill="#4E5F8A" opacity=".65" />
        <rect x="8" y="13" width="30" height="38" rx="2" fill="#EDEFF5" />
        <circle cx="23" cy="26" r="7" fill="#7A6860" />
        <path d="M11 51c1-9 6-12 12-12s11 3 12 12z" fill="#55607C" />
      </svg>
    </div>
  );
}
function AddressPreview() {
  return (
    <div className="h-[56px] overflow-hidden rounded-md">
      <svg viewBox="0 0 114 56" preserveAspectRatio="xMidYMid slice" className="h-full w-full" aria-label="Aperçu du justificatif">
        <rect width="114" height="56" fill="#E9EDF4" /><rect x="4" y="0" width="106" height="56" fill="#fff" />
        <rect x="8" y="5" width="16" height="6" rx="1" fill="#7C8DB3" /><rect x="74" y="5" width="30" height="3" rx="1" fill="#9AA7C4" />
        <g fill="#B8C1D6"><rect x="8" y="18" width="52" height="2" rx="1" /><rect x="8" y="23" width="44" height="2" rx="1" /><rect x="8" y="28" width="56" height="2" rx="1" /></g>
      </svg>
    </div>
  );
}
function SelfiePreview() {
  return (
    <div className="h-[70px] overflow-hidden rounded-md">
      <svg viewBox="0 14 100 61" preserveAspectRatio="xMidYMid slice" className="h-full w-full" aria-label="Aperçu du selfie">
        <rect width="100" height="100" fill="#E4E5E8" /><path d="M6 100c2-22 20-28 44-28s42 6 44 28z" fill="#17171A" />
        <path d="M41 56h18v20c-4 5-14 5-18 0z" fill="#5A3827" /><ellipse cx="50" cy="42" rx="17" ry="21" fill="#6B4430" />
        <path d="M32.5 38c-1-15 7-22 17.5-22s18.5 7 17.5 22c-3-7-9-10-17.5-10s-14.5 3-17.5 10z" fill="#111" />
        <ellipse cx="43" cy="42" rx="1.6" ry="1.2" fill="#1B120D" /><ellipse cx="57" cy="42" rx="1.6" ry="1.2" fill="#1B120D" />
        <path d="M42 51q8 8 16 0z" fill="#fff" />
      </svg>
    </div>
  );
}

const STEPS = [
  { title: 'Informations personnelles', description: 'Vos coordonnées et identité' },
  { title: 'Documents', description: "Pièce d'identité et justificatifs" },
];

const DOC_CONFIGS = [
  { key: 'national_id' as const, title: "Pièce d'identité", description: "Téléchargez une photo claire de votre pièce d'identité (carte nationale, passeport ou permis de conduire).", accept: '.jpg,.jpeg,.png,.pdf', formats: 'Formats acceptés : JPG, PNG, PDF', icon: IdCard, preview: <IdPreview /> },
  { key: 'proof_of_address' as const, title: 'Justificatif de domicile', description: 'Téléchargez une facture récente (électricité, eau, internet) ou un document officiel à votre nom.', accept: '.jpg,.jpeg,.png,.pdf', formats: 'Formats acceptés : JPG, PNG, PDF', icon: FileText, preview: <AddressPreview /> },
  { key: 'selfie' as const, title: 'Photo de vous', description: 'Prenez un selfie clair pour confirmer que vous êtes bien le propriétaire du compte.', accept: '.jpg,.jpeg,.png', formats: 'Formats acceptés : JPG, PNG', icon: Camera, preview: <SelfiePreview /> },
];

const INPUT_CLASS = 'mt-2 flex h-11 w-full rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-3.5 text-body-sm text-light-primary outline-none transition placeholder:text-light-on-surface-variant/60 focus:border-light-primary focus:ring-2 focus:ring-light-primary/10 disabled:cursor-not-allowed disabled:bg-light-surface-container disabled:text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface dark:focus:border-dark-primary dark:focus:ring-dark-primary/10';
const INPUT_RO_CLASS = 'mt-2 flex h-11 w-full rounded-lg border border-light-outline-variant bg-light-surface-container px-3.5 text-body-sm text-light-on-surface-variant dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant';
const LABEL_CLASS = 'block font-label text-label-md text-light-primary dark:text-dark-on-surface';

export default function VerificationStaticSection({ gerantPath }: VerificationStaticSectionProps) {
  const online = useOnlineStatus();
  const [gerant, setGerant] = useState<GerantData | null>(null);
  const [verificationStatus, setVerificationStatus] = useState<VerificationStatusResponse | null>(null);
  const [docs, setDocs] = useState<DocStates>(EMPTY_DOCS);
  const [step, setStep] = useState<1 | 2>(1);
  const [personalInfo, setPersonalInfo] = useState<PersonalInfoForm>(EMPTY_PERSONAL_INFO);
  const [savingPersonalInfo, setSavingPersonalInfo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const currentGerant = await apiGerants.getMe();
      setGerant(currentGerant);
      setPersonalInfo(personalInfoFromGerant(currentGerant));
      setStep(isPersonalInfoComplete(personalInfoFromGerant(currentGerant)) ? 2 : 1);
      const [status, documents] = await Promise.all([
        apiGerants.getVerificationStatus(currentGerant.id),
        apiGerants.getDocuments(currentGerant.id),
      ]);
      setVerificationStatus(status);
      const byType = new Map<VerificationDocument['document_type'], VerificationDocument>();
      for (const doc of documents) byType.set(doc.document_type, doc);
      setDocs({
        national_id: { ...EMPTY_DOC, uploaded: byType.get('national_id') ?? null },
        proof_of_address: { ...EMPTY_DOC, uploaded: byType.get('proof_of_address') ?? null },
        selfie: { ...EMPTY_DOC, uploaded: byType.get('selfie') ?? null },
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Impossible de charger votre dossier.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);

  const overallStatus = verificationStatus?.verification_status ?? 'none';
  const canEdit = !loading && (overallStatus === 'none' || overallStatus === 'rejected');
  const allDocsUploaded = Boolean(docs.national_id.uploaded && docs.proof_of_address.uploaded && docs.selfie.uploaded);
  const personalInfoComplete = isPersonalInfoComplete(personalInfo);

  const handlePersonalInfoChange = (key: keyof PersonalInfoForm, value: string) => {
    setPersonalInfo((prev) => ({ ...prev, [key]: value }));
  };

  const handleSavePersonalInfo = async () => {
    if (!gerant || !canEdit) return;
    if (!personalInfoComplete) { setActionError('Complétez tous les champs de vos informations personnelles.'); return; }
    if (!online) { setActionError('Connexion requise pour enregistrer vos informations.'); return; }
    setSavingPersonalInfo(true); setActionError(''); setSuccess('');
    try {
      const updated = await apiGerants.updateMe({
        prenom: personalInfo.prenom.trim(), nom: personalInfo.nom.trim(), date_of_birth: personalInfo.date_of_birth,
        nationality: personalInfo.nationality.trim(), phone: personalInfo.phone.trim(), address: personalInfo.address.trim(),
      });
      setGerant(updated); setPersonalInfo(personalInfoFromGerant(updated));
      setSuccess('Vos informations personnelles ont été enregistrées.'); setStep(2);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Erreur lors de l'enregistrement de vos informations.");
    } finally { setSavingPersonalInfo(false); }
  };

  const handleFileSelect = async (key: DocKey, file: File) => {
    if (!gerant || !canEdit) return;
    const config = DOC_CONFIGS.find((item) => item.key === key);
    if (!config) return;
    const extension = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    const accepted = config.accept.split(',').includes(extension);
    if (!accepted) { setDocs((prev) => ({ ...prev, [key]: { ...prev[key], error: `Format non accepté. ${config.formats}.` } })); return; }
    if (file.size > MAX_FILE_SIZE) { setDocs((prev) => ({ ...prev, [key]: { ...prev[key], error: 'Fichier trop volumineux (5 Mo maximum).' } })); return; }
    const localPreview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
    const previousDoc = docs[key].uploaded;
    setActionError(''); setSuccess('');
    setDocs((prev) => ({ ...prev, [key]: { ...prev[key], file, preview: localPreview, uploading: true, error: null } }));
    try {
      const upload = await apiUpload.upload(file, 'verification-docs');
      const saved = await apiGerants.addDocument(gerant.id, { document_type: key, file_path: upload.path, original_filename: file.name, mime_type: file.type || undefined, file_size: file.size, replace: Boolean(previousDoc) });
      setDocs((prev) => ({ ...prev, [key]: { ...EMPTY_DOC, uploaded: saved } }));
      setVerificationStatus((prev) => prev ? { ...prev, documents: [...prev.documents.filter((doc) => doc.document_type !== key), saved] } : prev);
      setSuccess(`« ${config.title} » a bien été ajouté.`);
    } catch (err) {
      setDocs((prev) => ({ ...prev, [key]: { ...EMPTY_DOC, uploaded: previousDoc, error: err instanceof Error ? err.message : "Erreur lors de l'envoi du document." } }));
    } finally { if (localPreview) URL.revokeObjectURL(localPreview); }
  };

  const handleRemove = async (key: DocKey) => {
    const doc = docs[key].uploaded;
    if (!gerant || !doc || !canEdit) return;
    setActionError(''); setSuccess('');
    setDocs((prev) => ({ ...prev, [key]: { ...prev[key], uploading: true, error: null } }));
    try {
      await apiGerants.deleteDocument(gerant.id, doc.id);
      setDocs((prev) => ({ ...prev, [key]: { ...EMPTY_DOC } }));
      setVerificationStatus((prev) => prev ? { ...prev, documents: prev.documents.filter((item) => item.document_type !== key) } : prev);
      setSuccess('Document supprimé.');
    } catch (err) {
      setDocs((prev) => ({ ...prev, [key]: { ...prev[key], uploading: false, error: err instanceof Error ? err.message : 'Erreur lors de la suppression.' } }));
    }
  };

  const handleSubmit = async () => {
    if (!gerant) return;
    if (!personalInfoComplete) { setActionError('Complétez vos informations personnelles avant de soumettre votre dossier.'); setStep(1); return; }
    if (!allDocsUploaded) { setActionError('Ajoutez les trois documents avant de soumettre votre dossier.'); return; }
    if (!online) { setActionError('Connexion requise pour envoyer votre demande.'); return; }
    setSubmitting(true); setActionError(''); setSuccess('');
    try {
      const result = await apiGerants.submitVerification(gerant.id);
      setGerant(result.gerant);
      setVerificationStatus((prev) => prev ? { ...prev, verification_status: result.gerant.verification_status, verification_submitted_at: result.gerant.verification_submitted_at, verification_rejection_reason: null } : prev);
      setDocs((prev) => ({
        national_id: { ...prev.national_id, uploaded: prev.national_id.uploaded ? { ...prev.national_id.uploaded, status: 'pending', rejection_reason: null } : null },
        proof_of_address: { ...prev.proof_of_address, uploaded: prev.proof_of_address.uploaded ? { ...prev.proof_of_address.uploaded, status: 'pending', rejection_reason: null } : null },
        selfie: { ...prev.selfie, uploaded: prev.selfie.uploaded ? { ...prev.selfie.uploaded, status: 'pending', rejection_reason: null } : null },
      }));
      setSuccess('Votre demande a été soumise. Un administrateur va examiner vos documents.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Erreur lors de la soumission.');
    } finally { setSubmitting(false); }
  };

  const displayName = gerant ? `${gerant.prenom} ${gerant.nom}`.trim() || gerant.email || 'Gérant' : 'Gérant';
  const initials = (displayName.trim().split(/\s+/).slice(0, 2).map((p) => p.charAt(0)).join('').toUpperCase() || 'G');
  const avatarUrl = docs.selfie.uploaded?.file_url ?? null;

  const statusRows = DOC_CONFIGS.map((config) => {
    const doc = docs[config.key].uploaded;
    const label = config.key === 'national_id' ? "Pièce d'identité" : config.key === 'proof_of_address' ? 'Justificatif de domicile' : 'Photo de vous';
    if (!doc) return { label, state: 'À ajouter', status: 'waiting' as const };
    if (doc.status === 'approved') return { label, state: 'Validé', status: 'validated' as const };
    if (doc.status === 'rejected') return { label, state: 'Rejeté', status: 'rejected' as const };
    if (overallStatus === 'pending' || overallStatus === 'under_review') return { label, state: 'En cours', status: 'progress' as const };
    return { label, state: 'Ajouté', status: 'waiting' as const };
  });
  statusRows.unshift({ label: 'Informations personnelles', state: personalInfoComplete ? 'Validé' : 'À compléter', status: personalInfoComplete ? ('validated' as const) : ('waiting' as const) });
  statusRows.push({
    label: 'Validation finale',
    state: overallStatus === 'approved' ? 'Validé' : overallStatus === 'rejected' ? 'Rejeté' : overallStatus === 'pending' || overallStatus === 'under_review' ? 'En cours' : 'En attente',
    status: overallStatus === 'approved' ? 'validated' : overallStatus === 'rejected' ? 'rejected' : overallStatus === 'pending' || overallStatus === 'under_review' ? 'progress' : 'waiting',
  });

  const statusBadge = overallStatus === 'approved'
    ? { label: 'Validé', className: 'bg-success-container text-on-success-container' }
    : overallStatus === 'rejected'
      ? { label: 'Rejeté', className: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container' }
      : overallStatus === 'pending'
        ? { label: 'En attente', className: 'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container' }
        : overallStatus === 'under_review'
          ? { label: 'En cours', className: 'bg-light-secondary-container text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container' }
          : { label: 'À compléter', className: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant' };

  return (
    <GerantPageFrame gerantPath={gerantPath} displayName={displayName} initials={initials} avatarUrl={avatarUrl} isVerified={gerant?.is_verified}>
      <div className="flex flex-col gap-gutter-xs">
        <Link to={gerantPath} className="inline-flex w-fit items-center gap-1.5 font-label text-label-md text-light-on-surface-variant transition-colors hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface">
          <ArrowLeft size={18} aria-hidden="true" />
          <span>Retour</span>
        </Link>
        <h1 className="font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">Vérification</h1>
        <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Vérifiez votre identité pour publier vos annonces et gagner la confiance des voyageurs.</p>
      </div>

      {loadError && <p role="alert" className="rounded-xl border border-light-error-container bg-light-error-container px-4 py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">{loadError}</p>}
      {actionError && <p role="alert" className="rounded-xl border border-light-error-container bg-light-error-container px-4 py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">{actionError}</p>}
      {success && <p role="status" className="rounded-xl border border-success/30 bg-success-container/40 px-4 py-3 text-body-sm text-on-success-container dark:bg-success-container/20">{success}</p>}

      <nav aria-label="Étapes de vérification" className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
        <ol className="grid grid-cols-1 items-center gap-gutter-md sm:grid-cols-2">
          {STEPS.map((s, index) => {
            const stepNumber = (index + 1) as 1 | 2;
            const active = step === stepNumber;
            const completed = stepNumber < step || (stepNumber === 1 && step === 2);
            const locked = stepNumber === 2 && !personalInfoComplete;
            return (
              <li key={s.title} aria-current={active ? 'step' : undefined}>
                <button type="button" onClick={() => setStep(stepNumber)} disabled={locked} className="flex w-full items-center gap-gutter-sm text-left disabled:cursor-not-allowed disabled:opacity-60">
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-label text-label-md ${active ? 'bg-accent-orange text-light-primary' : completed ? 'bg-success-container text-success' : 'border border-light-outline-variant bg-light-surface-container-lowest text-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface'}`}>
                    {completed && !active ? <Check size={16} strokeWidth={2.6} aria-hidden="true" /> : stepNumber}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block font-label text-label-md ${active ? 'text-light-on-secondary-container dark:text-accent-orange' : completed ? 'text-success' : 'text-light-primary dark:text-dark-on-surface'}`}>{s.title}</span>
                    <span className="block truncate text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{s.description}</span>
                  </span>
                  {index === 0 && <span className="hidden h-px w-full max-w-[120px] bg-light-outline-variant dark:bg-dark-outline-variant sm:block" aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-12">
        <div className="xl:col-span-8">
          {step === 1 ? (
            <section aria-label="Informations personnelles" className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg">
              <div className="flex items-start gap-gutter-sm">
                <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-orange text-light-primary"><IdCard size={20} aria-hidden="true" /></span>
                <div>
                  <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">Informations personnelles</h2>
                  <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Ces informations seront comparées avec vos documents par notre équipe.</p>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {PERSONAL_INFO_FIELDS.map(([key, label, type, placeholder, autoComplete]) => (
                  <label key={key} className={LABEL_CLASS}>
                    {label}
                    <input type={type} value={personalInfo[key]} onChange={(event) => handlePersonalInfoChange(key, event.target.value)} placeholder={placeholder} autoComplete={autoComplete} disabled={!canEdit || savingPersonalInfo} className={INPUT_CLASS} />
                  </label>
                ))}
                <label className={LABEL_CLASS}>
                  Email
                  <input type="email" value={gerant?.email ?? ''} readOnly className={INPUT_RO_CLASS} />
                </label>
                <label className={`${LABEL_CLASS} sm:col-span-2`}>
                  Adresse complète
                  <input type="text" value={personalInfo.address} onChange={(event) => handlePersonalInfoChange('address', event.target.value)} placeholder="Ex. Houeto, Cotonou, Bénin" autoComplete="street-address" disabled={!canEdit || savingPersonalInfo} className={INPUT_CLASS} />
                </label>
              </div>
              <div className="flex flex-col gap-3 rounded-xl border border-light-outline-variant bg-light-surface-container-low p-4 dark:border-dark-outline-variant dark:bg-dark-surface-container sm:flex-row sm:items-center sm:justify-between">
                <p className="max-w-[420px] text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant"><span className="font-label text-light-primary dark:text-dark-on-surface">Tous les champs sont obligatoires.</span> Vérifiez l&apos;orthographe de votre nom et votre date de naissance : ils doivent correspondre à votre pièce d&apos;identité.</p>
                <button type="button" onClick={() => void handleSavePersonalInfo()} disabled={!canEdit || !personalInfoComplete || savingPersonalInfo || !online} className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-accent-orange px-4 py-2.5 font-label text-label-md text-light-primary shadow-sm transition-colors hover:bg-light-secondary hover:text-light-on-primary disabled:cursor-not-allowed disabled:opacity-60">
                  {savingPersonalInfo ? 'Enregistrement...' : 'Continuer vers les documents'}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
              </div>
            </section>
          ) : (
            <section aria-label="Vérification de votre compte - Documents" className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg">
              <div className="flex items-start gap-gutter-sm">
                <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-orange text-light-primary"><Shield size={20} aria-hidden="true" /></span>
                <div>
                  <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">Vérification de votre compte</h2>
                  <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Téléchargez les documents nécessaires pour confirmer votre identité et devenir un hôte de confiance.</p>
                </div>
              </div>

              <div className="flex flex-col gap-gutter-md">
                {DOC_CONFIGS.map((config, index) => {
                  const state = docs[config.key];
                  const doc = state.uploaded;
                  const previewSrc = state.preview ?? (doc?.file_url && doc.mime_type?.startsWith('image/') ? doc.file_url : null);
                  const isPdf = Boolean(doc && !doc.mime_type?.startsWith('image/'));
                  const Icon = config.icon;
                  return (
                    <article key={config.key} className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-sm dark:border-dark-outline-variant dark:bg-dark-surface-container">
                      <div className="flex items-start gap-3">
                        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-light-secondary-container font-label text-label-sm text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">{index + 1}</span>
                        <div className="min-w-0 flex-1">
                          <h3 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">{config.title}</h3>
                          <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{config.description}</p>
                        </div>
                      </div>
                      <div className="mt-3 grid gap-3 sm:pl-11 md:grid-cols-[minmax(0,1fr)_150px]">
                        <label className={`flex min-h-[96px] cursor-pointer items-center gap-4 rounded-xl border border-dashed border-light-outline-variant bg-light-surface-container-low px-4 py-4 transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-high ${!canEdit ? 'cursor-not-allowed opacity-70' : ''}`}>
                          <input type="file" accept={config.accept} aria-label={`Téléverser ${config.title}`} className="sr-only" disabled={!canEdit || state.uploading} onChange={(event) => { const file = event.target.files?.[0]; if (file) void handleFileSelect(config.key, file); event.target.value = ''; }} />
                          <Icon size={34} className="shrink-0 text-light-primary dark:text-dark-primary" strokeWidth={1.6} aria-hidden="true" />
                          <span className="min-w-0">
                            <span className="block text-body-sm text-light-on-surface dark:text-dark-on-surface">Glissez votre fichier ici ou <span className="font-label text-light-primary dark:text-dark-primary">cliquez pour parcourir</span></span>
                            {state.error ? <span className="mt-1 block text-label-sm text-light-error dark:text-dark-error">{state.error}</span> : <span className="mt-1 block text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{config.formats} • Taille max : 5 Mo</span>}
                          </span>
                        </label>
                        <div className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-2 dark:border-dark-outline-variant dark:bg-dark-surface-container-high">
                          <div className="overflow-hidden rounded-md">
                            {previewSrc ? <img src={previewSrc} alt="" className="h-[70px] w-full object-cover" /> : isPdf ? <div className="grid h-[70px] place-items-center bg-light-surface-container-low font-label text-label-sm text-light-on-surface-variant dark:bg-dark-surface-container">PDF</div> : config.preview}
                          </div>
                          <div className="mt-2 flex items-center justify-between gap-2">
                            <span className={`flex items-center gap-1.5 font-label text-label-sm ${doc ? 'text-success' : state.uploading ? 'text-accent-orange' : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'}`}>
                              {doc ? <span className="grid h-4 w-4 place-items-center rounded-full bg-success text-white"><Check size={10} strokeWidth={3} /></span> : state.uploading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-accent-orange border-t-transparent" /> : <span className="h-4 w-4 rounded-full border border-light-outline dark:border-dark-outline" />}
                              {state.uploading ? 'Envoi...' : doc ? 'Ajouté' : 'À ajouter'}
                            </span>
                            {doc && canEdit && !state.uploading && <button type="button" onClick={() => void handleRemove(config.key)} className="text-label-sm text-light-on-surface-variant underline decoration-light-outline hover:text-light-error dark:text-dark-on-surface-variant dark:hover:text-dark-error">Retirer</button>}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              <div className="flex flex-col gap-4 rounded-xl border border-accent-orange/30 bg-accent-orange-soft/60 p-4 dark:bg-dark-secondary-container/30 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3">
                  <Lightbulb size={20} className="mt-0.5 shrink-0 text-accent-orange" aria-hidden="true" />
                  <div>
                    <p className="font-label text-label-md text-accent-orange">Conseils pour une validation rapide</p>
                    <ul className="mt-2 space-y-1 text-body-sm text-light-on-surface dark:text-dark-on-surface">
                      {['Utilisez des documents lisibles et non flous', 'Assurez-vous que vos informations sont à jour', 'La vérification peut prendre entre 24 et 48 heures'].map((tip) => (
                        <li key={tip} className="flex items-center gap-2"><Check size={14} className="shrink-0 text-accent-orange" aria-hidden="true" /><span>{tip}</span></li>
                      ))}
                    </ul>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                  <button type="button" onClick={() => setStep(1)} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                    <ArrowLeft size={16} aria-hidden="true" /><span>Étape 1</span>
                  </button>
                  <button type="button" onClick={() => void handleSubmit()} disabled={!canEdit || !personalInfoComplete || !allDocsUploaded || submitting || !online} className="inline-flex items-center justify-center gap-2 rounded-lg bg-accent-orange px-4 py-2.5 font-label text-label-md text-light-primary shadow-sm transition-colors hover:bg-light-secondary hover:text-light-on-primary disabled:cursor-not-allowed disabled:opacity-60">
                    {submitting ? 'Envoi en cours...' : loading ? 'Chargement...' : !canEdit ? (overallStatus === 'approved' ? 'Compte vérifié' : 'Demande en cours') : !personalInfoComplete ? 'Complétez vos informations' : !allDocsUploaded ? 'Ajoutez les 3 documents' : !online ? 'Hors ligne' : 'Soumettez pour vérification'}
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>

        <aside className="flex flex-col gap-gutter-md xl:col-span-4">
          <section aria-label="Pourquoi cette vérification" className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex items-start gap-3">
              <ShieldCheck size={22} className="mt-0.5 shrink-0 text-light-primary dark:text-dark-primary" aria-hidden="true" />
              <div>
                <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Pourquoi cette vérification ?</h2>
                <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">La vérification permet de sécuriser la plateforme, de protéger les voyageurs et de vous offrir plus de visibilité.</p>
              </div>
            </div>
            <ul className="flex flex-col gap-2">
              {['Confiance des voyageurs', 'Moins de risques de fraude', 'Accès aux fonctionnalités Premium', 'Meilleure visibilité de vos annonces'].map((item) => (
                <li key={item} className="flex items-center gap-2 text-body-sm text-light-on-surface dark:text-dark-on-surface"><span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-success text-white"><Check size={10} strokeWidth={3} /></span><span>{item}</span></li>
              ))}
            </ul>
          </section>

          <section aria-label="Statut de vérification" className="overflow-hidden rounded-xl border border-light-outline-variant bg-light-surface-container-lowest shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <header className="flex items-center justify-between gap-2 border-b border-light-outline-variant px-4 py-3 dark:border-dark-outline-variant">
              <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Statut de vérification</h2>
              <span className={`rounded-full px-2.5 py-0.5 font-label text-label-sm ${statusBadge.className}`}>{statusBadge.label}</span>
            </header>
            <ul className="flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {statusRows.map((row) => (
                <li key={row.label} className="flex items-center gap-3 px-4 py-3">
                  {row.status === 'validated' ? <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-success text-white"><Check size={11} strokeWidth={3} /></span>
                    : row.status === 'progress' ? <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-accent-orange"><CircleDot size={12} className="text-white" /></span>
                    : row.status === 'rejected' ? <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-light-error-container font-label text-label-sm text-light-error dark:bg-dark-error-container dark:text-dark-error">×</span>
                    : <span className="h-5 w-5 shrink-0 rounded-full border-2 border-light-outline-variant bg-light-surface-container dark:border-dark-outline-variant dark:bg-dark-surface-container" />}
                  <span className="min-w-0 flex-1 font-label text-body-sm text-light-primary dark:text-dark-on-surface">{row.label}</span>
                  <span className={`shrink-0 font-label text-label-sm ${row.status === 'validated' ? 'text-success' : row.status === 'rejected' ? 'text-light-error dark:text-dark-error' : row.status === 'progress' ? 'text-accent-orange' : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'}`}>{row.state}</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="Besoin d'aide" className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-midnight-blue-soft/60 p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
            <div className="flex items-center gap-2">
              <Headset size={20} className="text-light-primary dark:text-dark-primary" aria-hidden="true" />
              <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Besoin d'aide ?</h2>
            </div>
            <p className="text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Notre équipe est disponible pour vous accompagner dans votre vérification.</p>
            <Link to={`${gerantPath}/messages/boite-reception`} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">
              <span>Contacter le support</span>
            </Link>
          </section>
        </aside>
      </div>
    </GerantPageFrame>
  );
}
