/**
 * Client HTTP pour l'API de transfert CinetPay /v1.
 *
 * Gère l'authentification, les appels aux endpoints de transfert,
 * et la mise en cache du token d'authentification.
 */

import { CinetpayTransferConfig } from './transferConfig';

export interface CinetpayTransferAuthResponse {
  code: string;
  message: string;
  data: {
    token: string;
  };
}

export interface CinetpayTransferContact {
  prefix: string;
  phone: string;
  name: string;
  surname: string;
  email: string;
}

export interface CinetpayTransferMoneySendResponse {
  code: string;
  message: string;
  data: Array<{
    prefix: string;
    phone: string;
    amount: number;
    notify_url: string;
    client_transaction_id?: string;
    status: string;
    treatment_status: string;
    transaction_id: string;
    lot: string;
  }>;
}

export interface CinetpayTransferCheckResponse {
  code: string;
  message: string;
  data: Array<{
    transaction_id: string;
    client_transaction_id?: string;
    lot: string;
    amount: string;
    receiver: string;
    receiver_e164: string;
    operator: string;
    sending_status: 'CONFIRM' | 'PENDING';
    transfer_valid: 'Y' | 'N';
    treatment_status: 'NEW' | 'REC' | 'VAL' | 'REJ' | 'NOS';
    comment: string;
    validated_at?: string;
  }>;
}

export interface CinetpayTransferBalanceResponse {
  code: string;
  message: string;
  data: {
    amount: string;
    inUsing: string;
    available: string;
  };
}

/** Selon les endpoints CinetPay renvoie `0` ou `00` pour un succès. */
function isSuccessCode(code: string | null | undefined): boolean {
  return code === '0' || code === '00';
}

export class CinetpayTransferApiError extends Error {
  readonly statusCode: number;
  readonly apiCode: string | null;

  constructor(message: string, statusCode = 0, apiCode: string | null = null) {
    super(message);
    this.name = 'CinetpayTransferApiError';
    this.statusCode = statusCode;
    this.apiCode = apiCode;
  }
}

/**
 * Code applicatif CinetPay Transfert « aucun résultat » : seul cas où
 * l'inexistence d'un transfert est certaine (723 — NOT_FOUND). Les autres
 * codes d'erreur applicatifs peuvent être transitoires et ne doivent jamais
 * être assimilés à un transfert introuvable.
 */
export function isCinetpayTransferNotFoundApiCode(code: string | null | undefined): boolean {
  const normalized = String(code ?? '').trim().toUpperCase();
  return normalized === '723' || normalized === 'NOT_FOUND';
}

export function isCinetpayTransferNotFoundError(error: unknown): boolean {
  return (
    error instanceof CinetpayTransferApiError &&
    isCinetpayTransferNotFoundApiCode(error.apiCode)
  );
}

export class CinetpayTransferClient {
  private config: CinetpayTransferConfig;
  private token: string | null = null;
  private tokenExpiry: number = 0; // Timestamp d'expiration

  constructor(config: CinetpayTransferConfig) {
    this.config = config;
  }

  /**
   * Récupère un token d'authentification valide (avec cache).
   */
  private async ensureValidToken(): Promise<string> {
    const now = Date.now();
    
    // Si le token existe et n'est pas expiré (marge de 30s)
    if (this.token && this.tokenExpiry > now + 30000) {
      return this.token;
    }

    // Génère un nouveau token
    const response = await this.auth();
    this.token = response.data.token;
    this.tokenExpiry = now + (5 * 60 * 1000); // 5 min de validité
    
    return this.token;
  }

  /**
   * Authentification et récupération d'un token.
   */
  async auth(): Promise<CinetpayTransferAuthResponse> {
    const url = `${this.config.baseUrl}/auth/login`;
    
    const formData = new URLSearchParams();
    formData.append('apikey', this.config.apiKey);
    formData.append('password', this.config.password);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formData,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const text = await response.text();
        throw new CinetpayTransferApiError(
          `HTTP ${response.status}: ${text}`,
          response.status,
          this.extractApiCode(text),
        );
      }

      const result = (await response.json()) as CinetpayTransferAuthResponse;
      
      if (!isSuccessCode(result.code)) {
        throw new CinetpayTransferApiError(
          `Authentification échouée: ${result.message}`,
          401,
          result.code,
        );
      }

      return result;
    } catch (error) {
      clearTimeout(timeoutId);
      
      if (error instanceof Error && error.name === 'AbortError') {
        throw new CinetpayTransferApiError('Requête d\'authentification expirée (timeout)', 408);
      }
      
      throw error;
    }
  }

  /**
   * Ajoute un contact à la liste des contacts CinetPay.
   */
  async addContact(contacts: CinetpayTransferContact[]): Promise<CinetpayTransferMoneySendResponse> {
    const token = await this.ensureValidToken();
    const url = `${this.config.baseUrl}/transfer/contact`;

    const formData = new URLSearchParams();
    formData.append('token', token);
    formData.append('lang', 'fr');
    formData.append('data', JSON.stringify(contacts));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formData,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const text = await response.text();
        throw new CinetpayTransferApiError(
          `HTTP ${response.status}: ${text}`,
          response.status,
          this.extractApiCode(text),
        );
      }

      const result = (await response.json()) as CinetpayTransferMoneySendResponse;
      
      // Le code 726 est considéré comme un succès pour un contact existant
      const isSuccess = isSuccessCode(result.code) || result.code === '726';
      
      if (!isSuccess) {
        throw new CinetpayTransferApiError(
          `Ajout de contact échoué: ${result.message}`,
          400,
          result.code,
        );
      }

      return result;
    } catch (error) {
      clearTimeout(timeoutId);
      
      if (error instanceof Error && error.name === 'AbortError') {
        throw new CinetpayTransferApiError('Requête d\'ajout de contact expirée (timeout)', 408);
      }
      
      throw error;
    }
  }

  /**
   * Envoie de l'argent à un contact.
   */
  async sendMoney(params: {
    contacts: Array<{
      prefix: string;
      phone: string;
      amount: number;
      notify_url?: string;
      client_transaction_id?: string;
      payment_method?: string;
    }>;
  }): Promise<CinetpayTransferMoneySendResponse> {
    const token = await this.ensureValidToken();
    const url = `${this.config.baseUrl}/transfer/money/send/contact`;

    const formData = new URLSearchParams();
    formData.append('token', token);
    formData.append('lang', 'fr');
    formData.append('data', JSON.stringify(params.contacts));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formData,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const text = await response.text();
        throw new CinetpayTransferApiError(
          `HTTP ${response.status}: ${text}`,
          response.status,
          this.extractApiCode(text),
        );
      }

      const result = (await response.json()) as CinetpayTransferMoneySendResponse;
      
      if (!isSuccessCode(result.code)) {
        throw new CinetpayTransferApiError(
          `Envoi d'argent échoué: ${result.message}`,
          400,
          result.code,
        );
      }

      return result;
    } catch (error) {
      clearTimeout(timeoutId);
      
      if (error instanceof Error && error.name === 'AbortError') {
        throw new CinetpayTransferApiError('Requête d\'envoi d\'argent expirée (timeout)', 408);
      }
      
      throw error;
    }
  }

  /**
   * Vérifie le statut d'un transfert.
   */
  async checkTransfer(params: {
    transaction_id?: string;
    client_transaction_id?: string;
    lot?: string;
  }): Promise<CinetpayTransferCheckResponse> {
    const token = await this.ensureValidToken();
    const url = `${this.config.baseUrl}/transfer/check/money`;

    const queryParams = new URLSearchParams();
    queryParams.append('token', token);
    queryParams.append('lang', 'fr');

    if (params.transaction_id) {
      queryParams.append('transaction_id', params.transaction_id);
    } else if (params.client_transaction_id) {
      queryParams.append('client_transaction_id', params.client_transaction_id);
    } else if (params.lot) {
      queryParams.append('lot', params.lot);
    } else {
      throw new CinetpayTransferApiError('Au moins un paramètre (transaction_id, client_transaction_id ou lot) est requis', 400);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const response = await fetch(`${url}?${queryParams.toString()}`, {
        method: 'GET',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const text = await response.text();
        throw new CinetpayTransferApiError(
          `HTTP ${response.status}: ${text}`,
          response.status,
          this.extractApiCode(text),
        );
      }

      const result = (await response.json()) as CinetpayTransferCheckResponse;
      
      if (!isSuccessCode(result.code)) {
        // Seul un vrai NOT_FOUND (723) produit un 404 : un autre code d'erreur
        // (token, paramètre, erreur serveur…) ne doit jamais faire conclure à
        // tort qu'un reversement est introuvable.
        const notFound = isCinetpayTransferNotFoundApiCode(result.code);
        throw new CinetpayTransferApiError(
          `Vérification de transfert échouée: ${result.message}`,
          notFound ? 404 : 400,
          result.code,
        );
      }

      return result;
    } catch (error) {
      clearTimeout(timeoutId);
      
      if (error instanceof Error && error.name === 'AbortError') {
        throw new CinetpayTransferApiError('Requête de vérification expirée (timeout)', 408);
      }
      
      throw error;
    }
  }

  /**
   * Récupère le solde du compte de transfert.
   */
  async getBalance(): Promise<CinetpayTransferBalanceResponse> {
    const token = await this.ensureValidToken();
    const url = `${this.config.baseUrl}/transfer/check/balance`;

    const queryParams = new URLSearchParams();
    queryParams.append('token', token);
    queryParams.append('lang', 'fr');

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.config.timeoutMs);

    try {
      const response = await fetch(`${url}?${queryParams.toString()}`, {
        method: 'GET',
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const text = await response.text();
        throw new CinetpayTransferApiError(
          `HTTP ${response.status}: ${text}`,
          response.status,
          this.extractApiCode(text),
        );
      }

      const result = (await response.json()) as CinetpayTransferBalanceResponse;
      
      if (!isSuccessCode(result.code)) {
        throw new CinetpayTransferApiError(
          `Récupération du solde échouée: ${result.message}`,
          400,
          result.code,
        );
      }

      return result;
    } catch (error) {
      clearTimeout(timeoutId);
      
      if (error instanceof Error && error.name === 'AbortError') {
        throw new CinetpayTransferApiError('Requête de solde expirée (timeout)', 408);
      }
      
      throw error;
    }
  }

  /**
   * Extrait le code API d'une réponse texte.
   */
  private extractApiCode(text: string): string | null {
    try {
      const json = JSON.parse(text);
      return json.code ? String(json.code) : null;
    } catch {
      return null;
    }
  }

  /**
   * Force la régénération du token.
   */
  async refreshToken(): Promise<void> {
    this.token = null;
    this.tokenExpiry = 0;
    await this.ensureValidToken();
  }
}

