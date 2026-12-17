import { useState, useEffect, useCallback, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import { useSearchParams } from 'react-router-dom';
import { useUser, useAuth } from '@clerk/clerk-react';
import { useHomePath } from '../hooks/useHomePath';
import { useClientUnread } from '../hooks/useClientUnread';
import { useFavorites } from '../contexts/FavoritesContext';
import { setAuthTokenGetter, apiClients, apiReviews, type ClientMineReservationData, type ReservationPaymentStatus, type ReviewData } from '../lib/api';
import { getMyReservations, cancelMyReservation, startReservationPayment } from '../lib/reservations';
import { redirectTo } from '../lib/navigation';
import { marketByCode, type MarketCode } from '../config/markets';
import { formatDateLong } from '../lib/formatDate';
import { fadeInVariants } from '../lib/animations.tsx';

import type { View, ReviewFormState } from './client-compte/types';
import ClientAccountLayout from '../components/ClientAccountLayout';
import ClientDashboardMaq from './client-compte/ClientDashboardMaq';
import ClientReservationsMaq from './client-compte/ClientReservationsMaq';
import ClientFavoritesPage from './client-compte/ClientFavoritesPage';
import ProfilePanel, { type ProfileFormState } from './client-compte/ProfilePanel';
import useClientNotifications from './client-compte/useClientNotifications';
import ClientTaxiNotificationToast from './client-compte/ClientTaxiNotificationToast';

export default function ClientComptePage() {
    const homePath = useHomePath();
    const unreadMessages = useClientUnread();
    const { user } = useUser();
    const { getToken, isLoaded } = useAuth();

    const [searchParams] = useSearchParams();
    const viewParam = searchParams.get('view');
    const view: View = viewParam === 'stays' || viewParam === 'favorites' || viewParam === 'profile' ? viewParam : 'overview';

    const [reservations, setReservations] = useState<ClientMineReservationData[]>([]);
    const [reviews, setReviews] = useState<ReviewData[]>([]);
    const [reviewsError, setReviewsError] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [cancelNotice, setCancelNotice] = useState('');
    const [cancellingId, setCancellingId] = useState<string | null>(null);
    const [payingId, setPayingId] = useState<string | null>(null);

    const [reviewForm, setReviewForm] = useState<ReviewFormState | null>(null);
    const [reviewSubmitting, setReviewSubmitting] = useState(false);
    const [reviewError, setReviewError] = useState('');
    const [reviewSuccess, setReviewSuccess] = useState('');
    // Vrai après un envoi réussi : la modale reste ouverte sur la vue
    // « Merci pour votre avis » jusqu'au clic sur « Terminer ».
    const [reviewSubmitted, setReviewSubmitted] = useState(false);
    const { rooms: favorites, loading: favoritesLoading } = useFavorites();

    const [profileSaving, setProfileSaving] = useState(false);
    const [profileSuccess, setProfileSuccess] = useState('');
    const [profileError, setProfileError] = useState('');
    const [profileForm, setProfileForm] = useState({ nom: '', prenom: '', telephone: '' });
    const [clientMarket, setClientMarket] = useState<MarketCode | null>(null);
    const [clientCreatedAt, setClientCreatedAt] = useState('');

    const email = user?.primaryEmailAddress?.emailAddress
      || user?.emailAddresses?.[0]?.emailAddress
    || '';
  const firstName = user?.firstName || '';
  const lastName = user?.lastName || '';

  useEffect(() => {
    setAuthTokenGetter(() => getToken());
  }, [getToken]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [res, revs] = await Promise.all([
        getMyReservations(),
        apiReviews
          .listMine()
          .then((loaded) => ({ loaded, ok: true }))
          .catch(() => ({ loaded: [] as ReviewData[], ok: false })),
      ]);
      setReservations(res);
      setReviews(revs.loaded);
      setReviewsError(!revs.ok);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de charger vos données.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isLoaded) void loadData();
  }, [isLoaded, loadData]);

  useEffect(() => {
    apiClients.getMe().then((profile) => {
      setProfileForm({
        nom: profile.nom ?? '',
        prenom: profile.prenom ?? '',
        telephone: profile.telephone ?? '',
      });
      setClientMarket(profile.market ?? null);
      setClientCreatedAt(profile.created_at ?? '');
    }).catch(() => {
      setProfileForm({ nom: lastName, prenom: firstName, telephone: '' });
    });
  }, [firstName, lastName]);

  const reviewedReservationIds = new Set(reviews.map((r) => r.reservation_id));
  const reviewable = reservations.filter(
    (r) => r.statut === 'confirmee' && r.room_id && !reviewedReservationIds.has(r.id),
  );

  const handleCancel = async (id: string) => {
    if (
      !window.confirm(
        "Annuler cette réservation ? Le remboursement vous sera versé à 97 % du montant (frais d'annulation de 3 %).",
      )
    )
      return;
    setCancellingId(id);
    setError('');
    setCancelNotice('');
    try {
      const result = await cancelMyReservation(id);
      // Le backend rembourse automatiquement une réservation payée : on
      // reflète l'état renvoyé sans attendre un rechargement de la page.
      const refundStatus = result?.refund?.status;
      const nextPaymentStatus: ReservationPaymentStatus | undefined =
        refundStatus === 'succeeded'
          ? 'refunded'
          : refundStatus === 'requested' ||
              refundStatus === 'processing' ||
              refundStatus === 'manual_required'
            ? 'refund_pending'
            : refundStatus === 'failed' || refundStatus === 'canceled'
              ? 'paid'
              : undefined;

      setReservations((prev) =>
        prev.map((r) =>
          r.id === id
            ? {
                ...r,
                statut: 'annulee' as const,
                ...(nextPaymentStatus ? { payment_status: nextPaymentStatus } : {}),
              }
            : r,
        ),
      );

      // Le client veut savoir ce qu'il va récupérer : montant net et frais
      // d'annulation retenus par la plateforme.
      const refund = result?.refund as
        | { clientAmount?: number; platformFee?: number; status?: string }
        | undefined;
      if (refund?.clientAmount) {
        const fee = refund.platformFee ?? 0;
        setCancelNotice(
          `Annulation enregistrée : ${refund.clientAmount.toLocaleString('fr-FR')} FCFA vous seront remboursés` +
            (fee > 0
              ? ` (frais d'annulation : ${fee.toLocaleString('fr-FR')} FCFA).`
              : '.'),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible d\'annuler la réservation.');
    } finally {
      setCancellingId(null);
    }
  };

  const handlePay = async (reservation: ClientMineReservationData) => {
    setPayingId(reservation.id || '');
    setError('');
    try {
      const start = await startReservationPayment(reservation.id || '');
      if (start.state === 'paid') {
        setReservations((prev) =>
          prev.map((r) =>
            r.id === reservation.id ? { ...r, payment_status: 'paid' as const } : r,
          ),
        );
        return;
      }
      
      if (!('checkout_url' in start) || !start.checkout_url) {
        throw new Error('URL de paiement non trouvée');
      }
      redirectTo(start.checkout_url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Paiement indisponible pour le moment.');
    } finally {
      setPayingId(null);
    }
  };

  const openReviewForm = (reservation: ClientMineReservationData) => {
    setReviewError('');
    setReviewSuccess('');
    setReviewSubmitted(false);
    setReviewForm({
      reservationId: reservation.id || '',
      roomTitle: reservation.room_title || '',
      noteAppartement: 5,
      noteGerant: 5,
      commentaire: '',
    });
  };

  const handleReviewSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!reviewForm) return;
    setReviewSubmitting(true);
    setReviewError('');
    try {
      setAuthTokenGetter(() => getToken());
      const token = await getToken();
      if (!token) {
        throw new Error("Session expirée. Veuillez vous reconnecter.");
      }
      await apiReviews.create({
        reservation_id: reviewForm.reservationId,
        note_appartement: reviewForm.noteAppartement,
        note_gerant: reviewForm.noteGerant,
        commentaire: reviewForm.commentaire,
      });
      setReviewSubmitted(true);
      await loadData();
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Impossible de publier l\'avis.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const handleProfileSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setProfileSaving(true);
    setProfileError('');
    setProfileSuccess('');
    try {
      await apiClients.updateMe(profileForm);
      setProfileSuccess('Profil mis à jour avec succès.');
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Impossible de mettre à jour le profil.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleChangeReview = (patch: Partial<ReviewFormState>) => {
    setReviewForm((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const handleProfileChange = (patch: Partial<ProfileFormState>) => {
    setProfileForm((prev) => ({ ...prev, ...patch }));
  };

  // Cloche + toast « course acceptée » : une seule sonde partagée par toutes
  // les vues du compte (15 s), sous le limiteur serveur.
  const { items: clientNotifs, markRead } = useClientNotifications(15_000);
  const taxiToast = <ClientTaxiNotificationToast notifs={clientNotifs} />;

  // La vue d'ensemble reprend intégralement la maquette du tableau de bord
  // (sidebar, topbar et colonnes incluses) : elle porte donc son propre chrome.
  if (view === 'overview') {
    return (
      <>
      <ClientDashboardMaq
        displayName={firstName || profileForm.prenom || 'Client'}
        email={email}
        profileFirstName={profileForm.prenom || ''}
        profileLastName={profileForm.nom || ''}
        phone={profileForm.telephone || ''}
        avatarUrl={user?.imageUrl || undefined}
        reservations={Array.isArray(reservations) ? reservations : []}
        favorites={Array.isArray(favorites) ? favorites : []}
        reviews={Array.isArray(reviews) ? reviews : []}
        unreadMessages={unreadMessages}
        loading={loading}
        error={error || ''}
        homePath={homePath}
        clientNotifs={clientNotifs}
        onMarkNotifRead={markRead}
      />
      {taxiToast}
      </>
    );
  }

  // Idem pour « Mes réservations » : conversion de la maquette
  // habici-mes-reservations.html avec son propre chrome et ses filtres.
  if (view === 'stays') {
    return (
      <>
      <ClientReservationsMaq
        displayName={firstName || profileForm.prenom || 'Client'}
        profileFirstName={profileForm.prenom || ''}
        profileLastName={profileForm.nom || ''}
        avatarUrl={user?.imageUrl || undefined}
        unreadMessages={unreadMessages}
        reservations={Array.isArray(reservations) ? reservations : []}
        reviews={Array.isArray(reviews) ? reviews : []}
        loading={loading}
        error={error || ''}
        homePath={homePath}
        reviewsError={reviewsError}
        reviewable={Array.isArray(reviewable) ? reviewable : []}
        reviewedIds={reviewedReservationIds}
        reviewSuccess={reviewSuccess || ''}
        reviewSubmitted={reviewSubmitted}
        cancelNotice={cancelNotice || ''}
        reviewForm={reviewForm}
        reviewError={reviewError || ''}
        reviewSubmitting={reviewSubmitting}
        cancellingId={cancellingId}
        payingId={payingId}
        onCancel={handleCancel}
        onOpenReviewForm={openReviewForm}
        onChangeReview={handleChangeReview}
        onCloseReview={() => { setReviewForm(null); setReviewSubmitted(false); }}
        onSubmitReview={handleReviewSubmit}
        onPay={handlePay}
        clientNotifs={clientNotifs}
        onMarkNotifRead={markRead}
      />
      {taxiToast}
      </>
    );
  }

  // Vue « Mes favoris » : nouvelle interface moderne et élégante
  if (view === 'favorites') {
    return (
      <motion.div
        variants={fadeInVariants}
        initial="hidden"
        animate="visible"
      >
        <ClientFavoritesPage
          displayName={firstName || profileForm.prenom || 'Client'}
          email={email}
          profileFirstName={profileForm.prenom || ''}
          profileLastName={profileForm.nom || ''}
          phone={profileForm.telephone || ''}
          avatarUrl={user?.imageUrl || undefined}
          favorites={Array.isArray(favorites) ? favorites : []}
          loading={favoritesLoading}
          error={error || ''}
          homePath={homePath}
          clientNotifs={clientNotifs}
          onMarkNotifRead={markRead}
        />
        {taxiToast}
      </motion.div>
    );
  }

  // Vue par défaut du compte client : le profil (les autres vues sont
  // interceptées plus haut — overview, stays, favorites).
  const marketLabel = clientMarket ? marketByCode(clientMarket).label : '';
  const memberSince = formatDateLong(clientCreatedAt);

  return (
    <motion.div
      variants={fadeInVariants}
      initial="hidden"
      animate="visible"
    >
      <ProfilePanel
        profileForm={profileForm}
        email={email}
        marketLabel={marketLabel}
        memberSince={memberSince}
        avatarUrl={user?.imageUrl || undefined}
        saving={profileSaving}
        error={profileError}
        success={profileSuccess}
        unreadMessages={unreadMessages}
        stayCount={reservations.filter((r) => r.statut !== 'annulee').length}
        favoriteCount={Array.isArray(favorites) ? favorites.length : 0}
        onChange={handleProfileChange}
        onSubmit={handleProfileSubmit}
        clientNotifs={clientNotifs}
        onMarkNotifRead={markRead}
      />
      {taxiToast}
    </motion.div>
  );
}
