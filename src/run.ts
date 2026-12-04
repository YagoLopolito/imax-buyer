import type { Config } from './config.ts';
import { applySnapshot, billboardChanged, computeEvents } from './diff/index.ts';
import { fetchSnapshot, type FetchDeps } from './monitor/api.ts';
import { isMutedEvent, processTelegramCommands } from './notify/commands.ts';
import { dispatch, type Notifier } from './notify/index.ts';
import type { TelegramInbox } from './notify/telegram.ts';
import {
  applySeatsToEvents,
  checkSeats,
  pickShowtimesToCheck,
  type SeatMapFetcher,
} from './seats/check.ts';
import { isFirstRun, type HistoryEntry } from './state.ts';
import type { MonitorEvent, State } from './types.ts';

export const MAX_PENDING = 50;

export interface RunInput {
  cfg: Config;
  state: State;
  history: HistoryEntry[];
  notifier: Notifier;
  dryRun?: boolean;
  now?: () => Date;
  fetchDeps?: FetchDeps;
  log?: (msg: string) => void;
  /** Lector del mapa de butacas (sesión de Showcase). Sin él no se miran butacas. */
  seatMap?: SeatMapFetcher;
  /** Botones / comandos del bot de Telegram (silenciar películas). Sin él no se leen. */
  inbox?: TelegramInbox;
}

export interface RunOutput {
  state: State;
  history: HistoryEntry[];
  /** Eventos de esta corrida (incluye pendientes reintentados). */
  events: MonitorEvent[];
  /** ¿Hay que escribir/commitear el estado? (cambio relevante o heartbeat). */
  write: boolean;
  ok: boolean;
}

export async function runCheck(input: RunInput): Promise<RunOutput> {
  const { cfg, notifier } = input;
  const now = input.now ?? (() => new Date());
  const log = input.log ?? console.log;
  const started = now();
  // Primero los botones/comandos de Telegram: un "no me interesa" ya aplica a esta corrida.
  // En dry-run no se leen (getUpdates los confirma y se perderían).
  const prev =
    input.inbox && !input.dryRun
      ? await processTelegramCommands(input.state, input.inbox, started, log)
      : input.state;
  const commandsChanged =
    prev.telegramOffset !== input.state.telegramOffset ||
    JSON.stringify(prev.muted) !== JSON.stringify(input.state.muted);
  let next: State;
  let newEvents: MonitorEvent[] = [];
  let ok: boolean;
  let monitorFlip = false;
  let changed = false;
  let seatsChecked = 0;

  try {
    const snap = await fetchSnapshot(cfg, { log, now, ...input.fetchDeps });
    ok = true;
    newEvents = computeEvents(prev, snap, started);
    const initial = isFirstRun(prev) && !cfg.monitor.notifyOnFirstRun;
    if (initial) {
      log(`Primera corrida: se registran ${snap.showtimes.length} funciones sin notificar.`);
      newEvents = [];
    }
    next = applySnapshot(prev, snap, started, {
      failedMovieIds: snap.failedMovieIds,
      initial,
    });
    changed = billboardChanged(prev, next);
    if (prev.monitor.broken) {
      monitorFlip = true;
      newEvents.push({
        id: `MONITOR_RECOVERED:${started.toISOString()}`,
        type: 'MONITOR_RECOVERED',
        createdAt: started.toISOString(),
        message: `Estuvo fallando desde ${prev.monitor.brokenSince ?? '?'}.`,
      });
    }
    next.monitor = { broken: false, brokenSince: null, consecutiveFailures: 0 };
    newEvents = dropMuted(newEvents, next, log);
    const seatWarnings: string[] = [];
    let seatRequests = 0;
    if (cfg.seats.check.enabled) {
      if (!input.seatMap) {
        seatWarnings.push('Butacas: faltan SHOWCASE_USER / SHOWCASE_PASS, no se miran butacas');
      } else {
        const keys = pickShowtimesToCheck(next, newEvents, cfg, started);
        const before = input.seatMap.requests?.() ?? 0;
        const res = await checkSeats(next, keys, input.seatMap, cfg, now, log);
        seatRequests = (input.seatMap.requests?.() ?? 0) - before;
        seatsChecked = res.checked;
        seatWarnings.push(...res.warnings);
      }
      newEvents = applySeatsToEvents(newEvents, next);
    }
    snap.warnings.push(...seatWarnings);
    next.lastRun = {
      at: started.toISOString(),
      ok: true,
      warnings: snap.warnings,
      durationMs: 0,
      requests: snap.requests + seatRequests,
    };
    for (const w of snap.warnings) log(`aviso: ${w}`);
  } catch (err) {
    ok = false;
    const message = (err as Error).message;
    log(`ERROR: ${message}`);
    const failures = prev.monitor.consecutiveFailures + 1;
    next = {
      ...prev,
      monitor: { ...prev.monitor, consecutiveFailures: failures },
      lastRun: {
        at: started.toISOString(),
        ok: false,
        error: message,
        warnings: [],
        durationMs: 0,
        requests: 0,
      },
    };
    if (!prev.monitor.broken && failures >= cfg.monitor.brokenAfterFailures) {
      monitorFlip = true;
      next.monitor = {
        broken: true,
        brokenSince: started.toISOString(),
        consecutiveFailures: failures,
      };
      newEvents.push({
        id: `MONITOR_BROKEN:${started.toISOString()}`,
        type: 'MONITOR_BROKEN',
        createdAt: started.toISOString(),
        message: `${failures} corridas seguidas con error. Último: ${message}`,
      });
    }
  }

  const notified = new Set(prev.notified);
  const queue = [...dropMuted(prev.pending, prev, log), ...newEvents].filter(
    (e, i, all) => !notified.has(e.id) && all.findIndex((x) => x.id === e.id) === i,
  );
  const history = [...input.history];
  next.notified = [...prev.notified];
  next.pending = [];

  if (input.dryRun) {
    for (const e of queue) log(`[dry-run] ${describe(e)}`);
    return { state: prev, history: input.history, events: queue, write: false, ok };
  }

  for (const e of queue) {
    log(`Notificando ${describe(e)}`);
    const res = await dispatch(e, cfg, notifier, log);
    if (res.delivered) {
      next.notified.push(e.id);
      history.push({ ...e, channels: res.channels });
    } else {
      next.pending.push(e);
    }
  }
  if (next.pending.length > MAX_PENDING) next.pending = next.pending.slice(-MAX_PENDING);

  const end = now();
  next.lastRun = { ...next.lastRun!, durationMs: end.getTime() - started.getTime() };
  if (changed || monitorFlip || queue.length > 0) next.lastChangeAt = started.toISOString();

  const lastWritten = prev.lastRun ? Date.parse(prev.lastRun.at) : 0;
  const heartbeatDue = started.getTime() - lastWritten >= cfg.monitor.heartbeatMinutes * 60_000;
  const pendingChanged = JSON.stringify(prev.pending) !== JSON.stringify(next.pending);
  const write =
    changed ||
    monitorFlip ||
    queue.length > 0 ||
    pendingChanged ||
    heartbeatDue ||
    seatsChecked > 0 ||
    commandsChanged;

  return { state: next, history, events: queue, write, ok };
}

/** Saca los avisos de películas silenciadas (las funciones igual quedan registradas). */
function dropMuted(events: MonitorEvent[], state: State, log: (msg: string) => void) {
  return events.filter((e) => {
    if (!isMutedEvent(e, state)) return true;
    log(`Silenciada, no se avisa: ${describe(e)}`);
    return false;
  });
}

export function describe(e: MonitorEvent): string {
  const shows = e.showtimes?.map((s) => `${s.date} ${s.time}`).join(', ');
  return `${e.type} ${e.movie?.title ?? ''}${shows ? ` [${shows}]` : ''}${e.message ? ` — ${e.message}` : ''}`;
}
