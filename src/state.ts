import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { MonitorEvent, State } from './types.ts';

export const STATE_PATH = 'data/state.json';
export const HISTORY_PATH = 'data/history.json';
export const MAX_NOTIFIED = 500;
export const MAX_HISTORY = 300;

export function emptyState(): State {
  return {
    version: 1,
    lastRun: null,
    lastChangeAt: null,
    monitor: { broken: false, brokenSince: null, consecutiveFailures: 0 },
    movies: {},
    showtimes: {},
    seenPerformances: {},
    notified: [],
    pending: [],
    muted: {},
    telegramOffset: 0,
  };
}

export function isFirstRun(state: State): boolean {
  return state.lastRun === null && Object.keys(state.seenPerformances).length === 0;
}

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function writeJson(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
}

export function loadState(path = STATE_PATH): State {
  const s = readJson<State>(path, emptyState());
  if (s.version !== 1) throw new Error(`Versión de estado desconocida: ${s.version}`);
  return { ...emptyState(), ...s };
}

export function saveState(state: State, path = STATE_PATH): void {
  writeJson(path, { ...state, notified: state.notified.slice(-MAX_NOTIFIED) });
}

export interface HistoryEntry extends MonitorEvent {
  channels: Record<string, 'ok' | 'error' | 'skipped'>;
}

export function loadHistory(path = HISTORY_PATH): HistoryEntry[] {
  return readJson<HistoryEntry[]>(path, []);
}

export function saveHistory(entries: HistoryEntry[], path = HISTORY_PATH): void {
  writeJson(path, entries.slice(-MAX_HISTORY));
}
