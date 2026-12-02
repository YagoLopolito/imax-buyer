/**
 * Butacas.
 *
 * El mapa de la sala de todoshowcase.com sólo se ve con login (ver docs/site-notes.md),
 * así que NO se calcula ocupación ni butacas libres reales: se muestra la preferencia configurada.
 * `bestContiguousSeats` queda listo por si en el futuro aparece un mapa público.
 */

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
