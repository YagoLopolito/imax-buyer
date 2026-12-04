import type { Config } from '../config.ts';
import type { MonitorEvent, SeatInfo, State } from '../types.ts';
import { analyzeSeatMap, parseSeatMap, SeatMapError } from './index.ts';
import { SeatsError } from './showcase.ts';

/** Devuelve el HTML de butacas.aspx para la URL de compra de una función. */
export type SeatMapFetcher = ((showtimeUrl: string) => Promise<string>) & {
  /** Requests hechas hasta ahora (opcional, para el registro de la corrida). */
  requests?: () => number;
};

/** Errores seguidos (no de login) tras los que se deja de intentar en esta corrida. */
const MAX_CONSECUTIVE_ERRORS = 3;

/** Inicio de la función en hora de Buenos Aires (UTC-3, sin horario de verano). */
export function showtimeStart(s: { date: string; time: string }): number {
  return Date.parse(`${s.date}T${s.time}:00-03:00`);
}

/**
 * Elige qué funciones mirar en esta corrida (como mucho `maxPerRun`):
 * 1. las de los eventos nuevos (son las que se van a notificar),
 * 2. después, las vigentes sin chequeo o con chequeo más viejo que `refreshMinutes`,
 *    primero las que nunca se miraron y después las más viejas.
 * Nunca funciones que ya empezaron.
 */
export function pickShowtimesToCheck(
  state: State,
  events: MonitorEvent[],
  cfg: Config,
  now: Date,
): string[] {
  const max = cfg.seats.check.maxPerRun;
  const future = (key: string) => {
    const s = state.showtimes[key];
    // Las películas silenciadas no se miran (ahorra logins/requests).
    return !!s && showtimeStart(s) > now.getTime() && !(String(s.movieId) in (state.muted ?? {}));
  };
  const picked: string[] = [];
  const add = (key: string) => {
    if (picked.length < max && !picked.includes(key) && future(key)) picked.push(key);
  };

  const fresh = events
    .flatMap((e) => e.showtimes ?? [])
    .sort((a, b) => showtimeStart(a) - showtimeStart(b));
  for (const s of fresh) add(String(s.performanceId));

  const staleBefore = now.getTime() - cfg.seats.check.refreshMinutes * 60_000;
  const stale = Object.entries(state.showtimes)
    .filter(([, s]) => !s.seats || Date.parse(s.seats.checkedAt) < staleBefore)
    .sort(
      ([, a], [, b]) =>
        (a.seats ? Date.parse(a.seats.checkedAt) : 0) -
          (b.seats ? Date.parse(b.seats.checkedAt) : 0) || showtimeStart(a) - showtimeStart(b),
    );
  for (const [key] of stale) add(key);
  return picked;
}

export interface SeatCheckResult {
  checked: number;
  warnings: string[];
}

/**
 * Lee el mapa de las funciones elegidas y guarda el resultado en `state.showtimes[*].seats`
 * (muta `state`). Un login rechazado corta la corrida; otros errores se anotan por función.
 */
export async function checkSeats(
  state: State,
  keys: string[],
  fetchMap: SeatMapFetcher,
  cfg: Config,
  now: () => Date,
  log: (msg: string) => void,
): Promise<SeatCheckResult> {
  const warnings: string[] = [];
  let checked = 0;
  let consecutiveErrors = 0;
  for (const key of keys) {
    const s = state.showtimes[key];
    if (!s) continue;
    const checkedAt = now().toISOString();
    let info: SeatInfo;
    try {
      const rows = parseSeatMap(await fetchMap(s.url));
      info = analyzeSeatMap(
        rows,
        {
          count: cfg.seats.count,
          skipFrontRows: cfg.seats.skipFrontRows,
          skipSideSeats: cfg.seats.skipSideSeats,
        },
        checkedAt,
      );
      consecutiveErrors = 0;
      checked++;
      log(
        `butacas ${s.title} ${s.date} ${s.time}: ${info.occupancy}% ocupada` +
          (info.full ? ' · LLENA' : ` · mejor ${info.best?.join(', ')}`),
      );
    } catch (err) {
      const msg = (err as Error).message;
      if (err instanceof SeatsError && err.kind === 'auth') {
        warnings.push(`Butacas: ${msg}`);
        break;
      }
      info = { checkedAt, error: msg };
      consecutiveErrors++;
      log(`butacas ${s.title} ${s.date} ${s.time}: error (${msg})`);
      if (err instanceof SeatMapError) warnings.push(`Butacas: cambió el mapa de la sala (${msg})`);
    }
    state.showtimes[key] = { ...s, seats: keepPrevious(s.seats, info) };
    if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
      warnings.push(`Butacas: ${consecutiveErrors} errores seguidos, se corta (${info.error})`);
      break;
    }
  }
  return { checked, warnings: [...new Set(warnings)] };
}

/** Si falla un refresco, mejor el dato viejo que nada (pero queda registrado el error). */
function keepPrevious(prev: SeatInfo | undefined, next: SeatInfo): SeatInfo {
  if (next.error && prev && !prev.error) return { ...prev, error: next.error };
  return next;
}

/**
 * Saca de los avisos las funciones llenas (con dato de butacas sin error) y les pega el dato de
 * butacas a las que quedan. Un evento que se queda sin funciones se descarta.
 */
export function applySeatsToEvents(events: MonitorEvent[], state: State): MonitorEvent[] {
  const out: MonitorEvent[] = [];
  for (const e of events) {
    if (!e.showtimes?.length || (e.type !== 'NEW_MOVIE' && e.type !== 'NEW_SHOWTIMES')) {
      out.push(e);
      continue;
    }
    const withSeats = e.showtimes.map((s) => {
      const seats = state.showtimes[String(s.performanceId)]?.seats;
      return seats ? { ...s, seats } : s;
    });
    const keep = withSeats.filter((s) => !(s.seats && !s.seats.error && s.seats.full));
    const hidden = withSeats.length - keep.length;
    if (keep.length === 0) continue;
    out.push({ ...e, showtimes: keep, ...(hidden ? { hiddenFull: hidden } : {}) });
  }
  return out;
}
