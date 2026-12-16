#!/usr/bin/env node
/**
 * Prépare les données OSRM d'un marché :
 *   1. télécharge l'extrait OpenStreetMap du pays depuis Geofabrik ;
 *   2. lance osrm-extract / osrm-partition / osrm-customize dans Docker.
 *
 * Usage :
 *   node deploy/osrm/prepare-market.mjs BJ
 *   node deploy/osrm/prepare-market.mjs CI --force
 *   node deploy/osrm/prepare-market.mjs SN --skip-download
 *
 * Les données sont écrites dans deploy/osrm/data/<market>/ (ignoré par Git).
 * Le fichier .osm.pbf est conservé pour pouvoir relancer la préparation sans
 * re-télécharger plusieurs centaines de Mo.
 */
import { spawnSync } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_ROOT = path.join(SCRIPT_DIR, 'data');

/** Source Geofabrik + fichier OSRM généré, par code marché. */
const MARKETS = {
  CI: { slug: 'ivory-coast', label: "Côte d'Ivoire" },
  BJ: { slug: 'benin', label: 'Bénin' },
  SN: { slug: 'senegal-and-gambia', label: 'Sénégal & Gambie' },
  TG: { slug: 'togo', label: 'Togo' },
  CM: { slug: 'cameroon', label: 'Cameroun' },
  BF: { slug: 'burkina-faso', label: 'Burkina Faso' },
  CG: { slug: 'congo-brazzaville', label: 'Congo (Brazzaville)' },
  GA: { slug: 'gabon', label: 'Gabon' },
  GN: { slug: 'guinea', label: 'Guinée' },
  ML: { slug: 'mali', label: 'Mali' },
  NE: { slug: 'niger', label: 'Niger' },
  CD: { slug: 'congo-democratic-republic', label: 'RDC (Kinshasa)' },
};

function usage() {
  const list = Object.entries(MARKETS)
    .map(([code, m]) => `  ${code}  ${m.label}`)
    .join('\n');
  console.log(`Prépare un extrait OSRM pour un marché.

Usage :
  node deploy/osrm/prepare-market.mjs <MARKET> [options]

Marchés :
${list}

Options :
  --force          Re-télécharge et reconstruit même si les données existent
  --skip-download  Utilise le .osm.pbf déjà présent
  --image=<tag>    Image Docker OSRM (défaut : osrm/osrm-backend:v5.25.0)
  --data-dir=<dir> Dossier de données (défaut : deploy/osrm/data)
`);
}

function parseArgs(argv) {
  const options = {
    force: false,
    skipDownload: false,
    image: process.env.OSRM_IMAGE || 'osrm/osrm-backend:v5.25.0',
    dataRoot: DATA_ROOT,
  };
  let market = null;
  for (const arg of argv) {
    if (arg === '--force') options.force = true;
    else if (arg === '--skip-download') options.skipDownload = true;
    else if (arg.startsWith('--image=')) options.image = arg.slice('--image='.length);
    else if (arg.startsWith('--data-dir=')) options.dataRoot = path.resolve(arg.slice('--data-dir='.length));
    else if (arg === '--help' || arg === '-h') {
      usage();
      process.exit(0);
    } else if (arg.startsWith('--')) {
      throw new Error(`Option inconnue : ${arg}`);
    } else if (market) {
      throw new Error(`Un seul marché à la fois (reçu : ${market} et ${arg})`);
    } else {
      market = arg.toUpperCase();
    }
  }
  return { market, options };
}

function run(command, args) {
  console.log(`\n$ ${command} ${args.join(' ')}`);
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} a échoué (code ${result.status ?? 'inconnu'})`);
  }
}

async function pathExists(file) {
  try {
    const info = await stat(file);
    return info.size > 0;
  } catch {
    return false;
  }
}

async function download(url, target) {
  const temp = `${target}.part`;
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) {
    throw new Error(`Téléchargement impossible (${res.status} ${res.statusText}) : ${url}`);
  }
  const total = Number(res.headers.get('content-length') || 0);
  let received = 0;
  let lastPct = -10;
  const progress = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length;
      if (total > 0) {
        const pct = Math.floor((received / total) * 100);
        if (pct >= lastPct + 5 || pct === 100) {
          lastPct = pct;
          process.stdout.write(`\r  ${pct}% (${(received / 1e6).toFixed(1)} / ${(total / 1e6).toFixed(1)} Mo)`);
        }
      }
      callback(null, chunk);
    },
  });

  try {
    await pipeline(Readable.fromWeb(res.body), progress, createWriteStream(temp));
    if (total > 0) process.stdout.write('\n');
    await rename(temp, target);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

async function main() {
  const { market, options } = parseArgs(process.argv.slice(2));
  if (!market) {
    usage();
    process.exit(1);
  }
  const definition = MARKETS[market];
  if (!definition) {
    throw new Error(`Marché inconnu : ${market}. Lancez le script avec --help pour la liste.`);
  }

  const dataDir = path.join(options.dataRoot, market.toLowerCase());
  await mkdir(dataDir, { recursive: true });
  const osmPbf = path.join(dataDir, `${definition.slug}.osm.pbf`);
  const osrmBase = path.join(dataDir, `${definition.slug}.osrm`);
  const url = `https://download.geofabrik.de/africa/${definition.slug}/${definition.slug}-latest.osm.pbf`;

  if (!options.skipDownload) {
    const alreadyThere = await pathExists(osmPbf);
    if (alreadyThere && !options.force) {
      console.log(`Extrait déjà présent : ${osmPbf}`);
    } else {
      console.log(`Téléchargement ${definition.label} : ${url}`);
      await download(url, osmPbf);
      console.log(`Extrait prêt : ${osmPbf}`);
    }
  } else if (!(await pathExists(osmPbf))) {
    throw new Error(`--skip-download demandé mais ${osmPbf} est absent.`);
  }

  if ((await pathExists(osrmBase)) && !options.force) {
    console.log(`Données OSRM déjà préparées : ${osrmBase}`);
  } else {
    // Docker Desktop accepte les chemins Windows avec des slashs.
    const mount = `${dataDir.replace(/\\/g, '/')}:/data`;
    const pbfInContainer = `/data/${definition.slug}.osm.pbf`;

    console.log('\n1/3 Extraction OSM → OSRM');
    run('docker', ['run', '--rm', '-v', mount, options.image, 'osrm-extract', '-p', '/opt/car.lua', pbfInContainer]);
    console.log('\n2/3 Partition (algorithme MLD)');
    run('docker', ['run', '--rm', '-v', mount, options.image, 'osrm-partition', `/data/${definition.slug}.osrm`]);
    console.log('\n3/3 Personnalisation');
    run('docker', ['run', '--rm', '-v', mount, options.image, 'osrm-customize', `/data/${definition.slug}.osrm`]);
  }

  console.log(`\n✅ ${definition.label} prêt.`);
  console.log('Démarrer le service correspondant :');
  console.log(`  docker compose -f deploy/osrm/docker-compose.yml --profile ${market.toLowerCase()} up -d`);
  console.log('Puis renseigner l’URL dans backend/.env (voir deploy/osrm/README.md).');
}

main().catch((error) => {
  console.error(`\n❌ ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
