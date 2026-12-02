import { readFileSync } from 'node:fs';
import type { EventType } from './types.ts';

export interface ChannelConfig {
  enabled: boolean;
  events: EventType[];
}

export interface Config {
  cinema: { houseId: number; cinemaId: number; name: string };
  monitor: {
    userAgent: string;
    requestDelayMs: number;
    timeoutMs: number;
    maxRetries: number;
    maxFailedTreeRatio: number;
    brokenAfterFailures: number;
    watchIntervalMinutes: number;
    heartbeatMinutes: number;
    notifyOnFirstRun: boolean;
  };
  notify: { telegram: ChannelConfig; email: ChannelConfig };
  seats: {
    count: number;
    position: string;
    preferredRows: string;
    /** Filas de adelante que no cuentan como "lugar donde podamos ir". */
    skipFrontRows: number;
    /** Butacas de cada punta de la fila que no cuentan (los costados). */
    skipSideSeats: number;
    check: {
      /** Leer el mapa de butacas (requiere SHOWCASE_USER/SHOWCASE_PASS). */
      enabled: boolean;
      /** Tope de mapas leídos por corrida (cada uno son ~3-4 requests). */
      maxPerRun: number;
      /** Cada cuánto se vuelve a mirar una función ya chequeada. */
      refreshMinutes: number;
    };
  };
  ui: { url: string };
}

const EVENT_TYPES: EventType[] = [
  'NEW_MOVIE',
  'NEW_SHOWTIMES',
  'MONITOR_BROKEN',
  'MONITOR_RECOVERED',
];

export function validateConfig(raw: unknown): Config {
  const c = raw as Config;
  const fail = (msg: string): never => {
    throw new Error(`config.json inválido: ${msg}`);
  };
  if (!c || typeof c !== 'object') fail('no es un objeto');
  if (!Number.isInteger(c.cinema?.houseId)) fail('cinema.houseId');
  if (!Number.isInteger(c.cinema?.cinemaId)) fail('cinema.cinemaId');
  if (!c.monitor?.userAgent) fail('monitor.userAgent');
  if (!(c.monitor.watchIntervalMinutes >= 1)) fail('monitor.watchIntervalMinutes debe ser >= 1');
  if (!(c.monitor.requestDelayMs >= 100)) fail('monitor.requestDelayMs debe ser >= 100');
  for (const ch of ['telegram', 'email'] as const) {
    const cfg = c.notify?.[ch];
    if (!cfg || typeof cfg.enabled !== 'boolean') fail(`notify.${ch}.enabled`);
    for (const e of cfg.events ?? []) if (!EVENT_TYPES.includes(e)) fail(`evento desconocido ${e}`);
  }
  if (!(c.seats?.count >= 1)) fail('seats.count');
  if (!(c.seats.skipFrontRows >= 0)) fail('seats.skipFrontRows');
  if (!(c.seats.skipSideSeats >= 0)) fail('seats.skipSideSeats');
  if (typeof c.seats.check?.enabled !== 'boolean') fail('seats.check.enabled');
  if (!(c.seats.check.maxPerRun >= 0 && c.seats.check.maxPerRun <= 30))
    fail('seats.check.maxPerRun debe estar entre 0 y 30');
  if (!(c.seats.check.refreshMinutes >= 15)) fail('seats.check.refreshMinutes debe ser >= 15');
  return c;
}

export function loadConfig(path = 'config.json'): Config {
  return validateConfig(JSON.parse(readFileSync(path, 'utf8')));
}
