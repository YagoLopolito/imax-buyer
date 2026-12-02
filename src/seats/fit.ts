/**
 * ¿Entran N personas en una función? Sin dependencias (lo usa también la UI).
 *
 * - together: hay N libres contiguas en una fila que cuenta.
 * - split: no hay N juntas, pero sí en grupos de al menos 2 (nadie queda solo), en filas que cuentan.
 * - none: no entran.
 * Con 1 persona, cualquier libre en una fila que cuenta es "together".
 */
import type { SeatInfo, SeatRun } from '../types.ts';

export interface FitGroup {
  row: string;
  /** Cuántos se sientan en este bloque. */
  take: number;
  /** Libres contiguas en ese bloque. */
  len: number;
  first: number;
  last: number;
}

export type Fit =
  | { kind: 'together'; group: FitGroup }
  | { kind: 'split'; groups: FitGroup[] }
  | { kind: 'none' }
  | { kind: 'unknown' };

const runLen = (r: SeatRun) => Math.abs(r[1] - r[2]) + 1;
const group = (r: SeatRun, take: number): FitGroup => ({
  row: r[0],
  take,
  len: runLen(r),
  first: Math.min(r[1], r[2]),
  last: Math.max(r[1], r[2]),
});

/** `runs` vienen ordenados de mejor a peor ubicación. */
export function fitPeople(runs: SeatRun[] | undefined, n: number): Fit {
  if (!runs) return { kind: 'unknown' };
  if (n < 1) return { kind: 'none' };
  const whole = runs.find((r) => runLen(r) >= n);
  if (whole) return { kind: 'together', group: group(whole, n) };
  if (n < 2) return { kind: 'none' };

  // Grupos de >= 2, de las mejores ubicaciones a las peores, sin dejar a uno solo.
  const groups: FitGroup[] = [];
  let left = n;
  for (const r of runs) {
    if (left === 0) break;
    const len = runLen(r);
    if (len < 2) continue;
    let take = Math.min(len, left);
    if (left - take === 1) take -= 1; // que no quede 1 suelto para el próximo bloque
    if (take < 2) continue;
    groups.push(group(r, take));
    left -= take;
  }
  return left === 0 ? { kind: 'split', groups } : { kind: 'none' };
}

/** Lo mismo a partir del dato de butacas de una función (sin dato o con error → unknown). */
export function fitShowtime(seats: SeatInfo | undefined, n: number): Fit {
  if (!seats || (seats.error && !seats.runs)) return { kind: 'unknown' };
  return fitPeople(seats.runs, n);
}

/** "Fila H (8 libres)" / "H ×2 + J ×2". */
export function describeFit(fit: Fit): string {
  switch (fit.kind) {
    case 'together':
      return `Fila ${fit.group.row} (${fit.group.len} libres juntas)`;
    case 'split':
      return fit.groups.map((g) => `${g.take} en fila ${g.row}`).join(' + ');
    case 'none':
      return 'No entran';
    case 'unknown':
      return 'Sin ver butacas';
  }
}
