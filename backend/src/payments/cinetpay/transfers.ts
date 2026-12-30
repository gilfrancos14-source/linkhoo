/**
 * Fonctions utilitaires pour les transferts CinetPay.
 *
 * Mapping des statuts, validation des montants, formatage des numéros.
 */

import { CinetpayTransferClient, CinetpayTransferCheckResponse } from './transferClient';
import type { MarketCode } from '../../config/markets';
import { CinetpayTransferApiError } from './transferClient';

/**
 * Statuts de transfert CinetPay.
 */
export type CinetpayTransferStatus = 'NEW' | 'REC' | 'VAL' | 'REJ' | 'NOS';
export type CinetpaySendingStatus = 'CONFIRM' | 'PENDING';

/**
 * Mapping des statuts CinetPay vers statuts internes.
 */
export function mapCinetpayTransferStatus(cinetpayStatus: CinetpayTransferStatus): 'processing' | 'succeeded' | 'failed' | 'scheduled' {
  switch (cinetpayStatus) {
    case 'NEW':
    case 'REC':
    case 'NOS':
      return 'processing';
    case 'VAL':
      return 'succeeded';
    case 'REJ':
      return 'failed';
    default:
      return 'processing';
  }
}

/**
 * Statuts considérés comme terminaux (ne plus relancer).
 */
export const TERMINAL_TRANSFER_STATUSES = new Set<CinetpayTransferStatus>(['VAL', 'REJ']);

/**
 * Configuration des montants par marché pour les transferts.
 */
export const TRANSFER_AMOUNT_LIMITS: Record<MarketCode, { min: number; max: number; currency: string }> = {
  CI: { min: 200, max: 1500000, currency: 'XOF' },
  BJ: { min: 500, max: 200000, currency: 'XOF' },
  SN: { min: 200, max: 2000000, currency: 'XOF' }, // 200k pour compte plafonné, 2M pour compte déplafonné
  TG: { min: 150, max: 200000, currency: 'XOF' },
  CM: { min: 500, max: 700000, currency: 'XAF' },
  BF: { min: 500, max: 1000000, currency: 'XOF' },
  GN: { min: 1000, max: 10000000, currency: 'GNF' },
  ML: { min: 500, max: 1000000, currency: 'XOF' },
  CD: { min: 1000, max: 5000000, currency: 'CDF' },
  // NE n'a pas de transfert configuré
  NE: { min: 0, max: 0, currency: 'XOF' },
  // CG/GA n'ont pas de transfert configuré
  CG: { min: 0, max: 0, currency: 'XAF' },
  GA: { min: 0, max: 0, currency: 'XAF' },
};

/**
 * Opérateurs supportés par marché.
 */
export const TRANSFER_OPERATORS: Record<MarketCode, string[]> = {
  CI: ['OM', 'MTN', 'WAVE'],
  BJ: ['MTN', 'MOOV'],
  SN: ['OM', 'WAVE', 'FREE'],
  TG: ['TMONEY', 'MOOV'],
  CM: ['OM', 'MTN'],
  BF: ['OM', 'MOOV'],
  GN: ['OM', 'MTN'],
  ML: ['OM', 'MOOV'],
  CD: ['OM', 'MPESA', 'AIRTEL'],
  NE: [],
  CG: [],
  GA: [],
};

/**
 * Valide un montant pour un marché donné.
 */
export function validateTransferAmount(market: MarketCode, amount: number): { valid: boolean; error?: string } {
  const limits = TRANSFER_AMOUNT_LIMITS[market];
  
  if (limits.min === 0 && limits.max === 0) {
    return { 
      valid: false, 
      error: `Les transferts ne sont pas disponibles pour le marché ${market}` 
    };
  }

  if (amount < limits.min) {
    return { 
      valid: false, 
      error: `Le montant minimum pour ${market} est ${limits.min} ${limits.currency}` 
    };
  }

  if (amount > limits.max) {
    return { 
      valid: false, 
      error: `Le montant maximum pour ${market} est ${limits.max} ${limits.currency}` 
    };
  }

  // Les montants doivent être des multiples de 5
  if (amount % TRANSFER_AMOUNT_STEP !== 0) {
    return { 
      valid: false, 
      error: `Le montant doit être un multiple de ${TRANSFER_AMOUNT_STEP}` 
    };
  }

  return { valid: true };
}

/** Pas des montants acceptés par l'API de transfert CinetPay. */
export const TRANSFER_AMOUNT_STEP = 5;

/**
 * Arrondit un montant AU PLUS BAS au multiple de 5 accepté par CinetPay.
 *
 * Utilisé avant l'enregistrement d'un remboursement pour que la ligne
 * `payment_refunds` reflète le montant réellement transféré : le reliquat
 * (0 à 4 unités) est absorbé par la plateforme, le client n'est jamais surpayé.
 */
export function floorTransferAmount(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  return Math.floor(amount / TRANSFER_AMOUNT_STEP) * TRANSFER_AMOUNT_STEP;
}

/**
 * Formate un numéro de téléphone pour CinetPay.
 * Supprime le '+' et s'assure que le préfixe est correct.
 */
export function formatPhoneNumberForTransfer(phone: string, market: MarketCode): { prefix: string; phone: string; error?: string } {
  const digits = phone.replace(/\D/g, '');
  // Retire le préfixe international `00` (ex. `00225…`) avant la détection de
  // l'indicatif pays, comme pour un numéro saisi avec `+`.
  const cleaned = digits.startsWith('00') ? digits.slice(2) : digits;
  
  if (!cleaned) {
    return { 
      prefix: '', 
      phone: '', 
      error: 'Numéro de téléphone invalide' 
    };
  }

  // Mapping des préfixes
  const prefixMap: Record<MarketCode, string> = {
    CI: '225',
    BJ: '229',
    SN: '221',
    TG: '228',
    CM: '237',
    BF: '226',
    GN: '224',
    ML: '223',
    CD: '243',
    NE: '227',
    CG: '242',
    GA: '241',
  };

  const expectedPrefix = prefixMap[market];
  const expectedLength = market === 'CM' || market === 'CD' ? 9 : 10;

  // Retire l'indicatif pays s'il est présent avant de contrôler la longueur
  // nationale : un numéro stocké en format international (`+225…` ou `225…`)
  // doit être accepté au même titre qu'un numéro local.
  const local = cleaned.startsWith(expectedPrefix)
    ? cleaned.slice(expectedPrefix.length)
    : cleaned;

  if (local.length !== expectedLength) {
    return { 
      prefix: '', 
      phone: '', 
      error: `Le numéro doit contenir ${expectedLength} chiffres pour ${market}` 
    };
  }

  return { 
    prefix: expectedPrefix, 
    phone: local
  };
}

/**
 * Extrait le statut d'une réponse de vérification de transfert.
 */
export function extractTransferStatus(response: CinetpayTransferCheckResponse): CinetpayTransferStatus | null {
  if (!response.data || response.data.length === 0) {
    return null;
  }

  return response.data[0].treatment_status;
}

/**
 * Extrait le statut d'envoi d'une réponse de vérification de transfert.
 */
export function extractSendingStatus(response: CinetpayTransferCheckResponse): CinetpaySendingStatus | null {
  if (!response.data || response.data.length === 0) {
    return null;
  }

  return response.data[0].sending_status;
}

/**
 * Vérifie si un transfert est terminé.
 */
export function isTransferTerminal(cinetpayStatus: CinetpayTransferStatus): boolean {
  return TERMINAL_TRANSFER_STATUSES.has(cinetpayStatus);
}

/**
 * Génère un ID de transaction client unique.
 */
export function generateClientTransactionId(prefix = 'TRF'): string {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `${prefix}-${timestamp}-${random}`;
}

/**
 * Tente de rafraîchir un token expiré.
 */
export async function handleTokenRefresh(
  client: CinetpayTransferClient,
  error: CinetpayTransferApiError
): Promise<boolean> {
  // Si c'est une erreur d'authentification (token invalide/expiré), on tente un rafraîchissement
  if (error.apiCode === '705' || error.apiCode === '706' || error.apiCode === '707') {
    try {
      await client.refreshToken();
      return true; // Le token a été rafraîchi avec succès
    } catch (refreshError) {
      console.error('Échec du rafraîchissement du token CinetPay Transfer:', refreshError);
      return false;
    }
  }
  
  return false;
}