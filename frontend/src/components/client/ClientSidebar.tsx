import { Link, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import '../../styles/client-sidebar.css';
import { useHomePath } from '../../hooks/useHomePath';
import { useClientUnread } from '../../hooks/useClientUnread';
import { useClientSidebar, clientSidebarStore } from '../../lib/clientSidebarStore';
import ClientIcon from './ClientIcon';

/**
 * Sidebar unifiée pour toutes les pages client.
 *
 * Le balisage et les styles reprennent exactement la sidebar de la page
 * « Mes messages » (docs/maquettes/habici-mes-messages.html). Le sprite SVG
 * est embarqué dans le composant pour que les icônes s'affichent de la même
 * façon sur toutes les pages, quelle que soit la page visitée. Les pictogrammes
 * sont des composants lucide-react (table partagée `ClientIcon`).
 */

/** Icônes de la sidebar : composants lucide-react via la table partagée. */
function SidebarIcon({ id, className = '' }: { id: string; className?: string }) {
  return <ClientIcon name={id} className={className} />;
}

export default function ClientSidebar() {
  const homePath = useHomePath();
  const unreadMessages = useClientUnread();
  const { pathname, search } = useLocation();
  const { open, collapsed } = useClientSidebar();

  // Changer de page referme le tiroir : sur mobile, il resterait ouvert
  // par-dessus du contenu.
  useEffect(() => {
    clientSidebarStore.close();
  }, [pathname]);

  // La sidebar réduite se signale sur le document : le contenu (qui vit hors
  // de la sidebar) doit pouvoir reprendre toute la largeur, quelle que soit
  // la page.
  useEffect(() => {
    document.body.classList.toggle('client-sidebar-collapsed', collapsed);
    return () => document.body.classList.remove('client-sidebar-collapsed');
  }, [collapsed]);

  const view = new URLSearchParams(search).get('view');

  // Détermine l'entrée active. Les vues du compte sont distinguées par le
  // paramètre `view` : sans ça, « Accueil » resterait surligné partout.
  const isActive = (target: 'overview' | 'stays' | 'messages' | 'favorites' | 'profile') => {
    if (target === 'messages') return pathname.startsWith(`${homePath}/messages`);
    if (!pathname.startsWith(`${homePath}/compte`)) return false;
    if (target === 'overview') return view === null || view === 'overview';
    return view === target;
  };

  return (
    <>
      {open && (
        <div
          className="client-sidebar-backdrop"
          onClick={() => clientSidebarStore.close()}
          aria-hidden="true"
        />
      )}

      <aside
        className={`client-sidebar fixed inset-y-0 left-0 z-20 flex w-[247px] flex-col overflow-y-auto border-r border-[#e6ebf5] bg-white${open ? ' is-open' : ''}`}
        aria-label="Navigation de mon espace"
      >
        <div className="flex h-[70px] flex-none items-center gap-2.5 px-[34px]">
          <Link to={homePath} aria-label="Linkehoo — retour à l'accueil" className="flex items-center">
            <img className="sidebar-logo" src="/logo.jpeg" alt="Logo Linkehoo" />
          </Link>
        </div>

        <nav className="mt-3 space-y-[4px] px-[15px]">
          <Link
            to={`${homePath}/compte`}
            className={`nv ${isActive('overview') ? 'on' : ''}`}
            aria-current={isActive('overview') ? 'page' : undefined}
          >
            <SidebarIcon id="home" />Accueil
          </Link>
          <Link
            to={`${homePath}/compte?view=stays`}
            className={`nv ${isActive('stays') ? 'on' : ''}`}
            aria-current={isActive('stays') ? 'page' : undefined}
          >
            <SidebarIcon id="cal" />Mes séjours
          </Link>
          <Link
            to={`${homePath}/messages`}
            className={`nv ${isActive('messages') ? 'on' : ''}`}
            aria-current={isActive('messages') ? 'page' : undefined}
          >
            <SidebarIcon id="msg" />Messages
            {unreadMessages > 0 && (
              <span className="bd">{unreadMessages > 9 ? '9+' : unreadMessages}</span>
            )}
          </Link>
          <Link
            to={`${homePath}/compte?view=favorites`}
            className={`nv ${isActive('favorites') ? 'on' : ''}`}
            aria-current={isActive('favorites') ? 'page' : undefined}
          >
            <SidebarIcon id="heart" />Mes favoris
          </Link>
          <Link
            to={`${homePath}/compte?view=profile`}
            className={`nv ${isActive('profile') ? 'on' : ''}`}
            aria-current={isActive('profile') ? 'page' : undefined}
          >
            <SidebarIcon id="user" />Mon profil
          </Link>
        </nav>

        <div className="mx-[18px] mb-6 mt-auto rounded-xl border border-[#e6ebf5] bg-[#f5f8ff] p-3">
          <div className="flex gap-3">
            <SidebarIcon id="help" className="mt-1 !h-8 !w-8 flex-none text-[#1d3f8f]" />
            <div>
              <div className="text-[12.5px] font-bold">Besoin d'aide ?</div>
              <p className="mt-1 text-[11px] leading-[1.45] text-[#5f86d1]">
                Notre équipe est disponible pour vous accompagner.
              </p>
            </div>
          </div>
          <Link to="/contact" className="btn mt-3 !h-[34px] !text-[12px]">
            Contacter le support
          </Link>
        </div>

        <div className="mt-6 pb-12 text-center [@media(max-height:820px)]:hidden">
          <div className="flex items-end justify-center gap-0.5 text-blue-400">
            <SidebarIcon id="building" className="!h-10 !w-10 stroke-[1.2]" />
            <SidebarIcon id="building2" className="!h-16 !w-16 stroke-[1.2]" />
            <SidebarIcon id="building" className="!h-9 !w-9 stroke-[1.2]" />
          </div>
          <div className="text-[18px] font-extrabold tracking-tight text-[#1d3f8f]">
            Link<span className="text-[#ff5a14]">hoo</span>
          </div>
          <p className="mt-1 text-[13px] text-[#5f86d1]">Votre séjour, notre priorité !</p>
        </div>
      </aside>
    </>
  );
}
