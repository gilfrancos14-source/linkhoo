import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import LandingFooter from '../components/landing/LandingFooter';
import LandingHeader from '../components/landing/LandingHeader';
import RoomHeartButton from '../components/RoomHeartButton';
import { MARKETS } from '../config/markets';
import { mapRoom, type Room } from '../data/rooms';
import { LANDING_NAV_ITEMS } from '../hooks/useLandingNavItems';
import { useHostMarket } from '../hooks/useHostMarket';
import { apiRooms } from '../lib/api';
import { formatPrice } from '../lib/roomDisplay';
import '../styles/61-apartments.css';

function isHotel(room: Room): boolean {
  return /h[oô]tel/i.test(room.categoryTitle ?? '') || /h[oô]tel/i.test(room.category ?? '');
}

/**
 * Catalogue des hôtels disponibles sur tous les marchés, regroupés par pays.
 * Même présentation que la page « Appartements ».
 */
export default function HotelsPage() {
  const { t } = useTranslation();
  const hostMarket = useHostMarket();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    apiRooms
      .list()
      .then((data) => {
        if (alive) setRooms(data.map(mapRoom));
      })
      .catch(() => {
        if (alive) setRooms([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const groups = useMemo(
    () =>
      MARKETS.map((market) => ({
        market,
        rooms: rooms.filter(
          (room) => room.market === market.code && room.disponible && isHotel(room),
        ),
      })).filter((group) => group.rooms.length > 0),
    [rooms],
  );

  const total = groups.reduce((sum, group) => sum + group.rooms.length, 0);

  return (
    <div className="landing apartments-page">
      <LandingHeader
        items={LANDING_NAV_ITEMS}
        showActions={false}
        showSearch={false}
        showMenu
        hostLink={`/${hostMarket.toLowerCase()}/inscription/gerant`}
      />
      <div className="maquette-shell">
        <main className="apartments">
          <h1 className="apartments__title">{t('hotels.title')}</h1>
          <p className="apartments__subtitle">{t('hotels.subtitle')}</p>

          {loading && (
            <div className="apartments__state" role="status">
              <div className="apartments__spinner" />
            </div>
          )}

          {!loading && total === 0 && (
            <p className="apartments__state">{t('hotels.empty')}</p>
          )}

          {!loading &&
            groups.map(({ market, rooms: marketRooms }) => (
              <section className="ap-market" key={market.code}>
                <div className="ap-market__head">
                  <h2>{market.label}</h2>
                  <span>{t('hotels.count', { count: marketRooms.length })}</span>
                </div>
                <div className="ap-grid">
                  {marketRooms.map((room) => (
                    <Link
                      className="ap-card"
                      key={room.id}
                      to={`/${market.slug}/chambre/${room.id}`}
                    >
                      <img src={room.img} alt={room.title} loading="lazy" />
                      <RoomHeartButton roomId={room.id} title={room.title} className="ap-card__fav" />
                      <div className="ap-card__body">
                        <h3>{room.title}</h3>
                        <p>{[room.quartier, room.ville].filter(Boolean).join(', ')}</p>
                        <strong>{formatPrice(room.priceNum)} XOF</strong>
                      </div>
                    </Link>
                  ))}
                </div>
              </section>
            ))}
        </main>
      </div>
      <LandingFooter />
    </div>
  );
}
