export type CinetpayCurrency = 'XOF' | 'XAF' | 'GNF' | 'CDF' | 'USD';

export interface CinetpayConfig {
  readonly apiKey: string;
  readonly siteId: string;
  readonly secretKey: string;
  readonly baseUrl: string;
  readonly environment: 'sandbox' | 'production';
  readonly timeoutMs: number;
  readonly applyEvents: boolean;
}

export interface CinetpayInitResponse {
  code: string;
  message: string;
  data?: { payment_token?: string; payment_url?: string; };
  api_response_id?: string;
}

export interface CinetpayCheckResponse {
  code: string;
  message: string;
  data?: {
    amount?: string | number;
    currency?: string;
    status?: string;
    payment_method?: string;
    description?: string;
    metadata?: unknown;
    operator_id?: string;
    payment_date?: string;
  };
  api_response_id?: string;
}
