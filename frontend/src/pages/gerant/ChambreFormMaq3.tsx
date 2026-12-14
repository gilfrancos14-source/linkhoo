import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CheckCircle2, ChevronLeft } from 'lucide-react';
import { useMarket } from '../../contexts/MarketContext';
import { marketByCode, type MarketCode } from '../../config/markets';
import { useHomePath } from '../../hooks/useHomePath';
import { useGerantChrome } from '../../hooks/useGerantChrome';
import { createRoom, updateRoom, type Room } from '../../data/rooms';
import { fetchCategoriesByMarket, type Category } from '../../data/categories';
import { roomSubtitle } from '../../lib/roomDisplay';
import { apiGerants, apiPartners, apiRooms, apiUpload, type Partner } from '../../lib/api';
import {
  containsPhoneNumber,
  isGoogleMapsLink,
  PHONE_IN_TEXT_ERROR,
} from '../../utils/validators';
import GerantPageFrame from '../../components/gerant/chrome/GerantPageFrame';
import {
  MAX_PHOTOS,
  emptyForm,
  formFromRoom,
  marketPays,
  photosFromRoom,
  type FormData,
  type PhotoItem,
  type PreviewSnapshot,
  type RoomImageLabel,
} from './ajouter-chambre/form';
import ChambrePreviewPanel from './chambre-form/ChambrePreviewPanel';
import StepDetails from './chambre-form/StepDetails';
import StepIdentification from './chambre-form/StepIdentification';
import StepPhotos from './chambre-form/StepPhotos';
import StepProgress from './chambre-form/StepProgress';
import {
  primaryButtonClass,
  secondaryButtonClass,
} from '../../components/gerant/formStyles';

const STEP_COPY: Record<number, { title: string; subtitle: string }> = {
  1: {
    title: 'Identification de la chambre',
    subtitle: 'Renseignez la catégorie, le titre et la localisation.',
  },
  2: {
    title: 'Détails de la chambre',
    subtitle: 'Indiquez le prix, la capacité et les conditions de réservation.',
  },
  3: {
    title: 'Photos de la chambre',
    subtitle: `Ajoutez jusqu’à ${MAX_PHOTOS} photos, la première sera la principale.`,
  },
};

interface ChambreFormMaq3Props {
  onPreviewChange?: (snapshot: PreviewSnapshot) => void;
  /** Annonce existante : le formulaire passe en mode modification. */
  room?: Room;
  /** Marché imposé (création admin au nom d'un gérant d'un autre marché). */
  marketOverride?: MarketCode;
  /** Champs supplémentaires à l'étape 1 (ex. sélecteur de gérant côté admin). */
  extraFields?: ReactNode;
  /** Surcharges pour la création admin (cookie HttpOnly au lieu du Clerk). */
  uploadFile?: (file: File) => Promise<{ url: string }>;
  saveRoom?: (payload: Omit<Room, 'id'>) => Promise<unknown>;
}

export default function ChambreFormMaq3({
  onPreviewChange,
  room,
  marketOverride,
  extraFields,
  uploadFile = (file) => apiUpload.upload(file),
  saveRoom,
}: ChambreFormMaq3Props) {
  const { market: contextMarket } = useMarket();
  // Le gérant principal peut choisir n'importe quel marché (les gérants
  // classiques restent liés à leur marché, imposé par l'URL).
  // Seul le principal global peut choisir un autre marché. Le principal de marché garde son marché.
  const [principalScope, setPrincipalScope] = useState<'none' | 'market' | 'global'>('none');
  const isPrincipal = principalScope !== 'none';
  const canChooseMarket = principalScope === 'global';
  const [marketChoice, setMarketChoice] = useState<MarketCode | null>(null);
  const market = marketOverride ?? (canChooseMarket ? marketChoice : null) ?? contextMarket;
  const navigate = useNavigate();
  const homePath = useHomePath();
  const gerantPath = `${homePath}/gerant`;
  const chambresPath = `${gerantPath}/chambres`;
  const chrome = useGerantChrome();
  const editing = Boolean(room);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState(1);
  const [form, setForm] = useState<FormData>(() => (room ? formFromRoom(room) : { ...emptyForm }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<PhotoItem[]>(() => (room ? photosFromRoom(room) : []));
  const [mainPhotoIndex, setMainPhotoIndex] = useState(0);
  const [photoError, setPhotoError] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [citySuggestions, setCitySuggestions] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [saved, setSaved] = useState(false);
  // Le partenaire est un contact privé réservé au gérant principal.
  // En mode admin (`saveRoom`), on n'appelle pas les routes Clerk.
  const [partners, setPartners] = useState<Partner[]>([]);

  useEffect(() => {
    let alive = true;
    fetchCategoriesByMarket(market)
      .then((items) => {
        if (alive) setCategories(items);
      })
      .catch(() => {});
    apiRooms
      .villes(market)
      .then((items) => {
        if (alive) setCitySuggestions(items);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [market]);

  useEffect(() => {
    if (saveRoom) return;
    let alive = true;
    apiGerants
      .getMe()
      .then((gerant) => {
        if (!alive) return;
        const scope = gerant.principal_scope === 'global' || gerant.principal_scope === 'market'
          ? gerant.principal_scope
          : gerant.is_principal
            ? 'global'
            : 'none';
        setPrincipalScope(scope);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [saveRoom]);

  useEffect(() => {
    if (!isPrincipal) return;
    let alive = true;
    apiPartners
      .list()
      .then((items) => {
        if (alive) setPartners(items);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isPrincipal]);

  const categoryTitle =
    categories.find((category) => category.id === form.category)?.title ?? '';

  useEffect(() => {
    onPreviewChange?.({ form, photos, mainPhotoIndex, categoryTitle });
  }, [form, photos, mainPhotoIndex, categoryTitle, onPreviewChange]);

  // Mode modification : dès que l'annonce est disponible, on préremplit le
  // formulaire (et les photos) avec ses données existantes.
  useEffect(() => {
    if (!room) {
      return;
    }
    setForm(formFromRoom(room));
    setPhotos(photosFromRoom(room));
    setMainPhotoIndex(0);
  }, [room]);

  const update = (field: keyof FormData, value: string | number | boolean | string[]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  };

  const handlePhotos = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    if (!files) return;
    setPhotoError('');

    const available = MAX_PHOTOS - photos.length;
    if (available <= 0) {
      setPhotoError(`Maximum ${MAX_PHOTOS} photos par chambre.`);
      event.target.value = '';
      return;
    }

    const accepted: PhotoItem[] = [];
    let overflow = 0;
    Array.from(files).forEach((file) => {
      if (file.size > 2 * 1024 * 1024) {
        setPhotoError(`"${file.name}" dépasse 2 Mo. Choisissez une image plus petite.`);
        return;
      }
      if (accepted.length >= available) {
        overflow += 1;
        return;
      }
      accepted.push({ file, preview: URL.createObjectURL(file) });
    });
    if (overflow > 0) setPhotoError(`Maximum ${MAX_PHOTOS} photos par chambre.`);
    if (accepted.length > 0) {
      setPhotos((prev) => [...prev, ...accepted]);
      if (errors.photos) {
        setErrors((prev) => {
          const next = { ...prev };
          delete next.photos;
          return next;
        });
      }
    }
    event.target.value = '';
  };

  const removePhoto = (index: number) => {
    const removed = photos[index];
    if (removed?.file && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(removed.preview);
    }
    setPhotos((prev) => prev.filter((_, i) => i !== index));
    setMainPhotoIndex((prev) => {
      if (prev === index) return 0;
      if (prev > index) return prev - 1;
      return prev;
    });
    setPhotoError('');
  };

  const setPhotoLabel = (index: number, label: RoomImageLabel | undefined) => {
    setPhotos((prev) =>
      prev.map((item, position) => (position === index ? { ...item, label } : item)),
    );
  };

  const validateStep1 = (): boolean => {
    const next: Record<string, string> = {};
    if (!form.title.trim()) next.title = 'Le titre est requis';
    if (!form.ville.trim()) next.ville = 'La ville est requise';
    if (!form.quartier.trim()) next.quartier = 'Le quartier est requis';
    if (!form.description.trim()) next.description = 'La description est requise';
    else if (containsPhoneNumber(form.description)) next.description = PHONE_IN_TEXT_ERROR;
    if (!form.category) next.category = 'Choisissez une catégorie';
    if (form.mapsUrl.trim() && !isGoogleMapsLink(form.mapsUrl)) {
      next.mapsUrl = 'Entrez un lien Google Maps valide';
    }
    if (form.partnerId === '__new__') {
      if (!form.partnerNom.trim()) next.partnerNom = 'Le nom du partenaire est requis';
      if (!form.partnerPhone.trim()) next.partnerPhone = 'Le numéro du partenaire est requis';
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const validateStep2 = (): boolean => {
    const next: Record<string, string> = {};
    if (!form.priceNum || form.priceNum <= 0) next.priceNum = 'Le prix doit être supérieur à 0';
    if (!form.conditions.trim()) next.conditions = 'Les conditions sont requises';
    else if (containsPhoneNumber(form.conditions)) next.conditions = PHONE_IN_TEXT_ERROR;
    if (form.promoGroup) {
      if (form.promoMinNights < 1 || form.promoMaxNights < form.promoMinNights) {
        next.promo = 'La durée maximale doit être supérieure ou égale à la durée minimale';
      } else if (form.promoStart && form.promoEnd && form.promoEnd < form.promoStart) {
        next.promo = 'La fin de l’offre doit être après son début';
      }
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const validateStep3 = (): boolean => {
    const next: Record<string, string> = {};
    if (photos.length === 0) next.photos = 'Ajoutez au moins une photo';
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const goNext = () => {
    if (step === 1 && validateStep1()) setStep(2);
    else if (step === 2 && validateStep2()) setStep(3);
  };

  const goPrev = () => {
    if (step > 1) {
      setErrors({});
      setSubmitError('');
      setStep(step - 1);
    }
  };

  const goToStep = (target: number) => {
    if (target >= step) return;
    setErrors({});
    setSubmitError('');
    setStep(target);
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    setSubmitError('');

    try {
      const urls: string[] = [];
      for (let i = 0; i < photos.length; i += 1) {
        const photo = photos[i];
        // Photo déjà en ligne : son URL est réutilisée telle quelle, aucun
        // ré-upload (et donc aucune perte si le stockage est indisponible).
        if (photo.url) {
          urls.push(photo.url);
          continue;
        }
        if (!photo.file) continue;
        const { url } = await uploadFile(photo.file).catch((error: unknown) => {
          throw new Error(
            `Photo ${i + 1} refusée : ${error instanceof Error ? error.message : 'téléversement impossible'}`,
          );
        });
        urls.push(url);
      }

      const imageLabels: Record<string, string> = {};
      photos.forEach((photo, index) => {
        const url = urls[index];
        if (url && photo.label) imageLabels[url] = photo.label;
      });

      // Le contact est créé seulement après les uploads : un échec de photo
      // n'enregistre donc pas un partenaire orphelin.
      let partnerId: string | null = form.partnerId || null;
      if (form.partnerId === '__new__') {
        const created = await apiPartners.create({
          nom: form.partnerNom.trim(),
          phone: form.partnerPhone.trim(),
        });
        partnerId = created.id;
        setPartners((current) => [...current, created]);
      }

      const payload: Omit<Room, 'id'> = {
        title: form.title,
        subtitle: roomSubtitle({
          description: form.description,
          quartier: form.quartier,
          ville: form.ville,
        }),
        info: `${form.chambres} ch. · ${form.douches} d.`,
        price: String(form.priceNum),
        priceNum: form.priceNum,
        priceUnit: form.priceUnit,
        img: urls[mainPhotoIndex] || urls[0] || '',
        alt: form.title,
        images: urls,
        imageLabels,
        description: form.description,
        category: form.category,
        market,
        // Le principal peut publier dans tous les marchés : le pays doit
        // suivre le marché choisi, et non la table historique CI/BJ.
        pays: marketByCode(market)?.pays ?? marketPays[market] ?? 'Bénin',
        ville: form.ville,
        quartier: form.quartier,
        mapsUrl: form.mapsUrl.trim() || null,
        chambres: form.chambres,
        douches: form.douches,
        disponible: true,
        dateDispo: '',
        conditions: form.conditions,
        partnerId,
        isPopular: form.isPopular,
        equipments: form.equipments,
        restauration: form.restauration,
        promoGroup: form.promoGroup || null,
        promoStart: form.promoStart || null,
        promoEnd: form.promoEnd || null,
        promoMinNights: form.promoGroup ? form.promoMinNights : null,
        promoMaxNights: form.promoGroup ? form.promoMaxNights : null,
      };

      if (room && !saveRoom) {
        // `disponible` est piloté par la bascule de la liste : une
        // modification d'annonce ne doit pas remettre la chambre en ligne.
        const { disponible: _ignoredDisponible, ...updates } = payload;
        await updateRoom(room.id, updates);
      } else {
        await (saveRoom ? saveRoom(payload) : createRoom(payload));
      }
      setSaved(true);
    } catch (error) {
      setSubmitError(
        error instanceof Error ? error.message : "L'enregistrement a échoué. Veuillez réessayer.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    photos.forEach((photo) => {
      if (photo.file && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(photo.preview);
      }
    });
    setForm({ ...emptyForm });
    setPhotos([]);
    setMainPhotoIndex(0);
    setStep(1);
    setSaved(false);
    setErrors({});
    setPhotoError('');
    setSubmitError('');
  };

  const stepCopy = STEP_COPY[step];

  return (
    <GerantPageFrame
      gerantPath={gerantPath}
      displayName={chrome.displayName}
      initials={chrome.initials}
      isVerified={chrome.gerant?.is_verified}
    >
      {saved ? (
        <section className="mx-auto w-full max-w-2xl rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-8 text-center shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low">
          <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-success-container text-success">
            <CheckCircle2 size={34} aria-hidden="true" />
          </div>
          <h2 className="mt-4 font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
            {editing ? 'Chambre modifiée !' : 'Chambre enregistrée !'}
          </h2>
          <p className="mt-2 text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {editing
              ? `${form.title} a été mise à jour avec succès.`
              : `${form.title} a été ajoutée avec succès.`}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-gutter-sm">
            {!editing && (
              <button type="button" className={primaryButtonClass} onClick={reset}>
                Ajouter une autre
              </button>
            )}
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={() => navigate(chambresPath)}
            >
              Retour à la liste
            </button>
          </div>
        </section>
      ) : (
        <>
          <div className="flex flex-col gap-gutter-xs">
            <Link
              to={chambresPath}
              className="inline-flex w-fit items-center gap-1.5 font-label text-label-md text-light-on-surface-variant transition-colors duration-state-change hover:text-light-primary dark:text-dark-on-surface-variant dark:hover:text-dark-on-surface"
            >
              <ArrowLeft size={18} aria-hidden="true" />
              Retour
            </Link>
            <div className="flex flex-col gap-1">
              <h1 className="text-balance font-headline text-display-lg-mobile text-light-primary dark:text-dark-on-surface sm:text-headline-lg">
                {editing ? 'Modifier la chambre' : 'Ajouter une chambre'}
              </h1>
              <p className="text-pretty text-body-md text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {editing
                  ? 'Mettez à jour les informations de votre annonce.'
                  : 'Suivez les étapes pour publier votre chambre rapidement.'}
              </p>
            </div>
          </div>

          <StepProgress step={step} onGoTo={goToStep} />

          <div className="grid grid-cols-1 items-start gap-gutter-lg xl:grid-cols-12">
            <form
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (step === 3) {
                  if (validateStep3()) void handleSubmit();
                  return;
                }
                goNext();
              }}
              className="flex flex-col gap-gutter-lg rounded-xl border border-light-outline-variant bg-light-surface-container-lowest p-gutter-md shadow-sm dark:border-dark-outline-variant dark:bg-dark-surface-container-low sm:p-gutter-lg xl:col-span-8"
            >
              <div className="flex items-start gap-gutter-sm border-b border-light-outline-variant pb-gutter-md dark:border-dark-outline-variant">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-orange font-label text-label-lg tabular-nums text-light-primary">
                  {step}
                </div>
                <div className="flex flex-col gap-0.5">
                  <h2 className="font-headline text-title-lg text-light-primary dark:text-dark-on-surface">
                    {stepCopy.title}
                  </h2>
                  <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {stepCopy.subtitle}
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-gutter-md">
                {step === 1 && (
                  <StepIdentification
                    form={form}
                    errors={errors}
                    update={update}
                    categories={categories}
                    citySuggestions={citySuggestions}
                    market={market}
                    isPrincipal={isPrincipal}
                    canChooseMarket={canChooseMarket}
                    marketOverride={marketOverride}
                    onMarketChange={setMarketChoice}
                    partners={partners}
                    extraFields={extraFields}
                  />
                )}

                {step === 2 && <StepDetails form={form} errors={errors} update={update} />}

                {step === 3 && (
                  <StepPhotos
                    photos={photos}
                    mainPhotoIndex={mainPhotoIndex}
                    errors={errors}
                    photoError={photoError}
                    fileInputRef={fileInputRef}
                    onPickFiles={() => fileInputRef.current?.click()}
                    onFiles={handlePhotos}
                    onRemove={removePhoto}
                    onMakeMain={setMainPhotoIndex}
                    onLabelChange={setPhotoLabel}
                  />
                )}
              </div>

              {submitError && (
                <p
                  className="rounded-lg border border-light-error-container bg-light-error-container px-gutter-md py-3 text-body-sm text-light-on-error-container dark:border-dark-error-container dark:bg-dark-error-container dark:text-dark-on-error-container"
                  role="alert"
                >
                  {submitError}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-gutter-sm border-t border-light-outline-variant pt-gutter-md dark:border-dark-outline-variant">
                {step > 1 ? (
                  <button
                    type="button"
                    className={secondaryButtonClass}
                    onClick={goPrev}
                    disabled={submitting}
                  >
                    <ChevronLeft size={18} aria-hidden="true" />
                    Étape précédente
                  </button>
                ) : (
                  <span />
                )}

                {step < 3 ? (
                  <button type="submit" className={primaryButtonClass}>
                    Suivant
                    <ArrowRight size={18} aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="submit"
                    className={primaryButtonClass}
                    disabled={submitting}
                  >
                    <CheckCircle2 size={18} aria-hidden="true" />
                    {submitting
                      ? 'Enregistrement...'
                      : editing
                        ? 'Enregistrer les modifications'
                        : 'Enregistrer la chambre'}
                  </button>
                )}
              </div>
            </form>

            <aside className="xl:col-span-4">
              <ChambrePreviewPanel
                preview={{ form, photos, mainPhotoIndex, categoryTitle }}
              />
            </aside>
          </div>
        </>
      )}
    </GerantPageFrame>
  );
}
