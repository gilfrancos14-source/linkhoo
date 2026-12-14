import type { ReactNode } from 'react';
import { MapPin } from 'lucide-react';
import { MARKETS, type MarketCode } from '../../../config/markets';
import type { Category } from '../../../data/categories';
import type { Partner } from '../../../lib/api';
import type { FormData } from '../ajouter-chambre/form';
import {
  errorClass,
  hintClass,
  inputClass,
  inputErrorClass,
  labelClass,
  requiredMark,
  selectClass,
} from '../../../components/gerant/formStyles';

interface StepIdentificationProps {
  form: FormData;
  errors: Record<string, string>;
  update: (field: keyof FormData, value: string | number | boolean | string[]) => void;
  categories: Category[];
  citySuggestions: string[];
  market: MarketCode;
  isPrincipal: boolean;
  canChooseMarket: boolean;
  marketOverride?: MarketCode;
  onMarketChange: (market: MarketCode) => void;
  partners: Partner[];
  extraFields?: ReactNode;
}

/** Étape 1 — catégorie, titre, localisation et partenaire éventuel. */
export default function StepIdentification({
  form,
  errors,
  update,
  categories,
  citySuggestions,
  market,
  isPrincipal,
  canChooseMarket,
  marketOverride,
  onMarketChange,
  partners,
  extraFields,
}: StepIdentificationProps) {
  return (
    <>
      {extraFields && <div>{extraFields}</div>}

      {canChooseMarket && !marketOverride && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="maq3-market" className={labelClass}>
            Marché de publication
          </label>
          <select
            id="maq3-market"
            value={market}
            onChange={(event) => onMarketChange(event.target.value as MarketCode)}
            className={selectClass}
          >
            {MARKETS.map((item) => (
              <option key={item.code} value={item.code}>
                {item.label}
              </option>
            ))}
          </select>
          <span className={hintClass}>
            En tant que gérant principal, vous n’êtes pas limité à votre marché.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="maq3-category" className={labelClass}>
            Catégorie <span className={requiredMark}>*</span>
          </label>
          <select
            id="maq3-category"
            value={form.category}
            onChange={(event) => update('category', event.target.value)}
            aria-invalid={Boolean(errors.category)}
            className={`${selectClass} ${errors.category ? inputErrorClass : ''}`}
          >
            <option value="">Choisir une catégorie</option>
            {form.category && !categories.some((category) => category.id === form.category) && (
              <option value={form.category}>{form.category}</option>
            )}
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.title}
              </option>
            ))}
          </select>
          {errors.category && <p className={errorClass}>{errors.category}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="maq3-title" className={labelClass}>
            Titre de votre chambre <span className={requiredMark}>*</span>
          </label>
          <input
            id="maq3-title"
            type="text"
            value={form.title}
            onChange={(event) => update('title', event.target.value)}
            placeholder="Ex : Chambre moderne avec balcon"
            aria-invalid={Boolean(errors.title)}
            className={`${inputClass} ${errors.title ? inputErrorClass : ''}`}
          />
          {errors.title && <p className={errorClass}>{errors.title}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="maq3-ville" className={labelClass}>
            Ville <span className={requiredMark}>*</span>
          </label>
          <input
            id="maq3-ville"
            type="text"
            list="maq3-city-options"
            value={form.ville}
            onChange={(event) => update('ville', event.target.value)}
            placeholder="Ex : Cotonou"
            aria-invalid={Boolean(errors.ville)}
            className={`${inputClass} ${errors.ville ? inputErrorClass : ''}`}
          />
          <datalist id="maq3-city-options">
            {citySuggestions.map((city) => (
              <option key={city} value={city} />
            ))}
          </datalist>
          {errors.ville && <p className={errorClass}>{errors.ville}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="maq3-quartier" className={labelClass}>
            Quartier <span className={requiredMark}>*</span>
          </label>
          <input
            id="maq3-quartier"
            type="text"
            value={form.quartier}
            onChange={(event) => update('quartier', event.target.value)}
            placeholder="Ex : Centre-ville"
            aria-invalid={Boolean(errors.quartier)}
            className={`${inputClass} ${errors.quartier ? inputErrorClass : ''}`}
          />
          {errors.quartier && <p className={errorClass}>{errors.quartier}</p>}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="maq3-maps" className={labelClass}>
          Lien Google Maps{' '}
          <span className="font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">
            (facultatif)
          </span>
        </label>
        <div
          className={`flex items-center gap-2 rounded-lg border bg-light-surface-container-low px-3.5 transition-colors focus-within:border-accent-orange focus-within:bg-light-surface-container-lowest focus-within:ring-2 focus-within:ring-accent-orange-soft dark:bg-dark-surface-container dark:focus-within:bg-dark-surface-container-high dark:focus-within:ring-dark-secondary-container ${
            errors.mapsUrl
              ? 'border-light-error dark:border-dark-error'
              : 'border-light-outline-variant dark:border-dark-outline-variant'
          }`}
        >
          <MapPin
            size={18}
            className="shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant"
            aria-hidden="true"
          />
          <input
            id="maq3-maps"
            type="url"
            value={form.mapsUrl}
            onChange={(event) => update('mapsUrl', event.target.value)}
            placeholder="https://maps.app.goo.gl/..."
            aria-invalid={Boolean(errors.mapsUrl)}
            className="w-full min-w-0 bg-transparent py-2.5 text-body-md text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant"
          />
        </div>
        {errors.mapsUrl && <p className={errorClass}>{errors.mapsUrl}</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between">
          <label htmlFor="maq3-description" className={labelClass}>
            Description courte <span className={requiredMark}>*</span>
          </label>
          <span className="font-mono text-label-sm tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {form.description.length}/200
          </span>
        </div>
        <textarea
          id="maq3-description"
          rows={3}
          maxLength={200}
          value={form.description}
          onChange={(event) => update('description', event.target.value)}
          placeholder="Décrivez en quelques mots les atouts de votre chambre..."
          aria-invalid={Boolean(errors.description)}
          className={`${inputClass} resize-none ${errors.description ? inputErrorClass : ''}`}
        />
        {errors.description && <p className={errorClass}>{errors.description}</p>}
      </div>

      {isPrincipal && (
        <div className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <div className="flex flex-col gap-0.5">
            <h3 className="font-headline text-title-md text-light-on-secondary-container dark:text-dark-secondary">
              Logement pour un partenaire
            </h3>
            <p className={hintClass}>
              Enregistrez le contact du propriétaire. Son numéro reste privé : il ne sera
              affiché ni sur l’annonce ni aux clients.
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="maq3-partner" className={labelClass}>
              Partenaire
            </label>
            <select
              id="maq3-partner"
              value={form.partnerId}
              onChange={(event) => update('partnerId', event.target.value)}
              className={`${selectClass} bg-light-surface-container-lowest dark:bg-dark-surface-container-low`}
            >
              <option value="">Aucun (je publie pour moi-même)</option>
              {partners.map((partner) => (
                <option key={partner.id} value={partner.id}>
                  {partner.nom}
                  {partner.prenom ? ` ${partner.prenom}` : ''}
                </option>
              ))}
              <option value="__new__">+ Nouveau partenaire</option>
            </select>
          </div>

          {form.partnerId === '__new__' && (
            <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="maq3-partner-nom" className={labelClass}>
                  Nom du partenaire <span className={requiredMark}>*</span>
                </label>
                <input
                  id="maq3-partner-nom"
                  type="text"
                  value={form.partnerNom}
                  onChange={(event) => update('partnerNom', event.target.value)}
                  placeholder="Ex : Diallo"
                  aria-invalid={Boolean(errors.partnerNom)}
                  className={`${inputClass} ${errors.partnerNom ? inputErrorClass : ''}`}
                />
                {errors.partnerNom && <p className={errorClass}>{errors.partnerNom}</p>}
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="maq3-partner-phone" className={labelClass}>
                  Numéro du partenaire <span className={requiredMark}>*</span>
                </label>
                <input
                  id="maq3-partner-phone"
                  type="tel"
                  value={form.partnerPhone}
                  onChange={(event) => update('partnerPhone', event.target.value)}
                  placeholder="+225 07 00 00 00 00"
                  aria-invalid={Boolean(errors.partnerPhone)}
                  className={`${inputClass} ${errors.partnerPhone ? inputErrorClass : ''}`}
                />
                {errors.partnerPhone && <p className={errorClass}>{errors.partnerPhone}</p>}
                <span className={hintClass}>Visible uniquement dans votre espace gérant.</span>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex items-start gap-gutter-sm rounded-xl border border-accent-orange/25 bg-accent-orange-soft p-gutter-md dark:border-dark-outline-variant dark:bg-dark-secondary-container">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-light-surface-container-lowest text-light-on-secondary-container dark:bg-dark-surface-container dark:text-accent-orange">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z" />
          </svg>
        </span>
        <div className="flex flex-col gap-0.5">
          <span className="font-label text-label-md text-light-on-secondary-container dark:text-dark-on-secondary-container">
            Un bon titre et une description claire attirent plus de voyageurs !
          </span>
          <p className="text-pretty text-body-sm text-light-on-secondary-container/90 dark:text-dark-on-secondary-container/90">
            Mettez en avant les équipements, la vue, la proximité des lieux d’intérêt...
          </p>
        </div>
      </div>
    </>
  );
}
