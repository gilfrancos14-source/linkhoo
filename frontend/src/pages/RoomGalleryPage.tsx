import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  isRoomImageLabel,
  ROOM_IMAGE_LABELS,
  type RoomImageLabel,
} from '../config/roomImages';
import LandingFooter from '../components/landing/LandingFooter';
import MarketHeader from '../components/landing/MarketHeader';
import RoomHeartButton from '../components/RoomHeartButton';
import { fetchRoomById, type Room } from '../data/rooms';
import '../styles/59-room-gallery.css';

type PhotoType = RoomImageLabel | 'other';

interface GalleryPhoto {
  url: string;
  type: PhotoType;
}

/** Photos dédupliquées, avec le type choisi par le gérant. */
function galleryPhotos(room: Room | null): GalleryPhoto[] {
  if (!room) return [];
  const urls = [room.img, ...(room.images ?? [])].filter(
    (url): url is string => typeof url === 'string' && Boolean(url.trim()),
  );
  return [...new Set(urls)].map((url) => {
    const stored = room.imageLabels?.[url];
    return { url, type: isRoomImageLabel(stored) ? stored : 'other' };
  });
}

/**
 * Visite photo façon Airbnb : une vignette par type en haut, puis une suite
 * de sections « type » sans séparateur, chaque photo s'ouvrant en plein écran.
 */
export default function RoomGalleryPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation();
  const [room, setRoom] = useState<Room | null>(null);
  const [loading, setLoading] = useState(true);
  const [lightbox, setLightbox] = useState<number | null>(null);

  useEffect(() => {
    if (!id) return;
    let alive = true;
    setLoading(true);
    fetchRoomById(id)
      .then((data) => {
        if (alive) setRoom(data);
      })
      .catch(() => {
        if (alive) setRoom(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [id]);

  const photos = useMemo(() => galleryPhotos(room), [room]);
  const groups = useMemo(() => {
    const map = new Map<PhotoType, GalleryPhoto[]>();
    for (const photo of photos) {
      const list = map.get(photo.type) ?? [];
      list.push(photo);
      map.set(photo.type, list);
    }
    const order: PhotoType[] = [...ROOM_IMAGE_LABELS, 'other'];
    return order
      .filter((type) => map.has(type))
      .map((type) => ({ type, photos: map.get(type) ?? [] }));
  }, [photos]);

  const typeLabel = (type: PhotoType) => t(`roomGallery.types.${type}`);
  const scrollTo = (type: PhotoType) =>
    document.getElementById(`rg-${type}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  useEffect(() => {
    if (lightbox === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLightbox(null);
      if (event.key === 'ArrowLeft') {
        setLightbox((value) => (value === null ? null : (value - 1 + photos.length) % photos.length));
      }
      if (event.key === 'ArrowRight') {
        setLightbox((value) => (value === null ? null : (value + 1) % photos.length));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightbox, photos.length]);

  useEffect(() => {
    document.body.style.overflow = lightbox === null ? '' : 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, [lightbox]);

  return (
    <div className="landing room-gallery-page">
      <div className="maquette-shell">
        <MarketHeader />
        <main className="room-gallery">
          <div className="rg-head">
            <h1 className="rg-title">{t('roomGallery.title')}</h1>
            <RoomHeartButton roomId={room?.id} title={room?.title} className="rg-fav" />
          </div>

          {loading && (
            <div className="rg-state" role="status">
              <div className="rg-spinner" />
            </div>
          )}

          {!loading && photos.length === 0 && (
            <p className="rg-state">{t('roomGallery.empty')}</p>
          )}

          {!loading && groups.length > 0 && (
            <>
              <nav className="rg-types" aria-label={t('roomGallery.eyebrow')}>
                {groups.map((group) => (
                  <button
                    type="button"
                    className="rg-type"
                    key={group.type}
                    onClick={() => scrollTo(group.type)}
                  >
                    <img src={group.photos[0].url} alt="" loading="lazy" />
                    <span className="rg-type__name">{typeLabel(group.type)}</span>
                    <span className="rg-type__count">
                      {t('roomGallery.count', { count: group.photos.length })}
                    </span>
                  </button>
                ))}
              </nav>

              <div className="rg-tour">
                {groups.map((group) => (
                  <section className="rg-section" id={`rg-${group.type}`} key={group.type}>
                    <div className="rg-section__head">
                      <h2>{typeLabel(group.type)}</h2>
                      <p>{t('roomGallery.count', { count: group.photos.length })}</p>
                    </div>
                    <div className="rg-mosaic">
                      {group.photos.map((photo, index) => (
                        <button
                          type="button"
                          className={`rg-tile${index === 0 ? ' rg-tile--wide' : ''}`}
                          key={photo.url}
                          onClick={() => setLightbox(photos.indexOf(photo))}
                          aria-label={t('roomGallery.open', { index: photos.indexOf(photo) + 1 })}
                        >
                          <img
                            src={photo.url}
                            alt={`${typeLabel(group.type)} — ${room?.title ?? ''}`}
                            loading={index < 3 ? 'eager' : 'lazy'}
                          />
                        </button>
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </>
          )}
        </main>
      </div>
      <LandingFooter />

      {lightbox !== null && photos[lightbox] && (
        <div
          className="rg-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={t('roomGallery.eyebrow')}
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            className="rg-lightbox__close"
            aria-label={t('roomGallery.close')}
            onClick={() => setLightbox(null)}
          >
            <X size={22} />
          </button>
          <button
            type="button"
            className="rg-lightbox__nav rg-lightbox__nav--prev"
            aria-label={t('roomGallery.previous')}
            onClick={(event) => {
              event.stopPropagation();
              setLightbox((value) => (value === null ? null : (value - 1 + photos.length) % photos.length));
            }}
          >
            <ChevronLeft size={26} />
          </button>
          <img
            className="rg-lightbox__img"
            src={photos[lightbox].url}
            alt={`${typeLabel(photos[lightbox].type)} — ${room?.title ?? ''}`}
            onClick={(event) => event.stopPropagation()}
          />
          <button
            type="button"
            className="rg-lightbox__nav rg-lightbox__nav--next"
            aria-label={t('roomGallery.next')}
            onClick={(event) => {
              event.stopPropagation();
              setLightbox((value) => (value === null ? null : (value + 1) % photos.length));
            }}
          >
            <ChevronRight size={26} />
          </button>
          <div className="rg-lightbox__caption" onClick={(event) => event.stopPropagation()}>
            {typeLabel(photos[lightbox].type)} ·{' '}
            {t('roomGallery.of', { current: lightbox + 1, total: photos.length })}
          </div>
        </div>
      )}
    </div>
  );
}
