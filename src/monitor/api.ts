import type { Config } from '../config.ts';
import { movieUrl, parseFilmList, parseTree, ParseError } from '../parser/index.ts';
import type { Movie, Showtime, Snapshot } from '../types.ts';
import { httpGet, sleep as realSleep, type HttpOptions } from './http.ts';
import { defaultPoster, HOME_URL, parseHomeImax, type HomeImaxMovie } from './scraper.ts';

export const API_BASE = 'https://api.voyalcine.net';

/** El monitor no pudo leer la cartelera de forma confiable → MONITOR_BROKEN. */
export class MonitorBrokenError extends Error {}

export interface FetchDeps {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  log?: (msg: string) => void;
}

export interface FullSnapshot extends Snapshot {
  /** Películas cuyo tree falló (red/HTTP): se conservan sus funciones previas. */
  failedMovieIds: number[];
}

/**
 * Barrido completo:
 * 1. GET /films → todos los IDs activos.
 * 2. GET home → pósters, ANTICIPADA y chequeo cruzado (fuente secundaria).
 * 3. GET /films/{id}/tree/{houseId} para cada ID, secuencial con pausa.
 */
export async function fetchSnapshot(cfg: Config, deps: FetchDeps = {}): Promise<FullSnapshot> {
  const wait = deps.sleep ?? realSleep;
  const log = deps.log ?? (() => {});
  const http: HttpOptions = {
    userAgent: cfg.monitor.userAgent,
    timeoutMs: cfg.monitor.timeoutMs,
    maxRetries: cfg.monitor.maxRetries,
    fetchImpl: deps.fetchImpl,
    sleep: wait,
  };
  const warnings: string[] = [];
  let requests = 0;
  const get = async (url: string) => {
    requests++;
    return httpGet(url, http);
  };

  // 1. Lista de películas (obligatoria)
  let films;
  try {
    films = parseFilmList(JSON.parse(await get(`${API_BASE}/films`)));
  } catch (err) {
    throw new MonitorBrokenError(`No se pudo leer /films: ${(err as Error).message}`);
  }
  if (films.length === 0) throw new MonitorBrokenError('/films devolvió 0 películas');

  // 2. Home (opcional)
  let home: HomeImaxMovie[] | null = null;
  try {
    await wait(cfg.monitor.requestDelayMs);
    home = parseHomeImax(await get(HOME_URL));
    if (home === null) warnings.push('La home no tiene el bloque IMAX (#cartelera_cine_40219)');
  } catch (err) {
    warnings.push(`No se pudo leer la home: ${(err as Error).message}`);
  }
  const homeById = new Map((home ?? []).map((m) => [m.movieId, m]));

  // 3. Árbol IMAX por película
  const ids = [...new Set([...films.map((f) => f.id), ...homeById.keys()])];
  const titles = new Map(films.map((f) => [f.id, f.name]));
  const showtimes: Showtime[] = [];
  const failedMovieIds: number[] = [];
  for (const id of ids) {
    await wait(cfg.monitor.requestDelayMs);
    let raw: string;
    try {
      raw = await get(`${API_BASE}/films/${id}/tree/${cfg.cinema.houseId}`);
    } catch (err) {
      failedMovieIds.push(id);
      warnings.push(`tree ${id} falló: ${(err as Error).message}`);
      continue;
    }
    try {
      showtimes.push(...parseTree(JSON.parse(raw), cfg.cinema));
    } catch (err) {
      const msg = err instanceof ParseError ? err.message : `JSON inválido en tree ${id}`;
      throw new MonitorBrokenError(`Cambió el formato de la API: ${msg}`);
    }
  }
  log(`${ids.length} películas consultadas, ${showtimes.length} funciones IMAX`);

  if (failedMovieIds.length / ids.length > cfg.monitor.maxFailedTreeRatio) {
    throw new MonitorBrokenError(
      `Fallaron ${failedMovieIds.length}/${ids.length} consultas de funciones`,
    );
  }

  // Chequeo cruzado con la home
  const withShows = new Set(showtimes.map((s) => s.movieId));
  for (const h of homeById.values()) {
    if (!withShows.has(h.movieId) && !failedMovieIds.includes(h.movieId)) {
      warnings.push(`"${h.title}" figura como IMAX en la home pero la API no tiene funciones`);
    }
  }
  if (homeById.size > 0 && showtimes.length === 0) {
    throw new MonitorBrokenError(
      `La home lista ${homeById.size} películas IMAX pero la API no devolvió ninguna función`,
    );
  }

  const movies: Movie[] = [...withShows].map((id) => {
    const h = homeById.get(id);
    const title = showtimes.find((s) => s.movieId === id)?.title ?? titles.get(id) ?? `#${id}`;
    return {
      movieId: id,
      title,
      poster: h?.poster || defaultPoster(id),
      presale: h?.presale ?? false,
      movieUrl: movieUrl(id, cfg.cinema.houseId),
    };
  });

  return {
    fetchedAt: (deps.now?.() ?? new Date()).toISOString(),
    movies,
    showtimes,
    warnings,
    requests,
    failedMovieIds,
  };
}
