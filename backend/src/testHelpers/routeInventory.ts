import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';

interface StackLayer {
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
  };
  handle?: {
    stack?: StackLayer[];
  };
  regexp?: RegExp;
}

const SNAPSHOT_PATH = path.resolve(
  process.cwd(),
  'src/tests/route-inventory.snapshot.json',
);

function joinPath(prefix: string, suffix: string): string {
  const left = prefix === '/' ? '' : prefix.replace(/\/+$/, '');
  const right = suffix === '/' ? '' : suffix.replace(/^\/+/, '');
  const joined = `${left}/${right}`;
  return joined.length > 1 ? joined.replace(/\/+$/, '') : '/';
}

/**
 * Extrait le chemin de montage encodé par Express 4 dans `layer.regexp`.
 * Exemple : `^\/api\/rooms\/?(?=\/|$)` → `/api/rooms`.
 */
function mountPathFromRegexp(regexp?: RegExp): string {
  if (!regexp) return '';
  const source = regexp.source.replace(/^\^/, '').replace(/\\\/\?\(\?=\\\/\|\$\)$/, '');
  return source.replace(/\\\//g, '/');
}

function walkStack(stack: StackLayer[], prefix: string, routes: string[]): void {
  for (const layer of stack) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const methods = Object.keys(layer.route.methods ?? {})
        .filter((method) => layer.route!.methods[method] && method !== '_all')
        .map((method) => method.toUpperCase());
      for (const routePath of paths) {
        for (const method of methods) {
          routes.push(`${method} ${joinPath(prefix, routePath)}`);
        }
      }
      continue;
    }
    if (Array.isArray(layer.handle?.stack)) {
      const mount = mountPathFromRegexp(layer.regexp);
      walkStack(layer.handle.stack, joinPath(prefix, mount), routes);
    }
  }
}

/**
 * Inventaire trié de toutes les routes HTTP montées sur l'application.
 * Sert de garde-fou : retirer une route sans alias casse le test.
 */
export function collectRoutes(app: Express): string[] {
  const root = (app as unknown as { _router?: { stack?: StackLayer[] } })._router;
  if (!root?.stack) return [];
  const routes: string[] = [];
  walkStack(root.stack, '', routes);
  return [...new Set(routes)].sort();
}

export function readRouteSnapshot(): string[] {
  return JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8')) as string[];
}

export function writeRouteSnapshot(routes: string[]): void {
  fs.mkdirSync(path.dirname(SNAPSHOT_PATH), { recursive: true });
  fs.writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(routes, null, 2)}\n`);
}
