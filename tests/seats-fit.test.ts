import { describe, expect, it } from 'vitest';
import { describeFit, fitPeople, fitShowtime } from '../src/seats/fit.ts';
import { analyzeSeatMap, parseSeatMap, type ParsedRow } from '../src/seats/index.ts';
import type { SeatRun } from '../src/types.ts';
import { fixture } from './helpers.ts';

const AT = '2026-12-01T22:00:00.000Z';
const run = (row: string, len: number, score: number): SeatRun => [row, len, 1, score];

describe('fitPeople', () => {
  const runs = [run('H', 3, 0.1), run('J', 2, 0.2), run('K', 2, 0.3), run('L', 6, 0.9)];

  it('juntos: el mejor bloque donde entran todos', () => {
    expect(fitPeople(runs, 2)).toMatchObject({ kind: 'together', group: { row: 'H' } });
    expect(fitPeople(runs, 5)).toMatchObject({ kind: 'together', group: { row: 'L', len: 6 } });
  });

  it('separados: grupos de al menos 2, sin dejar a nadie solo', () => {
    const fit = fitPeople([run('H', 3, 0.1), run('J', 2, 0.2), run('K', 2, 0.3)], 7);
    expect(fit).toEqual({
      kind: 'split',
      groups: [
        { row: 'H', take: 3, len: 3, first: 1, last: 3 },
        { row: 'J', take: 2, len: 2, first: 1, last: 2 },
        { row: 'K', take: 2, len: 2, first: 1, last: 2 },
      ],
    });
  });

  it('separados: ajusta para que no quede 1 suelto (5 = 3 + 2 en vez de 4 + 1)', () => {
    const fit = fitPeople([run('H', 4, 0.1), run('J', 3, 0.2)], 5);
    expect(fit.kind).toBe('split');
    if (fit.kind === 'split') expect(fit.groups.map((g) => g.take)).toEqual([3, 2]);
  });

  it('butacas sueltas no sirven para separados', () => {
    expect(fitPeople([run('H', 1, 0.1), run('J', 1, 0.2)], 2)).toEqual({ kind: 'none' });
    expect(fitPeople([run('H', 2, 0.1), run('J', 2, 0.2)], 3)).toEqual({ kind: 'none' });
  });

  it('1 persona: cualquier libre', () => {
    expect(fitPeople([run('H', 1, 0.1)], 1).kind).toBe('together');
    expect(fitPeople([], 1).kind).toBe('none');
  });

  it('sin dato → unknown', () => {
    expect(fitPeople(undefined, 2).kind).toBe('unknown');
    expect(fitShowtime(undefined, 2).kind).toBe('unknown');
    expect(fitShowtime({ checkedAt: AT, error: 'x' }, 2).kind).toBe('unknown');
  });

  it('texto', () => {
    expect(describeFit(fitPeople(runs, 2))).toBe('Fila H (3 libres juntas)');
    expect(describeFit(fitPeople([run('H', 2, 0.1), run('J', 2, 0.2)], 4))).toBe(
      '2 en fila H + 2 en fila J',
    );
  });
});

/** Mapa chico: 'o' libre, 'x' vendida, '#' bloqueada, ' ' pasillo. Fila 0 = pantalla. */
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

describe('filas que no cuentan (A–E)', () => {
  const opts = { count: 2, skipFrontRows: 5 };

  it('libres sólo en D y E (como la captura) → llena, y no hay lugar para nadie', () => {
    const rows = map('####', 'oooo', 'oooo', 'oo xx oo', 'oo xx oo', 'oxox', 'xoxo', 'xxxx');
    const info = analyzeSeatMap(rows, opts, AT);
    expect(info.full).toBe(true);
    expect(info.fromRow).toBe('F');
    expect(info.runs!.every((r) => r[0] >= 'F')).toBe(true);
    expect(fitShowtime(info, 2).kind).toBe('none');
    expect(fitShowtime(info, 1).kind).toBe('together');
  });

  it('Duna 3, mar 15/12 16:10: sólo quedan adelante y en las puntas → llena (ignora los costados)', () => {
    const rows = map(
      '## ############### ##',
      'ooo ooooooooooooooo oooo',
      'oooo ooooooooooooooo oooo',
      'oooooo oxxxxxxxxxxxxxo oooooo',
      'ooxxxxx xxxxxxxxxxxxxxx xxxxooo',
      'ooxxxxxx xxxxxxxxxxxxxxx xxxxxxxx',
      'xxxxxxxxx xxxxxxxxxxxxxxx xxxxxxxxx',
      'xxxxxxxxxx xxxxxxxxxxxxxxx xxxxxxxxxx',
      'oxxxxxxxxx xxxxxxxxxxxxxxx xxxxxxxxxo',
      'oxxxxxxxxx xxxxxxxxxxxxxxx xxxxxxxxxx',
      'oxxxxxxxxx xxxxxxxxxxxxxxx xxxxxxxxxoo',
      '##x####x xxxxxxxxxxxxxxx ##x##x#',
      'oxxxxxxxxxxx xxxxxxxxxxxx xxxxxxxx',
    );
    const sinCostados = analyzeSeatMap(rows, { ...opts, skipSideSeats: 3 }, AT);
    expect(sinCostados.full).toBe(true);
    expect(fitShowtime(sinCostados, 2).kind).toBe('none');
    // Sin la regla de los costados, el par de la punta de la F y el de la K "entraban".
    expect(analyzeSeatMap(rows, opts, AT).full).toBe(false);
  });

  it('los costados no cortan un bloque del medio de la fila', () => {
    const rows = map('####', 'oooo', 'oooo', 'oooo', 'oooo', 'xxxooooxxx');
    const info = analyzeSeatMap(rows, { ...opts, skipSideSeats: 3 }, AT);
    expect(info.full).toBe(false);
    expect(fitShowtime(info, 4).kind).toBe('together');
  });

  it('mapa real: 4 personas entran juntas desde la fila F', () => {
    const info = analyzeSeatMap(parseSeatMap(fixture('showcase-butacas-575723.html')), opts, AT);
    expect(info.full).toBe(false);
    expect(info.runs!.length).toBeGreaterThan(0);
    expect(info.runs!.every((r) => !'ABCDE'.includes(r[0]))).toBe(true);
    const fit = fitShowtime(info, 4);
    expect(fit.kind).toBe('together');
  });

  it('los bloques vienen ordenados, mejores primero', () => {
    const info = analyzeSeatMap(parseSeatMap(fixture('showcase-butacas-575723.html')), opts, AT);
    const scores = info.runs!.map((r) => r[3]);
    expect(scores).toEqual([...scores].sort((a, b) => a - b));
  });
});
