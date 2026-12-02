import { describe, expect, it } from 'vitest';
import {
  analyzeSeatMap,
  formatBest,
  parseSeatMap,
  SeatMapError,
  type ParsedRow,
} from '../src/seats/index.ts';
import { fixture } from './helpers.ts';

const AT = '2026-12-01T22:00:00.000Z';
const opts = { count: 2, skipFrontRows: 3 };

/** Mapa chico de prueba: 'o' libre, 'x' vendida, '#' bloqueada, ' ' pasillo. Fila 0 = pantalla. */
function map(...rows: string[]): ParsedRow[] {
  return rows.map((r, i) => {
    const label = 'ABCDEFGHIJKLM'[i]!;
    let n = [...r].filter((c) => c !== ' ').length;
    return {
      label,
      cells: [...r].map((c) =>
        c === ' '
          ? null
          : {
              id: `${label}-${n--}`,
              state: c === 'o' ? 'free' : c === 'x' ? ('sold' as const) : ('blocked' as const),
            },
      ),
    };
  });
}

describe('parseSeatMap (mapa real de la sala IMAX)', () => {
  const rows = parseSeatMap(fixture('showcase-butacas-575723.html'));

  it('lee las 13 filas A..M con su etiqueta', () => {
    expect(rows.map((r) => r.label).join('')).toBe('ABCDEFGHIJKLM');
    expect(rows[0]!.cells.filter(Boolean)).toHaveLength(19);
    expect(rows[12]!.cells.filter(Boolean)).toHaveLength(33);
  });

  it('cuenta estados como el sitio: 319 libres, 39 vendidas, 25 bloqueadas, 8 discapacidad', () => {
    const count = (st: string) =>
      rows.flatMap((r) => r.cells).filter((c) => c?.state === st).length;
    expect([count('free'), count('sold'), count('blocked'), count('wheelchair')]).toEqual([
      319, 39, 25, 8,
    ]);
  });

  it('la leyenda (fuera de la tabla) no cuenta como butaca', () => {
    expect(rows.flatMap((r) => r.cells).filter(Boolean)).toHaveLength(391);
  });

  it('sin tabla → SeatMapError (cambió el sitio)', () => {
    expect(() => parseSeatMap('<html><form></form></html>')).toThrow(SeatMapError);
  });
});

describe('analyzeSeatMap', () => {
  it('función real: 11% ocupada, no llena, mejores butacas fuera de A-C', () => {
    const info = analyzeSeatMap(parseSeatMap(fixture('showcase-butacas-575723.html')), opts, AT);
    expect(info).toMatchObject({
      checkedAt: AT,
      occupancy: 11,
      free: 319,
      total: 358,
      full: false,
    });
    expect(info.best).toHaveLength(2);
    expect(info.best![0]).not.toMatch(/^[ABC]-/);
  });

  it('sólo quedan libres en las primeras 3 filas → llena', () => {
    const info = analyzeSeatMap(map('oooo', 'oooo', 'oooo', 'xxxx', 'xxxx'), opts, AT);
    expect(info.full).toBe(true);
    expect(info.best).toEqual([]);
    expect(info.free).toBe(12);
  });

  it('libres atrás pero ninguna de a 2 juntas → llena', () => {
    const info = analyzeSeatMap(map('xxxx', 'xxxx', 'xxxx', 'oxox', 'xoxo'), opts, AT);
    expect(info.full).toBe(true);
  });

  it('un pasillo corta la contigüidad', () => {
    expect(analyzeSeatMap(map('xxx', 'xxx', 'xxx', 'xo ox'), opts, AT).full).toBe(true);
    expect(analyzeSeatMap(map('xxx', 'xxx', 'xxx', 'xoox'), opts, AT)).toMatchObject({
      full: false,
      best: ['D-3', 'D-2'],
    });
  });

  it('butacas bloqueadas no cuentan como libres ni en la ocupación', () => {
    const info = analyzeSeatMap(map('####', 'xxxx', 'xxxx', '##oo'), opts, AT);
    expect(info).toMatchObject({ free: 2, total: 10, occupancy: 80, full: false });
  });

  it('respeta la cantidad de butacas juntas', () => {
    const rows = map('xxx', 'xxx', 'xxx', 'ooxoo');
    expect(analyzeSeatMap(rows, opts, AT).full).toBe(false);
    expect(analyzeSeatMap(rows, { ...opts, count: 3 }, AT).full).toBe(true);
  });
});

describe('formatBest', () => {
  it('fila y rango', () => {
    expect(formatBest(['H-18', 'H-17'])).toBe('Fila H · 17-18');
    expect(formatBest(['C-4'])).toBe('Fila C · 4');
    expect(formatBest([])).toBe('');
  });
});
