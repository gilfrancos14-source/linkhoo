import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Clock3, FileText, Headset, IdCard, Search, ShieldCheck, UserRound, X } from 'lucide-react';
import GerantPageFrame from '../../../components/gerant/chrome/GerantPageFrame';
import { useGerantChrome } from '../../../hooks/useGerantChrome';
import { useSuiviVerification } from './useSuiviVerification';
import {
  DOCUMENT_LABELS,
  DOCUMENT_ORDER,
  detailTones,
  documentsByType,
  formatMoment,
  lastUpdate,
  stepTones,
  submittedCount,
  toVerificationStatus,
  type BadgeTone,
  type StepTone,
} from './suiviVerificationModel';

interface SuiviVerificationSectionProps {
  gerantPath: string;
}

function toneBadge(tone: StepTone): { label: string; tone: BadgeTone } {
  if (tone === 'done') return { label: 'Terminé', tone: 'done' };
  if (tone === 'current') return { label: 'En cours', tone: 'current' };
  if (tone === 'rejected') return { label: 'Refusé', tone: 'rejected' };
  return { label: 'En attente', tone: 'waiting' };
}

const BADGE_CLASS: Record<BadgeTone, string> = {
  done: 'bg-success-container text-on-success-container',
  current: 'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container',
  waiting: 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant',
  rejected: 'bg-light-error-container text-light-on-error-container dark:bg-dark-error-container dark:text-dark-on-error-container',
};

function BadgePill({ label, tone }: { label: string; tone: BadgeTone }) {
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 font-label text-label-sm ${BADGE_CLASS[tone]}`}>{label}</span>;
}

function statusHeadline(status: ReturnType<typeof toVerificationStatus>, rejectionReason: string | null) {
  if (status === 'approved') return { title: 'Votre compte est vérifié', description: 'Vos documents ont été validés. Vous pouvez publier vos annonces et gérer vos réservations.', actionLabel: null as string | null, actionTo: '' };
  if (status === 'rejected') return { title: 'Votre dossier a été refusé', description: rejectionReason?.trim() || 'Un ou plusieurs documents ne sont pas conformes. Corrigez votre dossier puis soumettez-le à nouveau.', actionLabel: 'Corriger mon dossier', actionTo: 'verification' };
  if (status === 'pending' || status === 'under_review') return { title: "Votre dossier est en cours d'examen", description: "Notre équipe vérifie actuellement les documents que vous avez fournis. Cette étape peut prendre entre 24 et 48 heures selon la complexité de votre dossier.", actionLabel: null as string | null, actionTo: '' };
  return { title: "Votre dossier n'est pas encore soumis", description: 'Complétez vos informations personnelles et ajoutez vos documents pour lancer la vérification.', actionLabel: 'Compléter mon dossier', actionTo: 'verification' };
}

function overall(status: ReturnType<typeof toVerificationStatus>) {
  if (status === 'approved') return { label: 'Validé', tone: 'done' as BadgeTone };
  if (status === 'rejected') return { label: 'Refusé', tone: 'rejected' as BadgeTone };
  if (status === 'pending') return { label: 'En attente', tone: 'current' as BadgeTone };
  if (status === 'under_review') return { label: 'En cours', tone: 'current' as BadgeTone };
  return { label: 'À compléter', tone: 'waiting' as BadgeTone };
}

function docBadgeLabel(doc: { status: string } | undefined, status: ReturnType<typeof toVerificationStatus>) {
  if (!doc) return { label: 'À ajouter', tone: 'waiting' as BadgeTone };
  if (doc.status === 'approved') return { label: 'Validé', tone: 'done' as BadgeTone };
  if (doc.status === 'rejected') return { label: 'Refusé', tone: 'rejected' as BadgeTone };
  if (status === 'pending' || status === 'under_review') return { label: 'En cours', tone: 'current' as BadgeTone };
  return { label: 'Ajouté', tone: 'waiting' as BadgeTone };
}

const DOC_ICONS = [IdCard, FileText, UserRound] as const;

export default function SuiviVerificationSection({ gerantPath }: SuiviVerificationSectionProps) {
  const verificationPath = `${gerantPath}/verification`;
  const chrome = useGerantChrome();
  const { gerant, status, documents, loading, error, reload } = useSuiviVerification();

  const overallStatus = toVerificationStatus(status?.verification_status);
  const submittedAt = status?.verification_submitted_at ?? null;
  const reviewedAt = status?.verification_reviewed_at ?? null;
  const summary = statusHeadline(overallStatus, status?.verification_rejection_reason ?? null);
  const steps = stepTones(overallStatus, submittedAt);
  const details = detailTones(overallStatus, submittedAt);
  const docsByType = documentsByType(documents);
  const docsCount = submittedCount(documents);
  const over = overall(overallStatus);
  const email = gerant?.email ?? chrome.gerant?.email ?? '';
  const displayName = gerant ? `${gerant.prenom} ${gerant.nom}`.trim() || gerant.email || 'Gérant' : 'Gérant';
  const initials = (displayName.trim().split(/\s+/).slice(0, 2).map((p) => p.charAt(0)).join('').toUpperCase() || 'G');

  const stepItems = [
    { n: 1, title: 'Documents soumis', caption: formatMoment(submittedAt), tone: steps.submitted },
    { n: 2, title: "En cours d'examen", caption: overallStatus === 'approved' || overallStatus === 'rejected' ? formatMoment(reviewedAt, '—') : formatMoment(submittedAt), tone: steps.review },
    { n: 3, title: 'Décision finale', caption: formatMoment(reviewedAt, 'À venir'), tone: steps.final },
    { n: 4, title: 'Compte vérifié', caption: overallStatus === 'approved' ? 'Activation réussie' : 'En attente', tone: steps.verified },
  ];

  const detailItems = [
    { title: 'Documents soumis', desc: 'Vos documents ont été bien réceptionnés.', caption: formatMoment(submittedAt), tone: details.submitted },
    { title: overallStatus === 'approved' ? 'Examen terminé' : overallStatus === 'rejected' ? 'Dossier refusé' : "En cours d'examen", desc: "Notre équipe vérifie l'authenticité et la conformité de vos documents (pièce d'identité, justificatif de domicile, etc.).", caption: overallStatus === 'approved' || overallStatus === 'rejected' ? formatMoment(reviewedAt, '—') : formatMoment(submittedAt), tone: details.review },
    { title: 'Validation du profil', desc: "Une fois les documents approuvés, votre profil d'hôte sera officiellement validé.", caption: overallStatus === 'approved' ? formatMoment(reviewedAt) : 'À venir', tone: details.profile },
    { title: 'Activation du compte', desc: 'Vous recevrez une notification par email. Vous pourrez alors publier vos annonces.', caption: overallStatus === 'approved' ? formatMoment(reviewedAt) : 'À venir', tone: details.activation },
  ];

  return (
    <GerantPageFrame gerantPath={gerantPath} displayName={displayName} initials={initials} isVerified={gerant?.is_verified}>
      <div className="flex flex-col gap-gutter-xs">
        <Link to={verificationPath} className="inline-flex w-fit items-center gap-1.5 font-label text-label-md text-light-on-surface-variant transition-colors hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface">
          <ArrowLeft size={18} aria-hidden="true" />
          <span>Retour</span>
        </Link>
        <h1 className="font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">Suivi de vérification</h1>
        <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">Suivez l’avancement de la validation de votre compte hôte Linkehoo.</p>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-light-error-container bg-light-error-container px-4 py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container">
          <p>{error}</p>
          <button type="button" onClick={reload} className="mt-2 font-label underline">Réessayer</button>
        </div>
      )}

      {loading ? (
        <div role="status" aria-live="polite" className="flex min-h-[220px] flex-col items-center justify-center rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <span className="h-8 w-8 animate-spin rounded-full border-2 border-accent-orange border-t-transparent" aria-hidden="true" />
          <p className="mt-3 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Chargement de votre dossier…</p>
        </div>
      ) : (
        <>
          <nav aria-label="Étapes de vérification" className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
            <ol className="grid grid-cols-1 gap-gutter-md sm:grid-cols-2 lg:grid-cols-4">
              {stepItems.map((s) => {
                const badge = toneBadge(s.tone);
                return (
                  <li key={s.n} className="flex items-start gap-3">
                    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-full font-label text-label-md ${s.tone === 'current' ? 'bg-accent-orange text-light-primary ring-4 ring-accent-orange-soft/60' : s.tone === 'done' ? 'bg-success-container text-success' : s.tone === 'rejected' ? 'bg-light-error-container text-light-error dark:bg-dark-error-container dark:text-dark-error' : 'border border-light-outline-variant bg-light-surface-container-lowest text-light-primary dark:border-dark-outline-variant dark:bg-dark-surface-container dark:text-dark-on-surface'}`}>
                      {s.tone === 'done' ? <Check size={16} strokeWidth={2.6} /> : s.tone === 'rejected' ? <X size={16} strokeWidth={2.6} /> : s.n}
                    </span>
                    <div className="min-w-0">
                      <p className={`font-label text-label-md ${s.tone === 'current' ? 'text-accent-orange' : s.tone === 'rejected' ? 'text-light-error dark:text-dark-error' : 'text-light-primary dark:text-dark-on-surface'}`}>{s.title}</p>
                      <p className="mt-0.5 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{s.caption}</p>
                      <div className="mt-1"><BadgePill label={badge.label} tone={badge.tone} /></div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </nav>

          <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-12">
            <div className="flex flex-col gap-gutter-md xl:col-span-8">
              <section aria-label="État actuel du dossier" className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-midnight-blue-soft/60 p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container sm:flex-row sm:items-start sm:justify-between sm:p-gutter-lg">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-orange text-light-primary"><Search size={20} aria-hidden="true" /></span>
                  <div>
                    <p className="font-label text-label-sm uppercase tracking-wider text-light-on-surface-variant dark:text-dark-on-surface-variant">Statut actuel</p>
                    <h2 className="mt-1 font-headline text-title-lg text-light-primary dark:text-dark-on-surface">{summary.title}</h2>
                    <p className="mt-2 max-w-[560px] text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{summary.description}</p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                  <BadgePill label={over.label} tone={over.tone} />
                  {summary.actionLabel && <Link to={verificationPath} className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-accent-orange px-4 py-2.5 font-label text-label-md text-light-primary shadow-sm transition-colors hover:bg-light-secondary hover:text-light-on-primary">{summary.actionLabel}</Link>}
                </div>
              </section>

              <section aria-label="Détails de votre vérification" className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg">
                <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">Détails de votre vérification</h2>
                <ul className="mt-gutter-md flex flex-col gap-gutter-md">
                  {detailItems.map((item) => {
                    const badge = toneBadge(item.tone);
                    return (
                      <li key={item.title} className="flex gap-3">
                        <span className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full ${item.tone === 'done' ? 'bg-success-container text-success' : item.tone === 'current' ? 'bg-accent-orange-soft text-accent-orange dark:bg-dark-secondary-container' : item.tone === 'rejected' ? 'bg-light-error-container text-light-error dark:bg-dark-error-container dark:text-dark-error' : 'bg-light-surface-container text-light-on-surface-variant dark:bg-dark-surface-container dark:text-dark-on-surface-variant'}`}>
                          {item.tone === 'done' ? <Check size={15} /> : item.tone === 'current' ? <Search size={15} /> : item.tone === 'rejected' ? <X size={15} /> : <Clock3 size={15} />}
                        </span>
                        <div className="min-w-0 flex-1 border-b border-light-outline-variant pb-gutter-md last:border-b-0 last:pb-0 dark:border-dark-outline-variant">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">{item.title}</p>
                            <BadgePill label={badge.label} tone={badge.tone} />
                          </div>
                          <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{item.desc}</p>
                          <p className="mt-1 font-label text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">{item.caption}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <section aria-label="Besoin d'aide" className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-midnight-blue-soft/60 p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <Headset size={22} className="mt-0.5 shrink-0 text-light-primary dark:text-dark-primary" aria-hidden="true" />
                  <div>
                    <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Besoin d'aide ?</h2>
                    <p className="mt-1 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Notre équipe peut vous aider si un document est refusé ou si vous avez une question sur la vérification.</p>
                  </div>
                </div>
                <Link to={`${gerantPath}/messages/boite-reception`} className="inline-flex shrink-0 items-center justify-center rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-4 py-2 font-label text-label-md text-light-primary transition-colors hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-high dark:text-dark-on-surface">Contacter le support</Link>
              </section>
            </div>

            <aside className="flex flex-col gap-gutter-md xl:col-span-4">
              <section aria-label="Résumé de votre dossier" className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                <div className="flex items-center gap-2">
                  <ShieldCheck size={20} className="text-light-primary dark:text-dark-primary" aria-hidden="true" />
                  <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Résumé de votre dossier</h2>
                </div>
                <dl className="mt-gutter-sm flex flex-col divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
                  <div className="flex items-center justify-between gap-3 py-2.5"><dt className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Statut</dt><dd><BadgePill label={over.label} tone={over.tone} /></dd></div>
                  <div className="flex items-center justify-between gap-3 py-2.5"><dt className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Soumission</dt><dd className="font-label text-body-sm text-light-primary dark:text-dark-on-surface">{formatMoment(submittedAt, '—')}</dd></div>
                  <div className="flex items-center justify-between gap-3 py-2.5"><dt className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Dernière mise à jour</dt><dd className="font-label text-body-sm text-light-primary dark:text-dark-on-surface">{lastUpdate(status)}</dd></div>
                  <div className="flex items-center justify-between gap-3 py-2.5"><dt className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Documents soumis</dt><dd className="font-label text-body-sm text-light-primary dark:text-dark-on-surface">{docsCount} / 3</dd></div>
                  {email && <div className="flex items-center justify-between gap-3 py-2.5"><dt className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">Email</dt><dd className="truncate font-label text-body-sm text-light-primary dark:text-dark-on-surface">{email}</dd></div>}
                </dl>
              </section>

              <section aria-label="Vos documents" className="rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-xs dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">Vos documents</h2>
                  <Link to={verificationPath} className="font-label text-label-sm text-light-on-secondary-container hover:underline dark:text-accent-orange">Gérer</Link>
                </div>
                <ul className="mt-gutter-sm flex flex-col gap-2">
                  {DOCUMENT_ORDER.map((type, index) => {
                    const doc = docsByType.get(type);
                    const badge = docBadgeLabel(doc, overallStatus);
                    const Icon = DOC_ICONS[index] ?? FileText;
                    return (
                      <li key={type}>
                        <Link to={verificationPath} className="flex items-center justify-between gap-2 rounded-lg bg-light-surface-container-low p-2.5 transition-colors hover:bg-light-surface-container dark:bg-dark-surface-container dark:hover:bg-dark-surface-container-high">
                          <span className="flex min-w-0 items-center gap-2">
                            <Icon size={17} className="shrink-0 text-light-primary dark:text-dark-primary" aria-hidden="true" />
                            <span className="truncate font-label text-body-sm text-light-primary dark:text-dark-on-surface">{DOCUMENT_LABELS[type]}</span>
                          </span>
                          <BadgePill label={badge.label} tone={badge.tone} />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </aside>
          </div>
        </>
      )}
    </GerantPageFrame>
  );
}
