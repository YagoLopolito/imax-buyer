import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buyLink } from '../src/buy-link.ts';

interface Row {
  name: string;
  label: string;
  kind: 'tick' | 'prom' | 'super';
  max: number;
}
type Plan =
  | { values: Record<string, number>; promos: number; general: number; generalLabel: string }
  | { error: string };

// El userscript es JS plano (se instala tal cual); se cargan sus funciones puras.
const mod: { exports: Record<string, unknown> } = { exports: {} };
new Function('module', readFileSync('web/public/imax-buyer.user.js', 'utf8'))(mod);
const { pickCodes, planPrice } = mod.exports as {
  pickCodes: (codes: unknown[], people: number, today: string) => { id: string; code: string }[];
  planPrice: (rows: Row[], people: number, codes: number) => Plan;
};

// Grilla real del paso de precio (Norcenter IMAX, 2026-12-02).
const ROWS: Row[] = [
  { name: 'jub', label: 'Jub/Men', kind: 'tick', max: 10 },
  { name: 'gen', label: 'General', kind: 'tick', max: 10 },
  { name: 'plus', label: '+Showcase 2X1 IMAX', kind: 'prom', max: 5 },
  { name: 'bonda', label: 'Cuponstar/BONDA 2X1 IMAX', kind: 'prom', max: 5 },
  { name: 'shell', label: 'Shell BOX 2X1 IMAX', kind: 'prom', max: 5 },
  { name: 'naranja', label: 'Tarjeta Naranja 2X1 IMAX', kind: 'prom', max: 5 },
  { name: 'pre', label: 'Prepago IMAX', kind: 'super', max: 10 },
];
const only = (p: Plan) => ('error' in p ? p : Object.entries(p.values).filter(([, v]) => v > 0));

describe('userscript: cantidades del paso de precio', () => {
  it('2 personas con código → 1 × 2x1 (+Showcase), nada más', () => {
    expect(only(planPrice(ROWS, 2, 1))).toEqual([['plus', 1]]);
  });
  it('3 personas con 1 código → 2x1 + 1 General', () => {
    expect(only(planPrice(ROWS, 3, 1))).toEqual([
      ['gen', 1],
      ['plus', 1],
    ]);
  });
  it('4 personas con 1 solo código → 2x1 + 2 General (faltan códigos)', () => {
    expect(only(planPrice(ROWS, 4, 1))).toEqual([
      ['gen', 2],
      ['plus', 1],
    ]);
  });
  it('sin códigos → todo General', () => {
    expect(only(planPrice(ROWS, 2, 0))).toEqual([['gen', 2]]);
  });
  it('miércoles: sin "General" usa la entrada común del día', () => {
    const wed = ROWS.map((r) => (r.name === 'gen' ? { ...r, label: 'Descuento Miércoles' } : r));
    expect(only(planPrice(wed, 3, 1))).toEqual([
      ['gen', 1],
      ['plus', 1],
    ]);
  });
  it('nunca otras promos ni prepagos; tope de 10 entradas', () => {
    const p = planPrice(ROWS, 15, 5);
    expect(only(p)).toEqual([['plus', 5]]);
  });
  it('sin entrada común y faltan códigos → error, no inventa', () => {
    const rows = ROWS.filter((r) => r.name !== 'gen' && r.name !== 'jub');
    expect(planPrice(rows, 3, 1)).toHaveProperty('error');
  });
});

describe('userscript: qué códigos usar', () => {
  const codes = [
    { id: 'a', code: 'AAA', used: true, expires: '' },
    { id: 'b', code: 'BBB', used: false, expires: '2026-11-30' }, // vencido
    { id: 'c', code: 'CCC', used: false, expires: '' },
    { id: 'd', code: 'DDD', used: false, expires: '2026-12-20' },
    { id: 'e', code: ' EEE ', used: false, expires: '2026-12-10' },
  ];
  it('sin usar, sin vencer, primero los que vencen antes, floor(N/2)', () => {
    expect(pickCodes(codes, 5, '2026-12-02').map((c) => c.code)).toEqual(['EEE', 'DDD']);
    expect(pickCodes(codes, 1, '2026-12-02')).toEqual([]);
    expect(pickCodes(codes, 10, '2026-12-02')).toHaveLength(3);
  });
});

describe('buyLink', () => {
  const url = 'https://entradas.todoshowcase.com/showcase/pelicula.aspx?filmid=1&perf=2&cinema=18';
  it('dentro de la app, relativo; desde el monitor, con la URL de la app', () => {
    expect(buyLink(url)).toBe(`#comprar=${encodeURIComponent(url)}`);
    expect(buyLink(url, 'https://imax-buyer.vercel.app')).toBe(
      `https://imax-buyer.vercel.app/#comprar=${encodeURIComponent(url)}`,
    );
  });
});
