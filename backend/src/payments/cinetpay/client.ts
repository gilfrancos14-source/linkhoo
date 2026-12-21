import type {
  CinetpayConfig,
  CinetpayInitResponse,
  CinetpayCheckResponse,
} from './types';

export class CinetpayApiError extends Error {
  readonly statusCode: number;
  /** Code applicatif renvoyé par CinetPay (ex. "627"), si disponible. */
  readonly apiCode: string | null;

  constructor(message: string, statusCode = 0, apiCode: string | null = null) {
    super(message);
    this.name = 'CinetpayApiError';
    this.statusCode = statusCode;
    this.apiCode = apiCode;
  }
}

export class CinetpayClient {
  constructor(private readonly config: CinetpayConfig) {}

  private async request<T>(endpoint: string, body: unknown): Promise<T> {
    const url = `${this.config.baseUrl}${endpoint}`;
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.config.timeoutMs);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (res.status >= 500 && attempt < maxAttempts - 1) {
          clearTimeout(timeoutId);
          await new Promise((r) => setTimeout(r, 300 * Math.pow(2, attempt)));
          continue;
        }
        const text = await res.text();
        let json: any = {};
        try {
          json = text ? JSON.parse(text) : {};
        } catch {
          json = { raw: text };
        }
        if (!res.ok) {
          throw new CinetpayApiError(
            `HTTP ${res.status}: ${text}`,
            res.status,
            json?.code ? String(json.code) : null,
          );
        }
        return json as T;
      } catch (error) {
        if (
          error instanceof CinetpayApiError &&
          error.statusCode >= 400 &&
          error.statusCode < 500
        ) {
          throw error;
        }
        const isAbort = error instanceof Error && error.name === 'AbortError';
        if (attempt < maxAttempts - 1) {
          clearTimeout(timeoutId);
          await new Promise((r) => setTimeout(r, 300 * Math.pow(2, attempt)));
          continue;
        }
        if (isAbort) throw new CinetpayApiError('Requête CinetPay expirée (timeout)', 408);
        throw error;
      } finally {
        clearTimeout(timeoutId);
      }
    }
    throw new CinetpayApiError('Requête CinetPay échouée après retries', 503);
  }

  initPayment(input: {
    transaction_id: string;
    amount: number;
    currency: string;
    description: string;
    return_url: string;
    notify_url: string;
    metadata?: string;
    channels?: string;
    customer_name?: string;
    customer_surname?: string;
    customer_phone_number?: string;
  }): Promise<CinetpayInitResponse> {
    return this.request('/v2/payment', {
      apikey: this.config.apiKey,
      site_id: this.config.siteId,
      transaction_id: input.transaction_id,
      amount: input.amount,
      currency: input.currency,
      description: input.description,
      return_url: input.return_url,
      notify_url: input.notify_url,
      metadata: input.metadata,
      channels: input.channels || 'ALL',
      lang: 'fr',
      customer_name: input.customer_name || 'Client',
      customer_surname: input.customer_surname || 'Linkehoo',
      customer_phone_number: input.customer_phone_number || '',
    });
  }

  checkPayment(transactionId: string): Promise<CinetpayCheckResponse> {
    return this.request('/v2/payment/check', {
      apikey: this.config.apiKey,
      site_id: this.config.siteId,
      transaction_id: transactionId,
    });
  }
}
