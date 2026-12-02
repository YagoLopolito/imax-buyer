import { readFileSync, existsSync } from 'node:fs';
import { validateConfig, type Config } from '../src/config.ts';

export const fixture = (name: string) => readFileSync(`tests/fixtures/${name}`, 'utf8');
export const fixtureJson = (name: string) => JSON.parse(fixture(name));

export function testConfig(over: Partial<Config['monitor']> = {}): Config {
  const cfg = validateConfig(JSON.parse(readFileSync('config.json', 'utf8')));
  cfg.monitor = { ...cfg.monitor, ...over };
  cfg.ui.url = '';
  return cfg;
}

export interface FakeSite {
  /** filmId → JSON del tree (string). Si no está y hay fixture, se usa el fixture. */
  trees?: Record<number, unknown>;
  films?: unknown;
  home?: string;
  /** URLs que responden con este status. */
  fail?: Record<string, number>;
}

/** fetch falso que sirve los fixtures reales; nunca le pega al sitio. */
export function fakeFetch(site: FakeSite = {}): typeof fetch & { calls: string[] } {
  const calls: string[] = [];
  const f = async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const status = Object.entries(site.fail ?? {}).find(([k]) => url.includes(k))?.[1];
    if (status) return new Response('error', { status });
    if (url.endsWith('/films')) return Response.json(site.films ?? fixtureJson('api-films.json'));
    const m = /\/films\/(\d+)\/tree\/3250$/.exec(url);
    if (m) {
      const id = Number(m[1]);
      if (site.trees && id in site.trees) return Response.json(site.trees[id]);
      const file = `tests/fixtures/api-tree-${id}-3250.json`;
      if (existsSync(file)) return new Response(readFileSync(file, 'utf8'));
      return Response.json({ id, name: `Película ${id}`, days: {} });
    }
    if (url.startsWith('https://www.todoshowcase.com/'))
      return new Response(site.home ?? fixture('home-full.html'));
    return new Response('not found', { status: 404 });
  };
  return Object.assign(f as typeof fetch, { calls });
}

export const noSleep = async () => {};
