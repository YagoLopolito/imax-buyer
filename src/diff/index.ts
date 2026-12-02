import { createHash } from 'node:crypto';
import type { MonitorEvent, Snapshot, State, StoredMovie, StoredShowtime } from '../types.ts';

const hash = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 12);

/**
 * Compara el snapshot con el estado anterior.
 * - NEW_MOVIE: película que no estaba en la cartelera IMAX vigente y ahora tiene funciones nuevas.
 * - NEW_SHOWTIMES: funciones nuevas (performanceId nunca visto) de una película que ya estaba.
 * Una función ya vista (seenPerformances) nunca vuelve a generar evento.
 */
export function computeEvents(state: State, snap: Snapshot, now: Date): MonitorEvent[] {
  const createdAt = now.toISOString();
  const currentMovieIds = new Set(Object.values(state.showtimes).map((s) => s.movieId));
  const fresh = snap.showtimes.filter((s) => !(String(s.performanceId) in state.seenPerformances));

  const byMovie = new Map<number, typeof fresh>();
  for (const s of fresh) byMovie.set(s.movieId, [...(byMovie.get(s.movieId) ?? []), s]);

  const events: MonitorEvent[] = [];
  for (const [movieId, showtimes] of byMovie) {
    const movie = snap.movies.find((m) => m.movieId === movieId);
    const type = currentMovieIds.has(movieId) ? 'NEW_SHOWTIMES' : 'NEW_MOVIE';
    const perfKey = showtimes
      .map((s) => s.performanceId)
      .sort((a, b) => a - b)
      .join(',');
    events.push({
      id: `${type}:${movieId}:${hash(perfKey)}`,
      type,
      createdAt,
      movie,
      showtimes,
    });
  }
  // NEW_MOVIE primero, después por título
  return events.sort(
    (a, b) =>
      Number(b.type === 'NEW_MOVIE') - Number(a.type === 'NEW_MOVIE') ||
      (a.movie?.title ?? '').localeCompare(b.movie?.title ?? ''),
  );
}

export interface ApplyOptions {
  /** Películas cuyo fetch falló: se conservan sus datos previos. */
  failedMovieIds?: number[];
  /** Primera corrida: firstSeen queda vacío (no es "nuevo", ya estaba). */
  initial?: boolean;
  /** Días hacia atrás que se recuerda un performanceId visto. */
  keepSeenDays?: number;
}

/** Devuelve el nuevo estado con el snapshot aplicado (no muta el original). */
export function applySnapshot(
  state: State,
  snap: Snapshot,
  now: Date,
  opts: ApplyOptions = {},
): State {
  const nowIso = opts.initial ? '' : now.toISOString();
  const failed = new Set(opts.failedMovieIds ?? []);

  const showtimes: Record<string, StoredShowtime> = {};
  for (const s of snap.showtimes) {
    const key = String(s.performanceId);
    const prev = state.showtimes[key];
    showtimes[key] = {
      ...s,
      firstSeen: prev?.firstSeen ?? nowIso,
      ...(prev?.seats ? { seats: prev.seats } : {}),
    };
  }
  for (const [key, s] of Object.entries(state.showtimes)) {
    if (failed.has(s.movieId) && !(key in showtimes)) showtimes[key] = s;
  }

  const activeIds = new Set(Object.values(showtimes).map((s) => s.movieId));
  const movies: Record<string, StoredMovie> = {};
  for (const m of snap.movies) {
    const prev = state.movies[String(m.movieId)];
    movies[String(m.movieId)] = {
      ...m,
      firstSeen: prev?.firstSeen ?? nowIso,
      lastSeen: now.toISOString(),
    };
  }
  for (const [key, m] of Object.entries(state.movies)) {
    if (activeIds.has(m.movieId) && !(key in movies)) movies[key] = m;
  }

  const cutoff = new Date(now.getTime() - (opts.keepSeenDays ?? 14) * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const seenPerformances: Record<string, string> = {};
  for (const [k, date] of Object.entries(state.seenPerformances)) {
    if (date >= cutoff) seenPerformances[k] = date;
  }
  for (const s of Object.values(showtimes)) seenPerformances[String(s.performanceId)] = s.date;

  return { ...state, movies, showtimes, seenPerformances };
}

/** ¿Cambió la cartelera (funciones o películas)? */
export function billboardChanged(prev: State, next: State): boolean {
  const keys = (o: object) => Object.keys(o).sort().join(',');
  if (keys(prev.showtimes) !== keys(next.showtimes)) return true;
  if (keys(prev.movies) !== keys(next.movies)) return true;
  return Object.values(next.movies).some((m) => {
    const p = prev.movies[String(m.movieId)];
    return !p || p.presale !== m.presale || p.poster !== m.poster || p.title !== m.title;
  });
}
