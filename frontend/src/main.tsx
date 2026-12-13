import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useNavigate } from 'react-router-dom'
import { ClerkProvider } from '@clerk/clerk-react'
import { MotionConfig } from 'framer-motion'
import '@fontsource/poppins/300.css';
import '@fontsource/poppins/400.css';
import '@fontsource/poppins/500.css';
import '@fontsource/poppins/600.css';
import '@fontsource/poppins/700.css';
import '@fontsource/poppins/800.css';
// Polices du tableau de bord gérant (auto-hébergées : aucun CDN Google).
import '@fontsource/red-hat-display/600.css';
import '@fontsource/red-hat-display/700.css';
import '@fontsource/instrument-sans/400.css';
import '@fontsource/instrument-sans/500.css';
import '@fontsource/instrument-sans/600.css';
import '@fontsource/instrument-sans/700.css';
import '@fontsource/red-hat-mono/500.css';
import './index.css';
import App from './App.tsx'
import { I18nextProvider } from 'react-i18next'
import i18n from './i18n/config'
import { prefetchCommonRouteChunks } from './lib/prefetchRoutes'
import { registerServiceWorker } from './lib/swRegister'

const clerkPubKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
const clerkReady = Boolean(clerkPubKey && clerkPubKey.startsWith('pk_'));

function ClerkShell({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();

  if (!clerkReady) {
    return (
      <div className="auth-loading" role="alert" style={{ minHeight: '100vh', textAlign: 'center', padding: '20px' }}>
        <div className="auth-loading__spinner" />
        <p><strong>Configuration manquante</strong></p>
        <p>
          La variable <code>VITE_CLERK_PUBLISHABLE_KEY</code> est absente ou invalide.
          L&apos;application ne peut pas démarrer sans authentification.
        </p>
        <p style={{ marginTop: '20px', fontSize: '14px', color: '#666' }}>
          Veuillez vérifier votre configuration de production dans <code>.env.production</code>
        </p>
      </div>
    );
  }

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      routerPush={(to) => navigate(to)}
      routerReplace={(to) => navigate(to, { replace: true })}
    >
      {children}
    </ClerkProvider>
  );
}

function Root() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <ClerkShell>
          <I18nextProvider i18n={i18n}>
            <App />
          </I18nextProvider>
        </ClerkShell>
      </BrowserRouter>
    </MotionConfig>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)

// Offline : PROD uniquement, jamais en dev ni pendant les tests e2e.
registerServiceWorker()

// Les chunks des pages les plus visitées (fiche chambre, recherche) sont
// téléchargés au repos : la navigation n'attend plus rien.
prefetchCommonRouteChunks()