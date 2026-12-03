import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useHomePath } from '../../hooks/useHomePath';
import { useGerantChrome } from '../../hooks/useGerantChrome';
import { useGerantTheme } from '../../hooks/useGerantTheme';
import { useMobileSidebar } from '../../hooks/useMobileSidebar';
import GerantLogoutButton from '../../components/GerantLogoutButton';
import GerantSidebar from '../../components/gerant/GerantSidebar';
import GerantThemeToggle from '../../components/gerant/GerantThemeToggle';
import MobileMenuButton from '../../components/gerant/MobileMenuButton';
import { apiPartners, type Partner } from '../../lib/api';
import { fetchMyRooms, type Room } from '../../data/rooms';
// Styles de la maquette gérant (card, field, avatar, btn…). Chaque page les
// importe pour que Vite les inclue dans son chunk : sans cet import, la page
// s'affiche sans aucun style si l'utilisateur n'a pas visité « Mes chambres ».
import '../../styles/34-gerant-maq2.css';

function Icon({ id, className = 'i' }: { id: string; className?: string }) {
  return (
    <svg className={className} aria-hidden="true">
      <use href={`#${id}`} />
    </svg>
  );
}

/**
 * Contacts privés du gérant principal.
 *
 * Même coquille que les autres pages de l'espace gérant (ChambresPage,
 * Dashboard…) : sidebar, en-tête, thème, cartes et classes `dash-*`.
 * Un partenaire n'a pas de compte : c'est le propriétaire réel d'un logement
 * publié par le principal. Son numéro n'est visible que dans cet espace.
 */
export default function PartenairesPage() {
  const homePath = useHomePath();
  const chrome = useGerantChrome();
  const { isDark } = useGerantTheme();
  const themeClass = isDark ? ' gerant-dark' : '';
  const { mobileOpen, open: openMobile, close: closeMobile } = useMobileSidebar();
  const nomInputRef = useRef<HTMLInputElement>(null);

  const [partners, setPartners] = useState<Partner[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [nom, setNom] = useState('');
  const [prenom, setPrenom] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoading(true);
    setError('');
    apiPartners
      .list()
      .then(setPartners)
      .catch(() => setError('Impossible de charger vos partenaires.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!chrome.gerant?.is_principal) return;
    load();
    // Les logements liés servent aux compteurs et au nombre d'annonces par contact.
    fetchMyRooms().then(setRooms).catch(() => {});
  }, [chrome.gerant?.is_principal]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return partners;
    return partners.filter((partner) =>
      [partner.nom, partner.prenom, partner.phone, partner.email].some((value) =>
        value?.toLowerCase().includes(query),
      ),
    );
  }, [partners, search]);

  const linkedRooms = rooms.filter((room) => Boolean(room.partnerId));
  const roomsFor = (id: string) => linkedRooms.filter((room) => room.partnerId === id).length;
  const initialsOf = (partner: Partner) =>
    `${partner.prenom?.charAt(0) ?? ''}${partner.nom.charAt(0) ?? ''}`.toUpperCase() || 'P';

  if (chrome.gerant && !chrome.gerant.is_principal) {
    return <Navigate to={`${homePath}/gerant`} replace />;
  }

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!nom.trim() || !phone.trim()) {
      setFormError('Le nom et le numéro du partenaire sont requis.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const created = await apiPartners.create({
        nom: nom.trim(),
        prenom: prenom.trim() || undefined,
        phone: phone.trim(),
        email: email.trim() || undefined,
      });
      setPartners((current) => [created, ...current]);
      setNom('');
      setPrenom('');
      setPhone('');
      setEmail('');
    } catch {
      setFormError("L'enregistrement a échoué. Vérifiez le numéro saisi.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await apiPartners.delete(id);
      setPartners((current) => current.filter((partner) => partner.id !== id));
    } catch {
      setError('Impossible de supprimer ce contact.');
    }
  };

  return (
    <div className={`gerant-maq2 bg-[#f5f8fc] text-dash-navy antialiased${themeClass}`}>
      {/* Sprite identique à celui des autres pages de l'espace gérant. */}
      <svg className="absolute h-0 w-0" aria-hidden="true">
        <symbol id="home" viewBox="0 0 24 24"><path d="M3 11l9-8 9 8M5 10v10h14V10M10 20v-5h4v5" /></symbol>
        <symbol id="bed" viewBox="0 0 24 24"><path d="M3 20V5M3 16h18v4M21 16v-4a3 3 0 0 0-3-3h-7v7" /><circle cx="7" cy="11" r="1.5" /></symbol>
        <symbol id="cal" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></symbol>
        <symbol id="chat" viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-5.4A8 8 0 1 1 21 12z" /></symbol>
        <symbol id="shield" viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4" /></symbol>
        <symbol id="user" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></symbol>
        <symbol id="crown" viewBox="0 0 24 24"><path d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5z" fill="currentColor" /></symbol>
        <symbol id="mega" viewBox="0 0 24 24"><path d="M3 11v3l12 5V6zM15 9a3 3 0 0 1 0 6M6 15l1 5h3l-1-4" /></symbol>
        <symbol id="down" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6" /></symbol>
        <symbol id="right" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" /></symbol>
        <symbol id="plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></symbol>
        <symbol id="pc" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></symbol>
        <symbol id="tag" viewBox="0 0 24 24"><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8.5" r="1" /></symbol>
        <symbol id="bell" viewBox="0 0 24 24"><path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" /></symbol>
        <symbol id="search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></symbol>
        <symbol id="bulb" viewBox="0 0 24 24"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z" /></symbol>
        <symbol id="doc" viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM9 13h6M9 17h6" /></symbol>
        <symbol id="mail" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></symbol>
        <symbol id="list" viewBox="0 0 24 24"><path d="M4 6h2M4 12h2M4 18h2M9 6h11M9 12h11M9 18h11" /></symbol>
        <symbol id="pencil" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></symbol>
        <symbol id="phone" viewBox="0 0 24 24"><path d="M6 3h4l2 5-2.5 1.5a12 12 0 0 0 5 5L16 12l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z" /></symbol>
        <symbol id="trash" viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></symbol>
        <symbol id="lock" viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></symbol>
      </svg>

      <div className="flex min-h-screen">
        {mobileOpen && <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={closeMobile} />}
        <div className={`${mobileOpen ? 'fixed inset-y-0 left-0 z-50 lg:static' : 'hidden lg:block'}`}>
          <GerantSidebar className={mobileOpen ? '!flex' : ''} />
        </div>

        <main className="min-w-0 flex-1 px-4 py-4 lg:px-7">
          <header className="flex items-center gap-4">
            <MobileMenuButton onOpen={openMobile} />
            <label className="hidden sm:flex card flex max-w-3xl flex-1 items-center gap-3 px-5 py-3 text-slate-400">
              <Icon id="search" className="i h-5 w-5" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Rechercher un partenaire, un numéro…"
                className="w-full bg-transparent text-sm outline-none placeholder:text-slate-400"
              />
            </label>
            <GerantThemeToggle />
            <button type="button" className="relative ml-auto p-2 text-dash-navy" aria-label="Notifications">
              <Icon id="bell" className="i h-6 w-6" />
              {chrome.messagesUnread > 0 && (
                <span className="absolute right-0.5 top-0 grid h-4 w-4 place-items-center rounded-full bg-dash-brand text-[10px] font-bold text-white">
                  {chrome.messagesUnread}
                </span>
              )}
            </button>
            <div className="card flex items-center gap-3 py-2 pl-2 pr-4">
              <span className="avatar h-10 w-10 text-xs">{chrome.initials}</span>
              <div className="hidden text-xs sm:block">
                <p className="font-semibold">{chrome.displayName}</p>
                <p className="text-slate-400">Gérant</p>
              </div>
              <GerantLogoutButton className="ml-1" />
            </div>
          </header>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="dash-page-head dash-page-head--xl">Mes partenaires</h1>
              <p className="mt-1 text-sm text-slate-500">
                Enregistrez les propriétaires des logements que vous publiez. Leur numéro reste privé.
              </p>
            </div>
            <button
              type="button"
              onClick={() => nomInputRef.current?.focus()}
              className="btn-primary"
            >
              <Icon id="plus" className="i h-5 w-5" />
              Ajouter un partenaire
            </button>
          </div>

          {(error || loading) && (
            <p role={error ? 'alert' : undefined} className={`mt-4 text-sm ${error ? 'text-red-600' : 'text-slate-500'}`}>
              {error || 'Chargement de vos partenaires...'}
            </p>
          )}

          <div className="mt-5 flex items-start gap-3 rounded-xl border border-orange-100 bg-orange-50 px-4 py-3 text-xs text-dash-brand-dark">
            <Icon id="lock" className="i mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-medium">Coordonnées strictement privées</p>
              <p className="mt-1 text-[11px] opacity-80">
                Ces contacts ne sont pas des comptes utilisateurs : ils ne peuvent pas se connecter et
                leur numéro n'apparaît ni sur l'annonce ni dans la messagerie.
              </p>
            </div>
          </div>

          <div className="mt-5 grid items-start gap-5 xl:grid-cols-[1fr_340px]">
            <div className="min-w-0 space-y-5">
              {/* Cartes de synthèse — même vocabulaire visuel que le Dashboard. */}
              <div className="grid grid-cols-2 gap-3 sm:gap-5">
                <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sky-100 text-sky-500 sm:h-14 sm:w-14">
                    <Icon id="user" className="i h-6 w-6 sm:h-7 sm:w-7" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs leading-tight text-slate-600 sm:text-sm">Partenaires enregistrés</p>
                    <p className="text-2xl font-bold sm:text-3xl">{loading ? '…' : partners.length}</p>
                    <p className="mt-1 text-[10px] font-medium text-sky-500 sm:text-xs">Contacts privés</p>
                  </div>
                </div>
                <div className="card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-orange-100 text-dash-brand sm:h-14 sm:w-14">
                    <Icon id="bed" className="i h-6 w-6 sm:h-7 sm:w-7" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs leading-tight text-slate-600 sm:text-sm">Logements confiés</p>
                    <p className="text-2xl font-bold sm:text-3xl">{loading ? '…' : linkedRooms.length}</p>
                    <p className="mt-1 text-[10px] font-medium text-dash-brand sm:text-xs">Chambres rattachées</p>
                  </div>
                </div>
              </div>

              <section className="card p-5">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h2 className="text-lg font-bold">Contacts enregistrés</h2>
                  <span className="inline-flex shrink-0 items-center rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-600">
                    {filtered.length} contact{filtered.length > 1 ? 's' : ''}
                  </span>
                </div>

                <label className="field mb-4 !rounded-xl !py-0">
                  <Icon id="search" className="i !static ml-4 !h-5 !w-5 !text-slate-500" />
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Rechercher un partenaire, un numéro…"
                    className="w-full bg-transparent px-3 py-3.5 outline-none placeholder:text-slate-400"
                  />
                </label>

                {!loading && !error && filtered.length === 0 && (
                  <div className="flex flex-col items-center gap-3 rounded-xl bg-slate-50 px-4 py-8 text-center">
                    <span className="grid h-12 w-12 place-items-center rounded-full bg-slate-100 text-slate-400">
                      <Icon id="user" className="i h-6 w-6" />
                    </span>
                    <div>
                      <p className="text-sm font-semibold">Aucun partenaire</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {search
                          ? 'Aucun contact ne correspond à votre recherche.'
                          : 'Ajoutez un contact pour publier une chambre pour son compte.'}
                      </p>
                    </div>
                  </div>
                )}

                {!loading && filtered.length > 0 && (
                  <ul className="space-y-3">
                    {filtered.map((partner) => {
                      const count = roomsFor(partner.id);
                      return (
                        <li
                          key={partner.id}
                          className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-50 p-3 transition hover:bg-orange-50 sm:gap-4 sm:p-4"
                        >
                          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-sky-100 text-sm font-bold text-sky-600 sm:h-12 sm:w-12">
                            {initialsOf(partner)}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">
                              {partner.nom}{partner.prenom ? ` ${partner.prenom}` : ''}
                            </p>
                            <p className="flex items-center gap-1.5 text-xs text-slate-500">
                              <Icon id="phone" className="i h-3.5 w-3.5" />
                              {partner.phone}
                            </p>
                            {partner.email && (
                              <p className="truncate text-xs text-slate-400">{partner.email}</p>
                            )}
                          </div>
                          <span className="inline-flex shrink-0 items-center rounded-full bg-slate-100 px-3 py-1 text-[11px] font-semibold text-slate-600">
                            {count} logement{count > 1 ? 's' : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleDelete(partner.id)}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg !bg-white text-slate-400 transition hover:!bg-red-50 hover:!text-red-600"
                            aria-label={`Supprimer ${partner.nom}`}
                          >
                            <Icon id="trash" className="i h-4 w-4" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            </div>

            <form onSubmit={handleCreate} className="card p-5">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-orange-100 text-dash-brand">
                  <Icon id="plus" className="i h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-base font-bold">Nouveau partenaire</h2>
                  <p className="mt-0.5 text-xs text-slate-500">Numéro visible uniquement par vous.</p>
                </div>
              </div>
              <div className="mt-4 grid gap-4">
                <div>
                  <label htmlFor="partenaire-nom" className="block text-xs font-medium text-slate-600">
                    Nom <span className="text-red-500">*</span>
                  </label>
                  <span className="field mt-1.5">
                    <input
                      id="partenaire-nom"
                      ref={nomInputRef}
                      className="w-full bg-transparent px-4 py-3 outline-none placeholder:text-slate-400"
                      value={nom}
                      onChange={(event) => setNom(event.target.value)}
                      placeholder="Ex : Diallo"
                    />
                  </span>
                </div>
                <div>
                  <label htmlFor="partenaire-prenom" className="block text-xs font-medium text-slate-600">
                    Prénom
                  </label>
                  <span className="field mt-1.5">
                    <input
                      id="partenaire-prenom"
                      className="w-full bg-transparent px-4 py-3 outline-none placeholder:text-slate-400"
                      value={prenom}
                      onChange={(event) => setPrenom(event.target.value)}
                      placeholder="Ex : Amadou"
                    />
                  </span>
                </div>
                <div>
                  <label htmlFor="partenaire-phone" className="block text-xs font-medium text-slate-600">
                    Numéro privé <span className="text-red-500">*</span>
                  </label>
                  <span className="field mt-1.5">
                    <input
                      id="partenaire-phone"
                      type="tel"
                      className="w-full bg-transparent px-4 py-3 outline-none placeholder:text-slate-400"
                      value={phone}
                      onChange={(event) => setPhone(event.target.value)}
                      placeholder="+225 07 00 00 00 00"
                    />
                  </span>
                </div>
                <div>
                  <label htmlFor="partenaire-email" className="block text-xs font-medium text-slate-600">
                    Email (facultatif)
                  </label>
                  <span className="field mt-1.5">
                    <input
                      id="partenaire-email"
                      type="email"
                      className="w-full bg-transparent px-4 py-3 outline-none placeholder:text-slate-400"
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="partenaire@exemple.com"
                    />
                  </span>
                </div>
              </div>
              {formError && <p role="alert" className="mt-3 text-xs font-medium text-red-600">{formError}</p>}
              <button
                type="submit"
                disabled={saving}
                className="btn-primary mt-4 w-full"
              >
                <Icon id="plus" className="i h-5 w-5" />
                {saving ? 'Enregistrement…' : 'Enregistrer le contact'}
              </button>
            </form>
          </div>
        </main>
      </div>
    </div>
  );
}
