import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  BadgeCheck,
  BellRing,
  Briefcase,
  CalendarPlus,
  Camera,
  Check,
  Crown,
  Mail,
  MapPin,
  Megaphone,
  MessageSquare,
  MessagesSquare,
  Pencil,
  Phone,
  UserRound,
} from 'lucide-react';
import { useHomePath } from '../../../hooks/useHomePath';
import { useMarket } from '../../../contexts/MarketContext';
import { marketByCode } from '../../../config/markets';
import {
  apiGerants,
  type GerantData,
  type VerificationDocType,
  type VerificationStatusResponse,
} from '../../../lib/api';
import { isPremiumActive } from '../../../lib/premium';
import { formatDateLong } from '../../../lib/formatDate';
import GerantPageFrame from '../../../components/gerant/chrome/GerantPageFrame';

type PreferenceKey = 'reservations' | 'messages' | 'marketing';
type AccountRowStatus = 'validated' | 'progress' | 'rejected' | 'missing' | 'unknown';

const DOC_LABELS: Record<VerificationDocType, string> = {
  national_id: "Pièce d'identité",
  proof_of_address: 'Justificatif de domicile',
  selfie: 'Photo de vous',
};

const PREFERENCE_ITEMS: Array<{ key: PreferenceKey; label: string; icon: typeof CalendarPlus }> = [
  { key: 'reservations', label: 'Recevoir les demandes de réservation', icon: CalendarPlus },
  { key: 'messages', label: 'Recevoir les messages de clients', icon: MessagesSquare },
  { key: 'marketing', label: 'Recevoir les notifications marketing', icon: Megaphone },
];

function statusLabel(status: AccountRowStatus): string {
  if (status === 'validated') return 'Validé';
  if (status === 'rejected') return 'Rejeté';
  if (status === 'progress') return 'En cours';
  if (status === 'missing') return 'À fournir';
  return '—';
}

function statusClass(status: AccountRowStatus): string {
  if (status === 'validated') return 'text-success';
  if (status === 'rejected') return 'text-light-error dark:text-dark-error';
  if (status === 'progress') return 'text-light-on-secondary-container dark:text-accent-orange';
  return 'text-light-on-secondary-container dark:text-accent-orange';
}

function initialsOf(name: string): string {
  return (
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toUpperCase() || 'G'
  );
}

export default function MesInformationsPage() {
  const homePath = useHomePath();
  const { market } = useMarket();
  const gerantPath = `${homePath}/gerant`;
  const suiviPath = `${gerantPath}/verification/suivi`;
  const verificationPath = `${gerantPath}/verification`;

  const [gerant, setGerant] = useState<GerantData | null>(null);
  const [verification, setVerification] = useState<VerificationStatusResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const [preferences, setPreferences] = useState<Record<PreferenceKey, boolean>>({
    reservations: true,
    messages: true,
    marketing: false,
  });

  useEffect(() => {
    let cancelled = false;
    apiGerants
      .getMe()
      .then(async (data) => {
        if (cancelled) return;
        setGerant(data);
        try {
          const status = await apiGerants.getVerificationStatus(data.id);
          if (!cancelled) setVerification(status);
        } catch {
          if (!cancelled) setVerification(null);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError('Impossible de charger votre profil.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const fullName = [gerant?.prenom, gerant?.nom].filter(Boolean).join(' ') || gerant?.email || '—';
  const email = gerant?.email || '—';
  const phone = gerant?.phone || '—';
  const marketLabel = marketByCode(market).label;
  const premium = isPremiumActive(gerant);
  const birthDate = formatDateLong(gerant?.date_of_birth) || '—';
  const nationality = gerant?.nationality || '—';
  const address = gerant?.address || '—';
  const memberSince = formatDateLong(gerant?.created_at) || '—';
  const personalInfoComplete = Boolean(
    gerant?.nom && gerant?.prenom && gerant?.phone && gerant?.address && gerant?.date_of_birth && gerant?.nationality,
  );
  const verificationStatus = verification?.verification_status ?? gerant?.verification_status ?? 'none';
  const verificationLabel =
    verificationStatus === 'approved'
      ? 'Validé'
      : verificationStatus === 'rejected'
        ? 'Rejeté'
        : verificationStatus === 'pending' || verificationStatus === 'under_review'
          ? 'En cours'
          : 'À compléter';

  const documentsByType = new Map((verification?.documents ?? []).map((doc) => [doc.document_type, doc]));
  const selfieDoc = documentsByType.get('selfie');
  const avatarUrl = selfieDoc?.file_url ?? null;
  const docStatus = (type: VerificationDocType): AccountRowStatus => {
    if (!verification) return 'unknown';
    const doc = documentsByType.get(type);
    if (!doc) return 'missing';
    if (doc.status === 'approved') return 'validated';
    if (doc.status === 'rejected') return 'rejected';
    return 'progress';
  };
  const accountRows: Array<{ label: string; status: AccountRowStatus }> = [
    { label: 'Informations personnelles', status: personalInfoComplete ? 'validated' : 'missing' },
    { label: DOC_LABELS.national_id, status: docStatus('national_id') },
    { label: DOC_LABELS.proof_of_address, status: docStatus('proof_of_address') },
    { label: DOC_LABELS.selfie, status: docStatus('selfie') },
  ];
  const profileUpToDate = personalInfoComplete && Boolean(gerant?.is_verified);

  const togglePreference = (key: PreferenceKey) => {
    setPreferences((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <GerantPageFrame
      gerantPath={gerantPath}
      displayName={fullName}
      initials={initialsOf(fullName)}
      avatarUrl={avatarUrl}
      isVerified={gerant?.is_verified}
    >
      <div className="flex flex-col gap-gutter-xs">
        <Link to={gerantPath} className="inline-flex w-fit items-center gap-1.5 font-label text-label-md text-light-on-surface-variant transition-colors hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface">
          <ArrowRight size={18} className="rotate-180" aria-hidden="true" />
          <span>Retour</span>
        </Link>
        <h1 className="text-balance font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">Mes informations</h1>
        <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Gérez vos informations personnelles et professionnelles.</p>
      </div>

      {loadError && <p role="alert" className="rounded-xl border border-light-error-container bg-light-error-container px-4 py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">{loadError}</p>}
      {!gerant && !loadError && <p className="text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Chargement de votre profil...</p>}

      {gerant && (
        <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-12">
          <div className="flex flex-col gap-gutter-md xl:col-span-8">
            <section aria-label="Identité du gérant" className="flex flex-col justify-between gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:flex-row sm:items-center sm:p-gutter-lg">
              <div className="flex items-center gap-gutter-md">
                <div className="relative shrink-0">
                  <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl bg-light-primary font-headline text-headline-lg text-light-on-primary dark:bg-dark-surface-container-high dark:text-dark-on-surface sm:h-20 sm:w-20">
                    {avatarUrl ? <img src={avatarUrl} alt={`Photo de ${fullName}`} className="h-full w-full object-cover" /> : initialsOf(fullName)}
                  </div>
                  <Link to={verificationPath} aria-label="Mettre à jour la photo" className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-light-surface-container-lowest bg-accent-orange text-light-primary transition-colors hover:bg-light-secondary dark:border-dark-surface-container-low">
                    <Camera size={15} aria-hidden="true" />
                  </Link>
                </div>
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-headline text-headline-md text-light-primary dark:text-dark-on-surface">{fullName}</h2>
                    <span className="inline-flex items-center rounded-full bg-midnight-blue-soft px-2.5 py-0.5 font-label text-label-sm text-light-primary dark:bg-dark-surface-container dark:text-dark-primary">Gérant</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span className="inline-flex items-center gap-1"><Mail size={16} aria-hidden="true" /><span>{email}</span></span>
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums"><Phone size={16} aria-hidden="true" /><span>{phone}</span></span>
                    <span className="inline-flex items-center gap-1"><MapPin size={16} aria-hidden="true" /><span>{marketLabel}</span></span>
                  </div>
                </div>
              </div>
              <Link to={verificationPath} className="inline-flex w-fit shrink-0 items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                <Pencil size={17} aria-hidden="true" /><span>Compléter</span>
              </Link>
            </section>

            <section aria-label="Informations personnelles" className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg">
              <div className="flex items-center gap-2 border-b border-light-outline-variant pb-gutter-sm dark:border-dark-outline-variant">
                <UserRound size={20} className="text-light-primary dark:text-dark-primary" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">Informations personnelles</h2>
              </div>
              <dl className="grid grid-cols-1 gap-x-gutter-lg gap-y-gutter-md sm:grid-cols-2">
                {[
                  ['Nom complet', fullName],
                  ['Adresse', address],
                  ['Email', email],
                  ['Marché', marketLabel],
                  ['Téléphone', phone],
                  ['Rôle', 'Gérant'],
                  ['Date de naissance', birthDate],
                  ['Membre depuis', memberSince],
                  ['Nationalité', nationality],
                ].map(([label, value]) => (
                  <div key={label} className="flex flex-col gap-0.5">
                    <dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{label}</dt>
                    <dd className={`text-body-md ${value === '—' ? 'text-light-on-surface-variant dark:text-dark-on-surface-variant' : 'font-label text-light-primary dark:text-dark-on-surface'}`}>{value}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <section aria-label="Informations professionnelles" className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg">
              <div className="flex items-center gap-2 border-b border-light-outline-variant pb-gutter-sm dark:border-dark-outline-variant">
                <Briefcase size={20} className="text-light-primary dark:text-dark-primary" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">Informations professionnelles</h2>
              </div>
              <dl className="grid grid-cols-1 gap-x-gutter-lg gap-y-gutter-md sm:grid-cols-2">
                <div className="flex flex-col gap-0.5"><dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Marché</dt><dd className="text-body-md font-label text-light-primary dark:text-dark-on-surface">{marketLabel}</dd></div>
                <div className="flex flex-col gap-0.5"><dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Rôle</dt><dd className="text-body-md font-label text-light-primary dark:text-dark-on-surface">Gérant</dd></div>
                <div className="flex flex-col gap-0.5"><dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Vérification</dt><dd className="text-body-md font-label text-light-primary dark:text-dark-on-surface">{verificationLabel}</dd></div>
                <div className="flex flex-col gap-0.5"><dt className="font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Premium</dt><dd className="text-body-md font-label text-light-primary dark:text-dark-on-surface">{premium ? 'Actif' : 'Non actif'}</dd></div>
              </dl>
            </section>

            <section aria-label="Préférences et notifications" className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg">
              <div className="flex items-center gap-2 border-b border-light-outline-variant pb-gutter-sm dark:border-dark-outline-variant">
                <BellRing size={20} className="text-light-primary dark:text-dark-primary" aria-hidden="true" />
                <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">Préférences &amp; notifications</h2>
              </div>
              <ul className="flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {PREFERENCE_ITEMS.map(({ key, label, icon: Icon }) => {
                  const active = preferences[key];
                  return (
                    <li key={key} className="flex items-center justify-between gap-gutter-md py-3">
                      <div className="flex items-center gap-2.5">
                        <Icon size={19} className={active ? 'text-light-primary dark:text-dark-primary' : 'text-light-on-surface-variant dark:text-dark-on-surface-variant'} aria-hidden="true" />
                        <span className="font-label text-body-md text-light-primary dark:text-dark-on-surface">{label}</span>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={active}
                        aria-label={label}
                        onClick={() => togglePreference(key)}
                        className={`inline-flex shrink-0 items-center gap-2 rounded-full px-3 py-1 font-label text-label-sm transition-colors ${active ? 'bg-success-container text-on-success-container' : 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant'}`}
                      >
                        <span className={`h-2 w-2 rounded-full ${active ? 'bg-success' : 'bg-light-outline dark:bg-dark-outline'}`} aria-hidden="true" />
                        <span>{active ? 'Activé' : 'Désactivé'}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          </div>

          <div className="flex flex-col gap-gutter-md xl:col-span-4">
            <section aria-label="Complétez votre profil" className="flex flex-col gap-gutter-sm rounded-xl border border-accent-orange/30 bg-accent-orange-soft/70 p-gutter-md dark:bg-dark-secondary-container/40">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-orange text-light-primary"><UserRound size={20} aria-hidden="true" /></div>
                <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">{profileUpToDate ? 'Profil à jour' : 'Complétez votre profil'}</h2>
              </div>
              <p className="text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {profileUpToDate ? 'Vos informations sont complètes. Vous pouvez les mettre à jour si nécessaire.' : 'Certaines informations sont manquantes ou en attente de validation.'}
              </p>
              <Link to={verificationPath} className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                <span>Mettre à jour</span><ArrowRight size={16} aria-hidden="true" />
              </Link>
            </section>

            <section aria-label="État de votre compte" className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="flex items-center gap-2">
                <BadgeCheck size={20} className="text-light-primary dark:text-dark-primary" aria-hidden="true" />
                <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">État de votre compte</h2>
              </div>
              <ul className="flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                {accountRows.map((row) => (
                  <li key={row.label} className="flex items-center justify-between gap-2 py-2.5">
                    <span className="font-label text-body-sm text-light-primary dark:text-dark-on-surface">{row.label}</span>
                    <span className={`font-label text-label-sm ${statusClass(row.status)}`}>{statusLabel(row.status)}</span>
                  </li>
                ))}
              </ul>
              <Link to={suiviPath} className="mt-1 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface">
                <span>Voir le suivi de vérification</span><ArrowRight size={16} aria-hidden="true" />
              </Link>
            </section>

            <section aria-label="Passez au Premium" className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
              <div className="flex items-center gap-2">
                <Crown size={20} className="text-accent-orange" aria-hidden="true" />
                <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Passez au Premium</h2>
              </div>
              <p className="text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{premium ? 'Votre abonnement Premium est actif.' : 'Augmentez la visibilité de vos annonces et attirez plus de voyageurs !'}</p>
              {!premium && (
                <ul className="flex flex-col gap-1.5">
                  {['Plus de visibilité sur la plateforme', 'Mise en avant de vos annonces', 'Statistiques avancées'].map((item) => (
                    <li key={item} className="flex items-center gap-2 text-body-sm text-light-on-surface dark:text-dark-on-surface">
                      <Check size={17} className="shrink-0 text-success" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              )}
              <Link to={`${gerantPath}/premium`} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent-orange px-4 py-2.5 font-label text-label-md text-light-primary shadow-sm transition-colors hover:bg-light-secondary hover:text-light-on-primary">
                <span>{premium ? 'Voir mon abonnement' : 'Découvrir les avantages'}</span><ArrowRight size={16} aria-hidden="true" />
              </Link>
            </section>

            <section aria-label="Besoin d'aide" className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-midnight-blue-soft/60 p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
              <div className="flex items-center gap-2">
                <MessagesSquare size={20} className="text-light-primary dark:text-dark-primary" aria-hidden="true" />
                <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Besoin d'aide ?</h2>
              </div>
              <p className="text-pretty text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Notre équipe est disponible pour vous accompagner dans la gestion de votre compte.</p>
              <Link to={`${gerantPath}/messages/boite-reception`} className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">
                <MessageSquare size={17} aria-hidden="true" />
                <span>Contacter le support</span>
              </Link>
            </section>
          </div>
        </div>
      )}
    </GerantPageFrame>
  );
}
