import { useState, type FormEvent, type RefObject } from 'react';
import { Lock, Plus, UserPlus } from 'lucide-react';
import {
  errorClass,
  hintClass,
  inputClass,
  labelClass,
  primaryButtonClass,
  requiredMark,
} from '../../../components/gerant/formStyles';

export interface NewPartnerValues {
  nom: string;
  prenom: string;
  phone: string;
  email: string;
}

interface PartnerFormProps {
  formRef: RefObject<HTMLFormElement | null>;
  nomInputRef: RefObject<HTMLInputElement | null>;
  onCreate: (values: NewPartnerValues) => Promise<boolean>;
}

const FIELD_WRAPPER_CLASS = 'flex flex-col gap-1.5';

/** Colonne de droite : création d'un contact privé. */
export default function PartnerForm({ formRef, nomInputRef, onCreate }: PartnerFormProps) {
  const [nom, setNom] = useState('');
  const [prenom, setPrenom] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!nom.trim() || !phone.trim()) {
      setFormError('Le nom et le numéro du partenaire sont requis.');
      return;
    }

    setSaving(true);
    setFormError('');
    const created = await onCreate({
      nom: nom.trim(),
      prenom: prenom.trim(),
      phone: phone.trim(),
      email: email.trim(),
    });
    setSaving(false);

    if (!created) {
      setFormError("L'enregistrement a échoué. Vérifiez le numéro saisi.");
      return;
    }
    setNom('');
    setPrenom('');
    setPhone('');
    setEmail('');
  };

  return (
    <aside className="flex flex-col gap-gutter-md rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg xl:col-span-4">
      <div className="flex items-start gap-gutter-sm border-b border-light-outline-variant pb-gutter-sm dark:border-dark-outline-variant">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-orange text-light-primary">
          <UserPlus size={20} aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-0.5">
          <h2 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">
            Nouveau partenaire
          </h2>
          <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            Numéro visible uniquement par vous.
          </p>
        </div>
      </div>

      <form ref={formRef} onSubmit={handleSubmit} noValidate className="flex flex-col gap-gutter-sm">
        <div className="grid grid-cols-1 gap-gutter-sm sm:grid-cols-2 xl:grid-cols-1">
          <div className={FIELD_WRAPPER_CLASS}>
            <label htmlFor="partenaire-nom" className={labelClass}>
              Nom <span className={requiredMark}>*</span>
            </label>
            <input
              id="partenaire-nom"
              ref={nomInputRef}
              type="text"
              value={nom}
              onChange={(event) => setNom(event.target.value)}
              placeholder="Ex : Diallo"
              aria-invalid={Boolean(formError) && !nom.trim()}
              className={inputClass}
            />
          </div>

          <div className={FIELD_WRAPPER_CLASS}>
            <label htmlFor="partenaire-prenom" className={labelClass}>
              Prénom
            </label>
            <input
              id="partenaire-prenom"
              type="text"
              value={prenom}
              onChange={(event) => setPrenom(event.target.value)}
              placeholder="Ex : Amadou"
              className={inputClass}
            />
          </div>
        </div>

        <div className={FIELD_WRAPPER_CLASS}>
          <label htmlFor="partenaire-phone" className={labelClass}>
            Numéro privé <span className={requiredMark}>*</span>
          </label>
          <div className="flex items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-low px-3.5 transition-colors focus-within:border-accent-orange focus-within:bg-light-surface-container-lowest focus-within:ring-2 focus-within:ring-accent-orange-soft dark:border-dark-outline-variant dark:bg-dark-surface-container dark:focus-within:bg-dark-surface-container-high dark:focus-within:ring-dark-secondary-container">
            <Lock
              size={17}
              className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant"
              aria-hidden="true"
            />
            <input
              id="partenaire-phone"
              type="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder="+225 07 00 00 00 00"
              aria-invalid={Boolean(formError) && !phone.trim()}
              className="w-full min-w-0 bg-transparent py-2.5 font-mono text-body-md tabular-nums text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant"
            />
          </div>
          <span className={hintClass}>Visible uniquement dans votre espace gérant.</span>
        </div>

        <div className={FIELD_WRAPPER_CLASS}>
          <label htmlFor="partenaire-email" className={labelClass}>
            Email{' '}
            <span className="font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">
              (facultatif)
            </span>
          </label>
          <input
            id="partenaire-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="partenaire@exemple.com"
            className={inputClass}
          />
        </div>

        {formError && (
          <p role="alert" className={errorClass}>
            {formError}
          </p>
        )}

        <button type="submit" disabled={saving} className={`${primaryButtonClass} mt-2 w-full`}>
          <Plus size={19} aria-hidden="true" />
          {saving ? 'Enregistrement…' : 'Enregistrer le contact'}
        </button>
      </form>
    </aside>
  );
}
