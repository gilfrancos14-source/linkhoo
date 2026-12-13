import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tag } from 'lucide-react';
import { EQUIPMENT_CATEGORIES, RESTAURATION_KEYS } from '../../../data/equipments';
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

const TAB_LABELS: Record<string, string> = {
  confort: 'Confort',
  cuisine: 'Cuisine',
  pratique: 'Pratique & sécurité',
};

const PROMO_SUMMARY: Record<string, string> = {
  promo_15: '-15 %',
  promo_10: '-10 %',
  promo_5: '-5 %',
};

interface StepDetailsProps {
  form: FormData;
  errors: Record<string, string>;
  update: (field: keyof FormData, value: string | number | boolean | string[]) => void;
}

/** Étape 2 — prix, capacité, restauration, équipements et options. */
export default function StepDetails({ form, errors, update }: StepDetailsProps) {
  const { t } = useTranslation();
  const [tab, setTab] = useState('confort');
  const [promoOpen, setPromoOpen] = useState(Boolean(form.promoGroup));

  const selectedCount = form.equipments.length;
  const promoSummary = form.promoGroup
    ? `${PROMO_SUMMARY[form.promoGroup] ?? form.promoGroup} · ${form.promoMinNights}–${form.promoMaxNights} nuits`
    : 'Aucune promotion active (facultatif)';

  return (
    <>
      <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="maq3-price" className={labelClass}>
            Prix (FCFA) <span className={requiredMark}>*</span>
          </label>
          <div
            className={`flex items-center rounded-lg border bg-light-surface-container-low transition-colors focus-within:border-accent-orange focus-within:bg-light-surface-container-lowest focus-within:ring-2 focus-within:ring-accent-orange-soft dark:bg-dark-surface-container dark:focus-within:bg-dark-surface-container-high dark:focus-within:ring-dark-secondary-container ${
              errors.priceNum
                ? 'border-light-error dark:border-dark-error'
                : 'border-light-outline-variant dark:border-dark-outline-variant'
            }`}
          >
            <input
              id="maq3-price"
              type="number"
              min={0}
              step={500}
              value={form.priceNum || ''}
              onChange={(event) => update('priceNum', Number(event.target.value))}
              placeholder="45 000"
              aria-invalid={Boolean(errors.priceNum)}
              className="w-full min-w-0 bg-transparent py-2.5 pl-3.5 pr-2 font-mono text-body-md tabular-nums text-light-on-surface placeholder:text-light-on-surface-variant focus:outline-none dark:text-dark-on-surface dark:placeholder:text-dark-on-surface-variant"
            />
            <span className="shrink-0 pr-3.5 font-mono text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              FCFA
            </span>
          </div>
          {errors.priceNum && <p className={errorClass}>{errors.priceNum}</p>}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className={labelClass}>Unité de prix</span>
          <div
            role="group"
            aria-label="Unité de prix"
            className="grid grid-cols-2 gap-1.5 rounded-lg border border-light-outline-variant bg-light-surface-container-low p-1 dark:border-dark-outline-variant dark:bg-dark-surface-container"
          >
            <button
              type="button"
              aria-pressed={form.priceUnit === '/ mois'}
              onClick={() => update('priceUnit', '/ mois')}
              className={`rounded-md px-3 py-2 font-label text-label-md transition-colors duration-state-change ${
                form.priceUnit === '/ mois'
                  ? 'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container'
                  : 'text-light-on-surface-variant hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface'
              }`}
            >
              Par mois
            </button>
            <button
              type="button"
              aria-pressed={form.priceUnit === '/ nuit'}
              onClick={() => update('priceUnit', '/ nuit')}
              className={`rounded-md px-3 py-2 font-label text-label-md transition-colors duration-state-change ${
                form.priceUnit === '/ nuit'
                  ? 'bg-accent-orange-soft text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container'
                  : 'text-light-on-surface-variant hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface'
              }`}
            >
              Par nuit
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-gutter-md sm:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="maq3-chambres" className={labelClass}>
            Chambres
          </label>
          <input
            id="maq3-chambres"
            type="number"
            min={1}
            max={20}
            value={form.chambres}
            onChange={(event) => update('chambres', Number(event.target.value))}
            className={`${inputClass} font-mono tabular-nums`}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="maq3-douches" className={labelClass}>
            Douches
          </label>
          <input
            id="maq3-douches"
            type="number"
            min={1}
            max={10}
            value={form.douches}
            onChange={(event) => update('douches', Number(event.target.value))}
            className={`${inputClass} font-mono tabular-nums`}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="maq3-restauration" className={labelClass}>
            Restauration
          </label>
          <select
            id="maq3-restauration"
            value={form.restauration}
            onChange={(event) => update('restauration', event.target.value)}
            className={selectClass}
          >
            {RESTAURATION_KEYS.map((key) => (
              <option key={key} value={key}>
                {t(`equipments.restauration.${key}`)}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="maq3-conditions" className={labelClass}>
          Conditions <span className={requiredMark}>*</span>
        </label>
        <textarea
          id="maq3-conditions"
          rows={2}
          value={form.conditions}
          onChange={(event) => update('conditions', event.target.value)}
          placeholder="Ex : Caution 1 mois, durée min 6 mois, charges comprises..."
          aria-invalid={Boolean(errors.conditions)}
          className={`${inputClass} resize-none ${errors.conditions ? inputErrorClass : ''}`}
        />
        {errors.conditions && <p className={errorClass}>{errors.conditions}</p>}
      </div>

      <div className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
        <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-xs">
            <h3 className="font-headline text-title-md text-light-primary dark:text-dark-on-surface">
              {t('equipments.title')}
            </h3>
            <span className="inline-flex items-center rounded-full bg-accent-orange-soft px-2 py-0.5 font-mono text-label-sm tabular-nums text-light-on-secondary-container dark:bg-dark-secondary-container dark:text-dark-on-secondary-container">
              {selectedCount} sélectionné{selectedCount > 1 ? 's' : ''}
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Catégories d’équipements"
            className="flex flex-wrap items-center gap-1 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-1 dark:border-dark-outline-variant dark:bg-dark-surface-container-low"
          >
            {EQUIPMENT_CATEGORIES.map((category) => {
              const active = tab === category.key;
              return (
                <button
                  key={category.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(category.key)}
                  className={`rounded-md px-3 py-1.5 font-label text-label-sm transition-colors duration-state-change ${
                    active
                      ? 'bg-light-primary text-light-on-primary dark:bg-accent-orange dark:text-light-primary'
                      : 'text-light-on-surface-variant hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface'
                  }`}
                >
                  {TAB_LABELS[category.key] ?? category.key}
                </button>
              );
            })}
          </div>
        </div>

        {EQUIPMENT_CATEGORIES.map((category) => (
          <div
            key={category.key}
            role="tabpanel"
            className={
              tab === category.key
                ? 'grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2 lg:grid-cols-3'
                : 'hidden'
            }
          >
            {category.items.map((key) => (
              <label
                key={key}
                className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-light-outline-variant bg-light-surface-container-lowest px-3 py-2 text-body-sm text-light-on-surface transition-colors duration-state-change hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container-low dark:text-dark-on-surface"
              >
                <input
                  type="checkbox"
                  checked={form.equipments.includes(key)}
                  onChange={(event) =>
                    update(
                      'equipments',
                      event.target.checked
                        ? [...form.equipments, key]
                        : form.equipments.filter((item) => item !== key),
                    )
                  }
                  className="h-4 w-4 rounded border-light-outline-variant text-accent-orange focus:ring-accent-orange dark:border-dark-outline-variant"
                />
                <span>{t(`equipments.items.${key}`)}</span>
              </label>
            ))}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-gutter-md md:grid-cols-2">
        <div className="flex flex-col gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-low p-gutter-md dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <div className="flex items-center justify-between gap-gutter-sm">
            <div className="flex items-center gap-gutter-xs">
              <Tag
                size={18}
                className="text-light-on-secondary-container dark:text-accent-orange"
                aria-hidden="true"
              />
              <span className={labelClass}>Offre promotionnelle</span>
            </div>
            <button
              type="button"
              aria-expanded={promoOpen}
              aria-controls="maq3-promo-fields"
              onClick={() => setPromoOpen((value) => !value)}
              className="font-label text-label-sm text-light-on-secondary-container hover:underline dark:text-accent-orange"
            >
              {promoOpen ? '− Masquer' : '+ Ajouter'}
            </button>
          </div>
          <p className={hintClass}>{promoSummary}</p>

          {promoOpen && (
            <div
              id="maq3-promo-fields"
              className="grid grid-cols-1 gap-gutter-sm pt-1 sm:grid-cols-2"
            >
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <label htmlFor="maq3-promo" className={labelClass}>
                  Réduction
                </label>
                <select
                  id="maq3-promo"
                  value={form.promoGroup}
                  onChange={(event) => update('promoGroup', event.target.value)}
                  className={`${selectClass} bg-light-surface-container-lowest dark:bg-dark-surface-container-low`}
                >
                  <option value="">Aucune promotion</option>
                  <option value="promo_15">-15 %</option>
                  <option value="promo_10">-10 %</option>
                  <option value="promo_5">-5 %</option>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="maq3-promo-min" className={labelClass}>
                  À partir de (nuits)
                </label>
                <input
                  id="maq3-promo-min"
                  type="number"
                  min={1}
                  max={365}
                  value={form.promoMinNights}
                  disabled={!form.promoGroup}
                  onChange={(event) => update('promoMinNights', Number(event.target.value))}
                  className={`${inputClass} bg-light-surface-container-lowest font-mono tabular-nums dark:bg-dark-surface-container-low`}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="maq3-promo-max" className={labelClass}>
                  Jusqu’à (nuits)
                </label>
                <input
                  id="maq3-promo-max"
                  type="number"
                  min={1}
                  max={365}
                  value={form.promoMaxNights}
                  disabled={!form.promoGroup}
                  onChange={(event) => update('promoMaxNights', Number(event.target.value))}
                  className={`${inputClass} bg-light-surface-container-lowest font-mono tabular-nums dark:bg-dark-surface-container-low`}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="maq3-promo-start" className={labelClass}>
                  Début de l’offre
                </label>
                <input
                  id="maq3-promo-start"
                  type="date"
                  value={form.promoStart}
                  disabled={!form.promoGroup}
                  onChange={(event) => update('promoStart', event.target.value)}
                  className={`${inputClass} bg-light-surface-container-lowest font-mono dark:bg-dark-surface-container-low`}
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="maq3-promo-end" className={labelClass}>
                  Fin de l’offre
                </label>
                <input
                  id="maq3-promo-end"
                  type="date"
                  value={form.promoEnd}
                  disabled={!form.promoGroup}
                  onChange={(event) => update('promoEnd', event.target.value)}
                  className={`${inputClass} bg-light-surface-container-lowest font-mono dark:bg-dark-surface-container-low`}
                />
              </div>
            </div>
          )}
          {errors.promo && <p className={errorClass}>{errors.promo}</p>}
        </div>

        <label className="flex cursor-pointer items-start gap-gutter-sm rounded-xl border border-light-outline-variant bg-light-surface-container-low p-gutter-md transition-colors duration-state-change hover:border-accent-orange dark:border-dark-outline-variant dark:bg-dark-surface-container">
          <input
            type="checkbox"
            checked={form.isPopular}
            onChange={(event) => update('isPopular', event.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-light-outline-variant text-accent-orange focus:ring-accent-orange dark:border-dark-outline-variant"
          />
          <span className="flex flex-col">
            <span className={labelClass}>Marquer comme chambre populaire</span>
            <span className={hintClass}>Affichée dans « Les plus louées »</span>
          </span>
        </label>
      </div>
    </>
  );
}
