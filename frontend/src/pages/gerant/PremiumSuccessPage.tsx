import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import { useHomePath } from '../../hooks/useHomePath';
import { useMobileSidebar } from '../../hooks/useMobileSidebar';
import { apiPremium } from '../../lib/api';
import GerantSidebar from '../../components/gerant/GerantSidebar';
import GerantThemeToggle from '../../components/gerant/GerantThemeToggle';
import MobileMenuButton from '../../components/gerant/MobileMenuButton';

export default function PremiumSuccessPage() {
  const homePath = useHomePath();
  const { userId, isLoaded } = useAuth();
  const { mobileOpen, open: openMobile, close: closeMobile } = useMobileSidebar();
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [rechecking, setRechecking] = useState(false);

  const verify = useCallback(async () => {
    if (!userId) return;
    const params = new URLSearchParams(window.location.search);
    // pawaPay renvoie `?reference=PAY-…`.
    const reference = params.get('reference')?.split(/[?&]/)[0] ?? null;

    if (!reference) {
      setStatus('error');
      setMessage('Paramètres de paiement invalides.');
      return;
    }

    try {
      await apiPremium.confirm(reference);
      setStatus('success');
      setMessage('Votre abonnement premium est maintenant actif !');
    } catch (err: any) {
      const msg = err?.message || 'Erreur lors de la confirmation du paiement.';
      const code = err?.detail?.code;
      const isPending =
        code === 'PAYMENT_NOT_SUCCEEDED' ||
        /non confirm|pas (encore|été)|pas pay|pending|declined|canceled/i.test(msg);
      setStatus('error');
      setMessage(
        isPending
          ? "Le paiement n'a pas encore été confirmé. Si vous venez de payer, réessayez dans quelques secondes."
          : msg
      );
    }
  }, [userId]);

  useEffect(() => {
    if (!isLoaded) return;
    if (!userId) {
      setStatus('error');
      setMessage('Vous devez être connecté pour confirmer votre paiement. Connectez-vous puis revenez sur cette page.');
      return;
    }
    verify();
  }, [isLoaded, userId, verify]);

  const handleRecheck = async () => {
    setRechecking(true);
    await verify();
    setRechecking(false);
  };

  return (
    <div className="gerant-studio flex min-h-screen">
      {mobileOpen && <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={closeMobile} />}
      <div className={`${mobileOpen ? 'fixed inset-y-0 left-0 z-50 lg:static' : 'hidden lg:block'}`}>
        <GerantSidebar className={mobileOpen ? '!flex' : ''} />
      </div>
      <div className="min-w-0 flex-1">
      <div className="flex items-center justify-end gap-2 px-4 py-4 lg:px-7">
        <MobileMenuButton onOpen={openMobile} />
        <GerantThemeToggle />
      </div>
    <div className="dash">
      <div className="dash-page-head">
        <h1 className="dash-page-head">Premium</h1>
      </div>

      <section className="verify-cta" style={{
        background: status === 'success'
          ? 'linear-gradient(120deg, #D1FAE5 0%, #A7F3D0 100%)'
          : status === 'error'
            ? 'linear-gradient(120deg, #FEE2E2 0%, #FECACA 100%)'
            : undefined,
        borderColor: status === 'success' ? '#10B981' : status === 'error' ? '#EF4444' : undefined,
      }}>
        <div className="verify-cta__icon" style={{
          background: status === 'success'
            ? 'rgba(16, 185, 129, 0.15)'
            : status === 'error'
              ? 'rgba(239, 68, 68, 0.15)'
              : undefined,
          color: status === 'success' ? '#059669' : status === 'error' ? '#DC2626' : undefined,
        }}>
          {status === 'loading' ? (
            <div style={{ width: 24, height: 24, border: '3px solid #D97706', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
          ) : status === 'success' ? (
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
              <polyline points="22 4 12 14.01 9 11.01"/>
            </svg>
          ) : (
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10"/>
              <line x1="15" y1="9" x2="9" y2="15"/>
              <line x1="9" y1="9" x2="15" y2="15"/>
            </svg>
          )}
        </div>
        <div className="verify-cta__text">
          <h3 style={{
            color: status === 'success' ? '#065F46' : status === 'error' ? '#991B1B' : '#92400E',
          }}>
            {status === 'loading' ? 'Confirmation en cours...' : status === 'success' ? 'Paiement confirmé' : 'Erreur'}
          </h3>
          <p style={{
            color: status === 'success' ? '#047857' : status === 'error' ? '#B91C1C' : '#A16207',
          }}>
            {status === 'loading' ? 'Vérification de votre paiement...' : message}
          </p>
        </div>
      </section>

      {status === 'error' && userId && (
        <button
          onClick={handleRecheck}
          disabled={rechecking}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '8px',
            marginTop: '20px',
            marginRight: '12px',
            padding: '10px 20px',
            background: '#fff',
            color: '#D97706',
            border: '1px solid #D97706',
            borderRadius: '10px',
            fontSize: '13.5px',
            fontWeight: 600,
            cursor: rechecking ? 'not-allowed' : 'pointer',
            opacity: rechecking ? 0.6 : 1,
          }}
        >
          {rechecking ? 'Vérification...' : 'Revérifier le paiement'}
        </button>
      )}

      {status !== 'loading' && (
        <Link to={`${homePath}/gerant`} style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '8px',
          marginTop: '20px',
          padding: '10px 20px',
          background: '#D97706',
          color: '#fff',
          border: 'none',
          borderRadius: '10px',
          fontSize: '13.5px',
          fontWeight: 600,
          textDecoration: 'none',
          cursor: 'pointer',
        }}>
          Retour au tableau de bord
        </Link>
      )}
    </div>
      </div>
    </div>
  );
}
