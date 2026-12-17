import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import LandingFooter from '../components/landing/LandingFooter';
import LandingHeader from '../components/landing/LandingHeader';
import Icon from '../components/landing/icons';
import RoomHeartButton from '../components/RoomHeartButton';
import { useMarket } from '../contexts/MarketContext';
import { marketByCode } from '../config/markets';
import { mapRoom, type Room } from '../data/rooms';
import { LANDING_NAV_ITEMS } from '../hooks/useLandingNavItems';
import { useHostMarket } from '../hooks/useHostMarket';
import { apiRooms } from '../lib/api';
import { formatPrice } from '../lib/roomDisplay';
import '../styles/61-apartments.css';

const PAGE_SIZE = 6;

type PageItem = number | 'ellipsis-start' | 'ellipsis-end';

function paginationItems(currentPage: number, totalPages: number): PageItem[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  const start = Math.max(2, Math.min(currentPage - 1, totalPages - 4));
  const end = Math.min(totalPages - 1, Math.max(currentPage + 1, 5));
  const items: PageItem[] = [1];
  if (start > 2) items.push('ellipsis-start');
  for (let page = start; page <= end; page += 1) items.push(page);
  if (end < totalPages - 1) items.push('ellipsis-end');
  items.push(totalPages);
  return items;
}

export default function MarketApartmentsPage() {
  const { t } = useTranslation();
  const { market } = useMarket();
  const hostMarket = useHostMarket();
  const [rooms, setRooms] = useState<Room[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  const category = `${market.toLowerCase()}-appartements`;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  useEffect(() => {
    setPage(1);
  }, [market]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    apiRooms
      .listPaged({
        market,
        category,
        disponible: true,
        page,
        limit: PAGE_SIZE,
      })
      .then((data) => {
        if (!alive) return;
        setRooms(Array.isArray(data.items) ? data.items.map(mapRoom) : []);
        setTotal(typeof data.total === 'number' ? data.total : 0);
      })
      .catch(() => {
        if (!alive) return;
        setRooms([]);
        setTotal(0);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [market, category, page]);

  const goToPage = (next: number) => {
    const safe = Math.min(Math.max(1, next), totalPages);
    setPage(safe);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const marketLabel = marketByCode(market).label ?? market;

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
          <p className="apartments__eyebrow">
            <Link to="/appartements" className="apartments__backlink">
              <Icon name="chevronLeft" size={16} />
              {t('apartments.backToAll', { defaultValue: 'Tous les marchés' })}
            </Link>
          </p>
          <h1 className="apartments__title">
            {t('apartments.marketTitle', {
              market: marketLabel,
              defaultValue: `Appartements à ${marketLabel}`,
            })}
          </h1>
          <p className="apartments__subtitle">
            {t('apartments.marketSubtitle', {
              market: marketLabel,
              defaultValue: `Découvrez tous les appartements disponibles à ${marketLabel}.`,
            })}
          </p>

          {loading && (
            <div className="apartments__state" role="status">
              <div className="apartments__spinner" />
            </div>
          )}

          {!loading && rooms.length === 0 && (
            <p className="apartments__state">{t('apartments.empty')}</p>
          )}

          {!loading && rooms.length > 0 && (
            <>
              <p className="apartments__count">
                {t('apartments.count', { count: total })}
              </p>
              <div className="ap-grid ap-grid--market">
                {rooms.map((room) => (
                  <Link
                    className="ap-card"
                    key={room.id}
                    to={`/${market.toLowerCase()}/chambre/${room.id}`}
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

              {totalPages > 1 && (
                <nav className="apartments__pagination" aria-label={t('common.pagination', { defaultValue: 'Pagination' })}>
                  <button
                    type="button"
                    className="apartments__page-btn apartments__page-btn--nav"
                    aria-label={t('common.previousPage', { defaultValue: 'Page précédente' })}
                    disabled={page === 1}
                    onClick={() => goToPage(page - 1)}
                  >
                    <Icon name="chevronLeft" size={18} />
                  </button>
                  {paginationItems(page, totalPages).map((item) =>
                    typeof item === 'number' ? (
                      <button
                        key={item}
                        type="button"
                        className={`apartments__page-btn${item === page ? ' is-active' : ''}`}
                        aria-current={item === page ? 'page' : undefined}
                        onClick={() => goToPage(item)}
                      >
                        {item}
                      </button>
                    ) : (
                      <span key={item} className="apartments__page-ellipsis" aria-hidden="true">
                        …
                      </span>
                    ),
                  )}
                  <button
                    type="button"
                    className="apartments__page-btn apartments__page-btn--nav"
                    aria-label={t('common.nextPage', { defaultValue: 'Page suivante' })}
                    disabled={page === totalPages}
                    onClick={() => goToPage(page + 1)}
                  >
                    <Icon name="chevronRight" size={18} />
                  </button>
                </nav>
              )}
            </>
          )}
        </main>
      </div>
      <LandingFooter />
    </div>
  );
}
