export type RoutingMetricProvider = 'google' | 'ors';

export interface RoutingMetricEvent {
  provider: RoutingMetricProvider;
  market?: string | null;
  ok: boolean;
  durationMs: number;
  error?: string;
  quotaHit?: boolean;
  fallbackFrom?: RoutingMetricProvider;
}

interface ProviderCounters {
  total: number;
  success: number;
  failure: number;
  quotaErrors: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastQuotaAt: string | null;
  lastError: string | null;
  lastDurationMs: number | null;
  lastMarket: string | null;
}

interface RoutingMetricsState {
  startedAt: string;
  providers: Record<RoutingMetricProvider, ProviderCounters>;
  fallbackCount: number;
  recentEvents: Array<RoutingMetricEvent & { at: string }>;
}

const MAX_RECENT = 50;

function emptyCounters(): ProviderCounters {
  return {
    total: 0,
    success: 0,
    failure: 0,
    quotaErrors: 0,
    lastSuccessAt: null,
    lastFailureAt: null,
    lastQuotaAt: null,
    lastError: null,
    lastDurationMs: null,
    lastMarket: null,
  };
}

const state: RoutingMetricsState = {
  startedAt: new Date().toISOString(),
  providers: {
    google: emptyCounters(),
    ors: emptyCounters(),
  },
  fallbackCount: 0,
  recentEvents: [],
};

function trimError(err: unknown): string {
  const msg = err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err);
  return String(msg || 'unknown_error').slice(0, 300);
}

export function isQuotaOrRateLimitError(err: unknown): boolean {
  const msg = trimError(err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('ratelimit') ||
    msg.includes('too many requests') ||
    msg.includes('resource_exhausted') ||
    msg.includes('over_query_limit') ||
    msg.includes('daily limit') ||
    msg.includes('request limit') ||
    msg.includes('403')
  );
}

export function recordRoutingMetric(event: RoutingMetricEvent): void {
  const p = state.providers[event.provider];
  p.total += 1;
  p.lastDurationMs = Math.max(0, Math.round(event.durationMs));
  p.lastMarket = event.market ?? null;
  if (event.ok) {
    p.success += 1;
    p.lastSuccessAt = new Date().toISOString();
    p.lastError = null;
  } else {
    p.failure += 1;
    p.lastFailureAt = new Date().toISOString();
    p.lastError = trimError(event.error);
    if (event.quotaHit) {
      p.quotaErrors += 1;
      p.lastQuotaAt = p.lastFailureAt;
    }
  }
  if (event.fallbackFrom) state.fallbackCount += 1;

  state.recentEvents.unshift({
    ...event,
    at: new Date().toISOString(),
    error: event.error ? trimError(event.error) : undefined,
  });
  if (state.recentEvents.length > MAX_RECENT) state.recentEvents.length = MAX_RECENT;
}

export function getRoutingMetrics() {
  return {
    startedAt: state.startedAt,
    fallbackCount: state.fallbackCount,
    providers: state.providers,
    recentEvents: state.recentEvents,
  };
}

export function resetRoutingMetricsForTests(): void {
  state.startedAt = new Date().toISOString();
  state.providers.google = emptyCounters();
  state.providers.ors = emptyCounters();
  state.fallbackCount = 0;
  state.recentEvents = [];
}
