import { describe, expect, it, beforeEach } from 'vitest';
import { getRoutingMetrics, isQuotaOrRateLimitError, recordRoutingMetric, resetRoutingMetricsForTests } from './metrics';

describe('routing metrics', () => {
  beforeEach(() => {
    resetRoutingMetricsForTests();
  });

  it('records success and failure', () => {
    recordRoutingMetric({ provider: 'ors', market: 'BJ', ok: true, durationMs: 120 });
    recordRoutingMetric({ provider: 'google', market: 'BJ', ok: false, durationMs: 80, error: 'timeout', fallbackFrom: 'ors' });

    const m = getRoutingMetrics();
    expect(m.providers.ors.success).toBe(1);
    expect(m.providers.ors.total).toBe(1);
    expect(m.providers.google.failure).toBe(1);
    expect(m.providers.google.lastError).toContain('timeout');
    expect(m.fallbackCount).toBe(1);
    expect(m.recentEvents.length).toBe(2);
  });

  it('detects quota/rate-limit errors', () => {
    expect(isQuotaOrRateLimitError(new Error('HTTP 429 Too Many Requests'))).toBe(true);
    expect(isQuotaOrRateLimitError(new Error('quota exceeded'))).toBe(true);
    expect(isQuotaOrRateLimitError(new Error('network timeout'))).toBe(false);
  });

  it('tracks quota hits', () => {
    recordRoutingMetric({ provider: 'ors', ok: false, durationMs: 10, error: '429 quota exceeded', quotaHit: true });
    const m = getRoutingMetrics();
    expect(m.providers.ors.quotaErrors).toBe(1);
    expect(m.providers.ors.lastQuotaAt).toBeTruthy();
  });
});
