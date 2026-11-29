import { useEffect, useState } from 'react';
import { isMarketCode, type MarketCode } from '../config/markets';
import { apiDiscover, type DetectedMarketResponse } from '../lib/api';

/**
 * Marché déduit de la position du visiteur (géolocalisation IP côté backend).
 * `null` tant que la détection n'a pas répondu, si le pays est inconnu ou si
 * le réseau est indisponible.
 */
export function useDetectedMarket(enabled = true): MarketCode | null {
  const [market, setMarket] = useState<MarketCode | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;

    // Un mock partiel de l'API (tests, ancien bundle) ne doit jamais faire
    // planter le rendu pour un simple lien de navigation.
    const detect = apiDiscover.market;
    if (typeof detect !== 'function') return;

    detect()
      .then((data: DetectedMarketResponse) => {
        // Une IP anonymisée ou incohérente ne présélectionne aucun marché :
        // le visiteur choisit explicitement son pays.
        if (!alive) return;
        if (data?.status === 'review') {
          setMarket(null);
          return;
        }
        setMarket(isMarketCode(data?.market) ? data.market : null);
      })
      .catch(() => {
        // Détection non bloquante : l'appelant garde son marché de repli.
      });

    return () => {
      alive = false;
    };
  }, [enabled]);

  return market;
}

/**
 * Marché des liens de compte (connexion, inscription, « Devenir hôte »).
 *
 * L'IP du visiteur fait toujours foi — même si l'on browse /ci ou /bj : c'est
 * le comportement attendu en production, indépendamment du marché affiché.
 * Repli CI pendant la détection ou si elle échoue (comportement initial).
 */
export function useHostMarket(): MarketCode {
  return useDetectedMarket() ?? 'CI';
}
