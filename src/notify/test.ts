import type { Config } from '../config.ts';
import type { MonitorEvent, State } from '../types.ts';
import { dispatch, type DispatchResult, type Notifier } from './index.ts';

/**
 * Arma un aviso de prueba con funciones reales del estado (si hay) para ver
 * cómo llega el mensaje. No toca el estado ni el historial.
 */
export function buildTestEvent(state: State, now = new Date()): MonitorEvent {
  const shows = Object.values(state.showtimes).sort((a, b) =>
    (a.date + a.time).localeCompare(b.date + b.time),
  );
  const first = shows[0];
  const movie = first ? state.movies[String(first.movieId)] : undefined;
  return {
    id: `TEST:${now.toISOString()}`,
    type: 'NEW_SHOWTIMES',
    createdAt: now.toISOString(),
    test: true,
    message: 'Si ves esto, los avisos funcionan. Así se va a ver un aviso real:',
    movie,
    showtimes: first ? shows.filter((s) => s.movieId === first.movieId).slice(0, 3) : undefined,
  };
}

/** Envía la prueba a cada canal habilitado, sin filtrar por tipo de evento. */
export async function sendTest(
  cfg: Config,
  state: State,
  notifier: Notifier,
  log: (msg: string) => void,
): Promise<DispatchResult> {
  const all: Config = {
    ...cfg,
    notify: {
      telegram: { ...cfg.notify.telegram, events: ['NEW_SHOWTIMES'] },
      email: { ...cfg.notify.email, events: ['NEW_SHOWTIMES'] },
    },
  };
  return dispatch(buildTestEvent(state), all, notifier, log);
}
