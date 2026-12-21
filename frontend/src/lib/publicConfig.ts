export interface PublicMapsConfig {
  browserApiKey: string;
  mobileApiKey: string;
}

let cached: Promise<PublicMapsConfig> | null = null;

export function getPublicMapsConfig(): Promise<PublicMapsConfig> {
  if (!cached) {
    cached = fetch('/api/public/config/maps')
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as { data?: PublicMapsConfig };
      })
      .then((json) => ({
        browserApiKey: String(json?.data?.browserApiKey || '').trim(),
        mobileApiKey: String(json?.data?.mobileApiKey || '').trim(),
      }))
      .catch(() => ({ browserApiKey: '', mobileApiKey: '' }));
  }
  return cached;
}
