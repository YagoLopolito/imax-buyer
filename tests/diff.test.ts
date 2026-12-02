import { describe, expect, it } from 'vitest';
import { applySnapshot, billboardChanged, computeEvents } from '../src/diff/index.ts';
import { parseTree } from '../src/parser/index.ts';
import { emptyState } from '../src/state.ts';
import type { Movie, Showtime, Snapshot } from '../src/types.ts';
import { fixtureJson } from './helpers.ts';

const opts = { houseId: 3250, cinemaId: 18 };
const now = new Date('2026-12-01T22:00:00Z');
const movie = (id: number, title: string): Movie => ({
  movieId: id,
  title,
  poster: '',
  presale: false,
  movieUrl: `u${id}`,
});
const snap = (showtimes: Showtime[]): Snapshot => ({
  fetchedAt: now.toISOString(),
  movies: [...new Set(showtimes.map((s) => s.movieId))].map((id) =>
    movie(id, showtimes.find((s) => s.movieId === id)!.title),
  ),
  showtimes,
  warnings: [],
  requests: 0,
});
const cliff = parseTree(fixtureJson('api-tree-6323-3250.json'), opts);
const duna = parseTree(fixtureJson('api-tree-6362-3250.json'), opts);

describe('computeEvents', () => {
  it('película nueva → NEW_MOVIE con todas sus funciones', () => {
    const ev = computeEvents(emptyState(), snap([...cliff, ...duna]), now);
    expect(ev.map((e) => e.type)).toEqual(['NEW_MOVIE', 'NEW_MOVIE']);
    expect(ev.find((e) => e.movie?.movieId === 6323)!.showtimes).toHaveLength(cliff.length);
  });

  it('sin cambios → sin eventos (dedupe)', () => {
    const s1 = applySnapshot(emptyState(), snap(cliff), now);
    expect(computeEvents(s1, snap(cliff), now)).toEqual([]);
  });

  it('funciones nuevas de una película existente → NEW_SHOWTIMES sólo con las nuevas', () => {
    const s1 = applySnapshot(emptyState(), snap(cliff.slice(0, 5)), now);
    const ev = computeEvents(s1, snap(cliff), now);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.type).toBe('NEW_SHOWTIMES');
    expect(ev[0]!.showtimes!.map((s) => s.performanceId)).toEqual(
      cliff.slice(5).map((s) => s.performanceId),
    );
  });

  it('una función que desaparece y vuelve no se re-notifica', () => {
    const s1 = applySnapshot(emptyState(), snap(cliff), now);
    const s2 = applySnapshot(s1, snap(cliff.slice(1)), now);
    expect(computeEvents(s2, snap(cliff), now)).toEqual([]);
  });

  it('ids de evento estables para el mismo conjunto', () => {
    const a = computeEvents(emptyState(), snap(duna), now);
    const b = computeEvents(emptyState(), snap(duna), new Date());
    expect(a[0]!.id).toBe(b[0]!.id);
  });
});

describe('applySnapshot', () => {
  it('conserva firstSeen y las funciones de películas que fallaron', () => {
    const s1 = applySnapshot(emptyState(), snap([...cliff, ...duna]), now);
    const later = new Date('2026-12-01T22:05:00Z');
    const s2 = applySnapshot(s1, snap(cliff), later, { failedMovieIds: [6362] });
    expect(Object.keys(s2.showtimes)).toHaveLength(cliff.length + duna.length);
    expect(s2.showtimes[String(cliff[0]!.performanceId)]!.firstSeen).toBe(now.toISOString());
    expect(s2.movies['6362']).toBeDefined();
  });

  it('saca películas sin funciones y detecta el cambio', () => {
    const s1 = applySnapshot(emptyState(), snap([...cliff, ...duna]), now);
    const s2 = applySnapshot(s1, snap(cliff), now);
    expect(s2.movies['6362']).toBeUndefined();
    expect(billboardChanged(s1, s2)).toBe(true);
    expect(billboardChanged(s2, applySnapshot(s2, snap(cliff), now))).toBe(false);
  });

  it('olvida performanceIds viejos', () => {
    const s = { ...emptyState(), seenPerformances: { '1': '2026-01-01', '2': '2026-11-30' } };
    const s2 = applySnapshot(s, snap([]), now);
    expect(s2.seenPerformances).toEqual({ '2': '2026-11-30' });
  });
});
