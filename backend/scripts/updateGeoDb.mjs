import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// Base MMDB CC0 d'openipdata.org : pays, ville, fuseau et traits VPN/proxy.
const URL = 'https://github.com/shingrus/openipdata.org/releases/latest/download/openipdata-org-ip2geo.mmdb';
const target = process.env.GEOIP_DB_PATH ?? path.resolve('data/geoip.mmdb');

const res = await fetch(URL);
if (!res.ok) throw new Error(`Téléchargement GeoIP échoué : HTTP ${res.status}`);
await mkdir(path.dirname(target), { recursive: true });
await writeFile(target, Buffer.from(await res.arrayBuffer()));
console.log(`Base GeoIP mise à jour : ${target}`);
