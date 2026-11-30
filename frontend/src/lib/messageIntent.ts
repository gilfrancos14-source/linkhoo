/**
 * Intention « écrire au gérant » conservée entre la fiche chambre et
 * l'authentification. Le visiteur non connecté part se connecter/s'inscrire ;
 * au retour, la page d'auth crée la conversation et l'ouvre directement.
 */

const STORAGE_KEY = 'linkhoo:pending-message-room';

export interface MessageIntent {
  market: string;
  roomId: string;
}

export function rememberMessageRoom(market: string, roomId: string): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ market, roomId }));
  } catch {
    // Stockage indisponible (navigation privée) : l'intention est simplement
    // perdue, l'utilisateur retombe sur son espace comme avant.
  }
}

/** Lit puis efface l'intention : elle ne doit servir qu'une seule fois. */
export function takeMessageRoom(): MessageIntent | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<MessageIntent>;
    if (
      typeof parsed.market === 'string' &&
      parsed.market.trim() &&
      typeof parsed.roomId === 'string' &&
      parsed.roomId.trim()
    ) {
      return { market: parsed.market, roomId: parsed.roomId };
    }
  } catch {
    // Donnée illisible : on l'a déjà supprimée, on repart sans intention.
  }
  return null;
}
