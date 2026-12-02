import type { Showtime } from '../types.ts';

export const TICKETS_BASE = 'https://entradas.todoshowcase.com/showcase';

export class ParseError extends Error {}

export interface FilmListItem {
  id: number;
  name: string;
}

/** Valida y normaliza la respuesta de GET /films. */
export function parseFilmList(json: unknown): FilmListItem[] {
  if (!Array.isArray(json)) throw new ParseError('/films no devolvió un array');
  return json.map((f, i) => {
    if (!f || !Number.isInteger(f.id) || typeof f.name !== 'string') {
      throw new ParseError(`/films[${i}] sin id/name válidos`);
    }
    return { id: f.id as number, name: (f.name as string).trim() };
  });
}

export function movieUrl(movieId: number, houseId: number): string {
  return `${TICKETS_BASE}/pelicula?filmid=${movieId}&house_id=${houseId}`;
}

export function performanceUrl(p: {
  movieId: number;
  performanceId: number;
  cinemaId: number;
  billboardDate: string;
  showId: string;
}): string {
  const q = new URLSearchParams({
    filmid: String(p.movieId),
    perf: String(p.performanceId),
    cinema: String(p.cinemaId),
    date: p.billboardDate,
    show: p.showId,
  });
  return `${TICKETS_BASE}/pelicula.aspx?${q}`;
}

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^(N\s+)?(\d{1,2}):(\d{2})$/;

export interface ParseTreeOptions {
  houseId: number;
  cinemaId: number;
}

/**
 * Normaliza la respuesta de GET /films/{id}/tree/{houseId} a funciones IMAX.
 * Lanza ParseError si la estructura no es la esperada (→ MONITOR_BROKEN).
 */
export function parseTree(json: unknown, opts: ParseTreeOptions): Showtime[] {
  const tree = json as {
    id?: unknown;
    name?: unknown;
    days?: Record<string, unknown>;
  };
  if (!tree || typeof tree !== 'object') throw new ParseError('tree no es un objeto');
  if (!Number.isInteger(tree.id)) throw new ParseError('tree sin id');
  if (typeof tree.name !== 'string') throw new ParseError(`tree ${tree.id} sin name`);
  if (tree.days == null || typeof tree.days !== 'object' || Array.isArray(tree.days)) {
    throw new ParseError(`tree ${tree.id} sin days`);
  }
  const movieId = tree.id as number;
  const title = tree.name.trim();
  const out: Showtime[] = [];

  for (const [day, cinemas] of Object.entries(tree.days)) {
    if (!DATE_RE.test(day)) throw new ParseError(`tree ${movieId}: fecha inválida "${day}"`);
    if (!Array.isArray(cinemas)) throw new ParseError(`tree ${movieId}: days[${day}] no es array`);
    for (const cinema of cinemas) {
      if (!Number.isInteger(cinema?.id) || !Array.isArray(cinema?.formats)) {
        throw new ParseError(`tree ${movieId}: cine inválido en ${day}`);
      }
      const isImaxCinema = cinema.id === opts.cinemaId || /imax/i.test(String(cinema.name));
      if (!isImaxCinema) continue;
      for (const format of cinema.formats) {
        if (typeof format?.formatDescription !== 'string' || !Array.isArray(format.performances)) {
          throw new ParseError(`tree ${movieId}: formato inválido en ${day}`);
        }
        if (!/imax/i.test(format.formatDescription)) continue;
        for (const perf of format.performances) {
          const m = TIME_RE.exec(String(perf?.showTime ?? '').trim());
          if (!Number.isInteger(perf?.performanceId) || !m) {
            throw new ParseError(`tree ${movieId}: función inválida en ${day}`);
          }
          const lateNight = Boolean(m[1]);
          const time = `${m[2]!.padStart(2, '0')}:${m[3]}`;
          const base = {
            movieId,
            performanceId: perf.performanceId as number,
            cinemaId: cinema.id as number,
            billboardDate: day,
            showId: String(format.showId ?? ''),
          };
          out.push({
            movieId,
            title,
            format: format.formatDescription.trim(),
            cinema: String(cinema.name ?? 'IMAX').trim(),
            date: lateNight ? addDays(day, 1) : day,
            billboardDate: day,
            time,
            lateNight,
            performanceId: base.performanceId,
            showId: base.showId,
            url: performanceUrl(base),
            movieUrl: movieUrl(movieId, opts.houseId),
            onSale: true,
          });
        }
      }
    }
  }
  return out.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}
