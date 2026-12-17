import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import LandingFooter from '../components/landing/LandingFooter';
import LandingHeader from '../components/landing/LandingHeader';
import RoomHeartButton from '../components/RoomHeartButton';
import { MARKETS } from '../config/markets';
import { mapRoom, type Room } from '../data/rooms';
import { LANDING_NAV_ITEMS } from '../hooks/useLandingNavItems';
import { useHostMarket } from '../hooks/useHostMarket';
import { apiRooms, type MarketRoomGroup } from '../lib/api';
import { formatPrice } from '../lib/roomDisplay';
import '../styles/61-apartments.css';

type Market = (typeof MARKETS)[number];
type Group = { market: Market; rooms: Room[] };

/**
 * Catalogue des appartements disponibles sur tous les marchés, regroupés
 * par pays. Le backend limite le nombre d'annonces par marché : la page ne
 * télécharge plus tout le catalogue d'un seul coup.
 */
export default function ApartmentsPage() {
  const { t } = useTranslation();
  const hostMarket = useHostMarket();
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    apiRooms
      .byMarket(6)
      .then((data: MarketRoomGroup[]) => {
        if (!alive || !Array.isArray(data)) return;
        setGroups(
          data
            .map((group) => ({
              market: MARKETS.find((item) => item.code === group.market) ?? MARKETS[0],
              rooms: group.rooms.map(mapRoom),
            }))
            .filter((group) => group.rooms.length > 0),
        );
      })
      .catch(() => {
        if (alive) setGroups([]);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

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
          <h1 className="apartments__title">{t('apartments.title')}</h1>
          <p className="apartments__subtitle">{t('apartments.subtitle')}</p>

          {loading && (
            <div className="apartments__state" role="status">
              <div className="apartments__spinner" />
            </div>
          )}

          {!loading && total === 0 && (
            <p className="apartments__state">{t('apartments.empty')}</p>
          )}

          {!loading &&
            groups.map(({ market, rooms: marketRooms }) => (
              <section className="ap-market" key={market.code}>
                <div className="ap-market__head">
                  <h2>{market.label}</h2>
                  <span>{t('apartments.count', { count: marketRooms.length })}</span>
                  <Link className="ap-market__all" to={`/${market.slug}/appartements`}>
                    {t('apartments.viewAll')}
                  </Link>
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
