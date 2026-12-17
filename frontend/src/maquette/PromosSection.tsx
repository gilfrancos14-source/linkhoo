import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MarketCode } from '../config/markets';
import RoomHeartButton from '../components/RoomHeartButton';
import MaquetteBannerCarousel from './MaquetteBannerCarousel';
import type { BannerSlide, PromoCard } from './viewModel';

interface PromosSectionProps {
  market: MarketCode;
  cards: PromoCard[];
  banners: BannerSlide[];
}

export default function PromosSection({ market, cards, banners }: PromosSectionProps) {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);

  if (cards.length === 0 && banners.length === 0) return null;

  const defaultCard =
    cards.find((card) => card.key === 'promo_10' && card.rooms.length > 0) ??
    cards.find((card) => card.rooms.length > 0) ??
    cards.find((card) => card.key === 'promo_10') ??
    cards[0] ??
    null;
  const selected = cards.find((card) => card.key === selectedKey) ?? defaultCard;
  const showFeature = Boolean(selected && !dismissed);
  const hasFeature = showFeature;
  const feature =
    selected && showFeature
      ? {
          title: selected.featureTitle,
          discount: selected.badge,
          description: selected.description,
          rooms: selected.rooms,
        }
      : null;
  const singleRoom = feature?.rooms.length === 1 ? feature.rooms[0] : null;
  const cardSpan = !hasFeature
    ? cards.length === 1
      ? 'lg:col-span-12'
      : cards.length === 2
        ? 'lg:col-span-6'
        : 'lg:col-span-4'
    : cards.length <= 1
      ? 'lg:col-span-4'
      : 'lg:col-span-3';
  const featureSpan =
    cards.length === 0
      ? 'lg:col-span-6 lg:col-start-4'
      : cards.length === 1
        ? 'lg:col-span-8'
        : cards.length === 2
          ? 'lg:col-span-6'
          : 'lg:col-span-3';

  const openRoom = (roomId: string) => navigate(`/${market.toLowerCase()}/chambre/${roomId}`);
  const selectCard = (card: PromoCard) => {
    setSelectedKey(card.key);
    setDismissed(false);
  };

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8" data-purpose="promotional-offers">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2">
            <span className="text-[color:var(--market-accent)]">
              <i className="fa-solid fa-tags"></i>
            </span>
            {t('promos.title')}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {t('promos.subtitle')}
          </p>
        </div>
        {banners.length > 0 ? (
          <MaquetteBannerCarousel banners={banners} />
        ) : (
          <div className="flex items-center gap-3 bg-[color:var(--market-accent-soft)] border border-[color:var(--market-accent-soft)] px-4 py-2 rounded-2xl max-w-md shadow-sm">
            <div className="w-10 h-10 rounded-xl bg-[color:var(--market-accent-soft)] text-[color:var(--market-accent)] flex items-center justify-center text-lg flex-shrink-0">
              <i className="fa-solid fa-gift"></i>
            </div>
            <div className="text-xs">
              <p className="font-bold text-slate-900">{t('promos.discountBanner')}</p>
              <p className="text-slate-500">{t('promos.dontMiss')}</p>
            </div>
          </div>
        )}
      </div>
      {cards.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {cards.map((card) => (
          <article
            key={card.key}
            role="button"
            tabIndex={0}
            aria-pressed={selected?.key === card.key}
            className={`${cardSpan} bg-white rounded-2xl overflow-hidden border shadow-sm flex flex-col justify-between group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--market-accent)] ${
              selected?.key === card.key ? 'border-[color:var(--market-accent)]' : 'border-slate-100'
            }`}
            onClick={() => selectCard(card)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                selectCard(card);
              }
            }}
          >
            <div className="relative h-40 overflow-hidden bg-gradient-to-br from-slate-100 via-slate-50 to-[color:var(--market-accent-soft)] flex items-center justify-center">
              {card.image ? (
                <img
                  alt={card.alt}
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                  src={card.image}
                  loading="lazy"
                />
              ) : (
                <i className="fa-solid fa-tags text-4xl text-slate-300"></i>
              )}
              <span
                className={`absolute top-2.5 left-2.5 ${card.badgeClassName} text-white text-xs font-bold px-2 py-0.5 rounded-md`}
              >
                {card.badge}
              </span>
            </div>
            <div className="p-4 flex-1 flex flex-col justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">{card.title}</h3>
                <p className="text-xs text-slate-500 mt-1">{card.text}</p>
              </div>
              <span
                className={`mt-4 w-full py-2 text-white text-xs font-semibold rounded-xl flex items-center justify-center gap-1.5 transition ${
                  selected?.key === card.key
                    ? 'bg-[color:var(--market-accent)]'
                    : 'bg-[color:var(--market-accent-dark)] group-hover:bg-[color:var(--market-accent)]'
                }`}
              >
                <span>{card.rooms.length > 0 ? t('promos.viewProperties') : t('promos.noOffer')}</span>
                <i className="fa-solid fa-arrow-right text-[10px]"></i>
              </span>
            </div>
          </article>
        ))}
        {showFeature && feature && (
          <div
            className={`${featureSpan} bg-white rounded-2xl p-4 border border-slate-100 shadow-sm flex flex-col justify-between`}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <span className="text-xs font-bold text-slate-900">
                  {feature.title} <span className="text-[color:var(--market-accent-dark)]">{feature.discount}</span>
                </span>
                <p className="text-[10px] text-slate-500">{feature.description}</p>
              </div>
              <button
                type="button"
                aria-label={t('promos.closeSelection')}
                className="text-slate-400 hover:text-slate-600 text-xs inline-flex items-center justify-center min-w-[44px] min-h-[44px]"
                onClick={() => setDismissed(true)}
              >
                <i className="fa-solid fa-xmark"></i>
              </button>
            </div>
            {feature.rooms.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center text-center px-4 py-8">
                <span className="w-12 h-12 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mb-3">
                  <i className="fa-solid fa-tags text-lg"></i>
                </span>
                <p className="text-sm font-bold text-slate-900">{t('promos.noPromo')}</p>
                <p className="text-xs text-slate-500 mt-1 max-w-xs">
                  {t('promos.noProperty')}
                </p>
              </div>
            ) : singleRoom ? (
              <div
                role="button"
                tabIndex={0}
                className="relative block w-full h-40 my-3 rounded-xl overflow-hidden text-left group/room cursor-pointer"
                onClick={() => openRoom(singleRoom.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    openRoom(singleRoom.id);
                  }
                }}
              >
                {singleRoom.image ? (
                  <img
                    alt={singleRoom.alt}
                    className="absolute inset-0 w-full h-full object-cover group-hover/room:scale-105 transition duration-300"
                    src={singleRoom.image}
                    loading="lazy"
                  />
                ) : (
                  <span className="absolute inset-0 bg-slate-100" />
                )}
                <span className="absolute inset-0 bg-gradient-to-t from-[color:var(--market-accent-dark)] via-[color:var(--market-accent-soft)] to-transparent" />
                <RoomHeartButton
                  roomId={singleRoom.id}
                  title={singleRoom.title}
                  className="absolute top-2.5 right-2.5 z-10 w-8 h-8 rounded-full bg-white/90 text-slate-700"
                />
                <span className="absolute bottom-3 left-3 right-3">
                  <span className="block text-sm font-bold text-white truncate">
                    {singleRoom.title}
                  </span>
                  <span className="block text-[11px] font-extrabold text-[color:var(--market-accent-light)]">
                    {singleRoom.price}{' '}
                    <span className="text-white/70 font-normal">{t('promos.perNight')}</span>
                  </span>
                </span>
              </div>
            ) : (
              <div
                className={`grid gap-2 my-3 ${
                  feature.rooms.length === 2 ? 'grid-cols-2' : 'grid-cols-3'
                }`}
              >
                {feature.rooms.map((room) => (
                  <div
                    key={room.id}
                    role="button"
                    tabIndex={0}
                    className="space-y-1 text-left cursor-pointer"
                    onClick={() => openRoom(room.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        openRoom(room.id);
                      }
                    }}
                  >
                    <div className="relative">
                      {room.image && (
                        <img
                          alt={room.alt}
                          className="w-full h-16 object-cover rounded-lg"
                          src={room.image}
                          loading="lazy"
                        />
                      )}
                      <RoomHeartButton
                        roomId={room.id}
                        title={room.title}
                        className="absolute top-1.5 right-1.5 z-10 w-7 h-7 rounded-full bg-white/90 text-slate-700"
                      />
                    </div>
                    <span className="block text-[10px] font-bold text-slate-800 truncate">
                      {room.title}
                    </span>
                    <span className="block text-[9px] font-extrabold text-[color:var(--market-accent)]">
                      {room.price} <span className="text-slate-400 font-normal">{t('promos.perNight')}</span>
                    </span>
                  </div>
                ))}
              </div>
            )}
            {feature.rooms.length > 0 && (
              <div className="flex items-center justify-center gap-1.5 pt-2">
                {feature.rooms.map((room, index) => (
                  <span
                    key={room.id}
                    className={`w-1.5 h-1.5 rounded-full ${
                      index === 0 ? 'bg-[color:var(--market-accent)]' : 'bg-slate-300'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        </div>
      )}
    </section>
  );
}
