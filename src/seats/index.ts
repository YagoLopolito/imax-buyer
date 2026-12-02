/**
 * Butacas.
 *
 * El mapa de la sala sólo se ve con login: lo baja `ShowcaseSession` (./showcase.ts) y acá se
 * interpreta (`parseSeatMap`) y se resume (`analyzeSeatMap`): ocupación, mejores butacas y si
 * la función está "llena" para nosotros.
 */
import * as cheerio from 'cheerio';
import type { SeatInfo, SeatRun } from '../types.ts';
import { SEAT_MAP_SELECTOR } from './showcase.ts';

export interface SeatPreference {
  count: number;
  position: string;
  preferredRows: string;
}

export function seatSuggestion(pref: SeatPreference): string {
  const n = pref.count === 1 ? '1 butaca' : `${pref.count} butacas juntas`;
  return `${n}, ${pref.position} · filas ${pref.preferredRows}`;
}

/** Mapa genérico: filas de arriba (pantalla) hacia atrás; true = libre, null = pasillo/no existe. */
export type SeatMap = (boolean | null)[][];

export interface SeatPick {
  row: number;
  seats: number[];
  score: number;
}

/** Porcentaje ocupado (0-100) sobre butacas existentes. */
export function occupancy(map: SeatMap): number {
  let total = 0;
  let taken = 0;
  for (const row of map)
    for (const s of row) {
      if (s === null) continue;
      total++;
      if (!s) taken++;
    }
  return total === 0 ? 0 : Math.round((taken / total) * 100);
}

/**
 * Mejores `count` butacas libres contiguas, por cercanía al "punto ideal"
 * (centro horizontal, a `idealRowRatio` de profundidad). Menor score = mejor.
 */
export function bestContiguousSeats(
  map: SeatMap,
  count: number,
  idealRowRatio = 0.6,
  limit = 3,
): SeatPick[] {
  const picks: SeatPick[] = [];
  const idealRow = (map.length - 1) * idealRowRatio;
  map.forEach((row, r) => {
    const center = (row.length - 1) / 2;
    for (let c = 0; c + count <= row.length; c++) {
      const block = row.slice(c, c + count);
      if (!block.every((s) => s === true)) continue;
      const mid = c + (count - 1) / 2;
      const dx = Math.abs(mid - center) / Math.max(1, row.length / 2);
      const dy = Math.abs(r - idealRow) / Math.max(1, map.length / 2);
      picks.push({
        row: r,
        seats: Array.from({ length: count }, (_, i) => c + i),
        score: dx + dy * 1.2,
      });
    }
  });
  return picks.sort((a, b) => a.score - b.score).slice(0, limit);
}

export type SeatState = 'free' | 'sold' | 'blocked' | 'wheelchair' | 'selected';

export interface ParsedSeat {
  /** Ej. "H-18" (fila-número, como lo muestra el sitio). */
  id: string;
  state: SeatState;
}

export interface ParsedRow {
  label: string;
  /** null = pasillo / no hay butaca en esa columna. */
  cells: (ParsedSeat | null)[];
}

export class SeatMapError extends Error {}

const STATE_BY_IMAGE: [RegExp, SeatState][] = [
  [/NotAvSeat/i, 'blocked'],
  [/SoldSeat/i, 'sold'],
  [/HandSeat/i, 'wheelchair'],
  [/SelSeat/i, 'selected'],
  [/AvSeat/i, 'free'],
];

/** Lee la tabla `#ctl00_Contenido_tblMap` de butacas.aspx. Filas sin butacas se descartan. */
export function parseSeatMap(html: string): ParsedRow[] {
  const $ = cheerio.load(html);
  const table = $(SEAT_MAP_SELECTOR);
  if (!table.length) throw new SeatMapError('No está la tabla del mapa de butacas');
  const rows: ParsedRow[] = [];
  table.find('tr').each((_, tr) => {
    let label = '';
    const cells = $(tr)
      .find('td')
      .map((__, td) => {
        const input = $(td).find('input[type=image]').first();
        if (!input.length) return [null];
        const id = (input.attr('title') ?? '').trim();
        const src = input.attr('src') ?? '';
        let state = STATE_BY_IMAGE.find(([re]) => re.test(src))?.[1] ?? 'blocked';
        // Una butaca "libre" deshabilitada no se puede elegir: no cuenta como libre.
        if (state === 'free' && input.attr('disabled') !== undefined) state = 'blocked';
        label ||= id.split('-')[0] ?? '';
        return [{ id, state }];
      })
      .get() as (ParsedSeat | null)[];
    if (cells.some(Boolean)) rows.push({ label, cells });
  });
  if (rows.length === 0) throw new SeatMapError('El mapa de butacas no tiene butacas');
  return rows;
}

export interface AnalyzeOptions {
  /** Butacas juntas que necesitamos. */
  count: number;
  /** Filas de adelante (desde la pantalla) que no sirven. */
  skipFrontRows: number;
  /** Butacas de cada punta de la fila que no sirven (las de los costados). */
  skipSideSeats?: number;
}

/**
 * Resume el mapa:
 * - occupancy: vendidas / (vendidas + libres), en %. Bloqueadas y discapacidad no cuentan.
 * - full: no hay `count` libres juntas fuera de las primeras `skipFrontRows` filas y de las
 *   `skipSideSeats` butacas de cada punta de la fila.
 * - best: las mejores libres juntas (centro, entre la mitad y 2/3 de la sala), fuera de esas filas.
 */
export function analyzeSeatMap(
  rows: ParsedRow[],
  opts: AnalyzeOptions,
  checkedAt: string,
): SeatInfo {
  let free = 0;
  let sold = 0;
  for (const r of rows)
    for (const c of r.cells) {
      if (c?.state === 'free') free++;
      else if (c?.state === 'sold' || c?.state === 'selected') sold++;
    }
  const side = opts.skipSideSeats ?? 0;
  const usable: SeatMap = rows.map((r, i) => {
    const seats = r.cells.filter(Boolean).length;
    let k = -1; // posición de la butaca dentro de la fila (sin pasillos)
    return r.cells.map((c) => {
      if (c === null) return null;
      k++;
      const onSide = k < side || k >= seats - side;
      return i >= opts.skipFrontRows && !onSide && c.state === 'free';
    });
  });
  const [pick] = bestContiguousSeats(usable, opts.count, 0.6, 1);
  const best = pick ? pick.seats.map((col) => rows[pick.row]!.cells[col]!.id) : [];
  const total = free + sold;
  return {
    checkedAt,
    occupancy: total === 0 ? 100 : Math.round((sold / total) * 100),
    free,
    total,
    full: !pick,
    best,
    fromRow: rows[opts.skipFrontRows]?.label ?? '',
    runs: freeRuns(rows, usable),
  };
}

/** Máximo de bloques guardados por función (los mejores). */
export const MAX_RUNS = 40;

/** Bloques de libres contiguas (en filas que cuentan), ordenados por cercanía al centro ideal. */
function freeRuns(rows: ParsedRow[], usable: SeatMap, idealRowRatio = 0.6): SeatRun[] {
  const runs: SeatRun[] = [];
  const idealRow = (usable.length - 1) * idealRowRatio;
  usable.forEach((row, r) => {
    const center = (row.length - 1) / 2;
    let start = -1;
    for (let c = 0; c <= row.length; c++) {
      if (c < row.length && row[c] === true) {
        if (start < 0) start = c;
        continue;
      }
      if (start < 0) continue;
      const end = c - 1;
      const num = (col: number) => Number(rows[r]!.cells[col]!.id.split('-')[1]);
      const mid = (start + end) / 2;
      const dx = Math.abs(mid - center) / Math.max(1, row.length / 2);
      const dy = Math.abs(r - idealRow) / Math.max(1, usable.length / 2);
      runs.push([rows[r]!.label, num(start), num(end), Math.round((dx + dy * 1.2) * 100) / 100]);
      start = -1;
    }
  });
  return runs.sort((a, b) => a[3] - b[3]).slice(0, MAX_RUNS);
}

/** "Fila H · 17-18" a partir de ["H-18", "H-17"]. */
export function formatBest(best: string[] | undefined): string {
  if (!best?.length) return '';
  const row = best[0]!.split('-')[0];
  const nums = best.map((b) => Number(b.split('-')[1])).sort((a, b) => a - b);
  return `Fila ${row} · ${nums.length > 1 ? `${nums[0]}-${nums[nums.length - 1]}` : nums[0]}`;
}
