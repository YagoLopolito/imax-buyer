import { describe, expect, it } from 'vitest';
import { toTelegram } from '../src/notify/format.ts';
import { runCheck } from '../src/run.ts';
import {
  applySeatsToEvents,
  pickShowtimesToCheck,
  showtimeStart,
  type SeatMapFetcher,
} from '../src/seats/check.ts';
import { SeatsError } from '../src/seats/showcase.ts';
import { emptyState } from '../src/state.ts';
import type { Notifier } from '../src/notify/index.ts';
import type { State } from '../src/types.ts';
import { fakeFetch, fixture, noSleep, testConfig } from './helpers.ts';

const EMPTY_MAP = fixture('showcase-butacas-575723.html');
/** Todas las libres pasan a vendidas: llena. */
const FULL_MAP = EMPTY_MAP.replaceAll('src="img/AvSeat.jpg"', 'src="img/SoldSeat.jpg"');

const quiet = () => {};
const at = (iso: string) => () => new Date(iso);

function seatSite(
  full: Set<string> = new Set(),
  fail?: Error,
): SeatMapFetcher & { urls: string[] } {
  const urls: string[] = [];
  const f = async (url: string) => {
    urls.push(url);
    if (fail) throw fail;
    const perf = /perf=(\d+)/.exec(url)![1]!;
    return full.has(perf) ? FULL_MAP : EMPTY_MAP;
  };
  return Object.assign(f, { urls });
}

function recorder(): Notifier & { sent: string[] } {
  const sent: string[] = [];
  return { sent, telegram: async ({ html }) => void sent.push(html) };
}

async function run(
  state: State,
  o: {
    seatMap?: SeatMapFetcher;
    notifier?: Notifier;
    now?: string;
    site?: Parameters<typeof fakeFetch>[0];
    maxPerRun?: number;
  } = {},
) {
  const cfg = testConfig();
  if (o.maxPerRun !== undefined) cfg.seats.check.maxPerRun = o.maxPerRun;
  return runCheck({
    cfg,
    state,
    history: [],
    notifier: o.notifier ?? recorder(),
    now: at(o.now ?? '2026-12-01T22:00:00Z'),
    fetchDeps: { fetchImpl: fakeFetch(o.site), sleep: noSleep },
    log: quiet,
    seatMap: o.seatMap,
  });
}

/** Estado base sin la película 6291 → la siguiente corrida la trae como NEW_MOVIE. */
async function baseWithout6291() {
  return (
    await run(emptyState(), {
      site: { trees: { 6291: { id: 6291, name: 'X', days: {} } } },
      maxPerRun: 0,
      seatMap: seatSite(),
    })
  ).state;
}

describe('pickShowtimesToCheck', () => {
  it('primero las de eventos nuevos, nunca funciones pasadas, respeta el tope', async () => {
    const base = await baseWithout6291();
    const cfg = testConfig();
    const now = new Date('2026-12-01T22:05:00Z');
    const s = Object.values(base.showtimes)[0]!;
    const past = { ...s, performanceId: 1, date: '2026-12-01', time: '10:00' };
    const state: State = { ...base, showtimes: { ...base.showtimes, '1': past } };
    const ev = { id: 'e', type: 'NEW_MOVIE' as const, createdAt: '', showtimes: [past, s] };
    const keys = pickShowtimesToCheck(state, [ev], cfg, now);
    expect(keys[0]).toBe(String(s.performanceId));
    expect(keys).not.toContain('1');
    expect(keys).toHaveLength(cfg.seats.check.maxPerRun);
  });

  it('no vuelve a mirar una función chequeada hace poco', async () => {
    const base = await baseWithout6291();
    const cfg = testConfig();
    const now = new Date('2026-12-01T22:05:00Z');
    const checkedAt = now.toISOString();
    for (const s of Object.values(base.showtimes))
      s.seats = { checkedAt, occupancy: 0, full: false };
    expect(pickShowtimesToCheck(base, [], cfg, now)).toEqual([]);
    const later = new Date(now.getTime() + (cfg.seats.check.refreshMinutes + 1) * 60_000);
    expect(pickShowtimesToCheck(base, [], cfg, later).length).toBeGreaterThan(0);
  });

  it('hora de Buenos Aires', () => {
    expect(new Date(showtimeStart({ date: '2026-12-03', time: '19:40' })).toISOString()).toBe(
      '2026-12-03T22:40:00.000Z',
    );
  });
});

describe('applySeatsToEvents', () => {
  it('saca las llenas, descarta el evento si quedan todas llenas, deja las sin dato', async () => {
    const base = await baseWithout6291();
    const [a, b] = Object.values(base.showtimes);
    base.showtimes[String(a!.performanceId)]!.seats = { checkedAt: 'x', full: true, occupancy: 99 };
    const ev = (shows: (typeof a)[]) => ({
      id: 'e',
      type: 'NEW_SHOWTIMES' as const,
      createdAt: '',
      showtimes: shows.map((s) => ({ ...s!, seats: undefined })),
    });
    const [kept] = applySeatsToEvents([ev([a, b])], base);
    expect(kept!.showtimes!.map((s) => s.performanceId)).toEqual([b!.performanceId]);
    expect(kept!.hiddenFull).toBe(1);
    expect(applySeatsToEvents([ev([a])], base)).toEqual([]);
    // un error de lectura no oculta la función
    base.showtimes[String(a!.performanceId)]!.seats = { checkedAt: 'x', error: 'falló' };
    expect(applySeatsToEvents([ev([a])], base)).toHaveLength(1);
  });
});

describe('runCheck con butacas', () => {
  it('película nueva: avisa sólo las funciones con lugar e indica las llenas omitidas', async () => {
    const base = await baseWithout6291();
    type Tree = {
      days: Record<string, { formats: { performances: { performanceId: number }[] }[] }[]>;
    };
    const tree = JSON.parse(fixture('api-tree-6291-3250.json')) as Tree;
    const perfs = Object.values(tree.days)
      .flat()
      .flatMap((c) => c.formats.flatMap((f) => f.performances.map((p) => p.performanceId)));
    expect(perfs.length).toBeGreaterThan(1);
    const full = new Set([String(perfs[0])]);
    const seats = seatSite(full);
    const n = recorder();
    const out = await run(base, { seatMap: seats, notifier: n, now: '2026-12-01T22:05:00Z' });
    const ev = out.events.find((e) => e.movie?.movieId === 6291)!;
    expect(ev.showtimes!.some((s) => String(s.performanceId) === String(perfs[0]))).toBe(false);
    expect(ev.hiddenFull).toBe(1);
    expect(n.sent[0]).toMatch(/1 función llena no incluida/);
    expect(n.sent[0]).toMatch(/\(11%\)/);
    expect(out.state.showtimes[String(perfs[0])]!.seats!.full).toBe(true);
    expect(seats.urls.length).toBeLessThanOrEqual(testConfig().seats.check.maxPerRun);
  });

  it('todas llenas → no se notifica nada', async () => {
    const base = await baseWithout6291();
    const allFull: SeatMapFetcher = async () => FULL_MAP;
    const n = recorder();
    const out = await run(base, {
      seatMap: allFull,
      notifier: n,
      now: '2026-12-01T22:05:00Z',
      maxPerRun: 30,
    });
    expect(out.events.filter((e) => e.movie?.movieId === 6291)).toEqual([]);
    expect(n.sent).toEqual([]);
  });

  it('login rechazado → se notifica igual, marcado sin ver butacas, con aviso en el estado', async () => {
    const base = await baseWithout6291();
    const n = recorder();
    const out = await run(base, {
      seatMap: seatSite(new Set(), new SeatsError('Login rechazado', 'auth')),
      notifier: n,
      now: '2026-12-01T22:05:00Z',
    });
    expect(out.events.map((e) => e.type)).toEqual(['NEW_MOVIE']);
    expect(n.sent[0]).toMatch(/No pude ver las butacas/);
    expect(out.state.lastRun!.warnings.join()).toMatch(/Login rechazado/);
  });

  it('sin credenciales → aviso en el estado y notifica igual', async () => {
    const base = await baseWithout6291();
    const out = await run(base, { now: '2026-12-01T22:05:00Z' });
    expect(out.events).toHaveLength(1);
    expect(out.state.lastRun!.warnings.join()).toMatch(/SHOWCASE_USER/);
  });

  it('refresco de butacas sin cambios de cartelera → guarda el estado', async () => {
    const base = await baseWithout6291();
    const out = await run(base, {
      seatMap: seatSite(),
      now: '2026-12-01T22:05:00Z',
      site: { trees: { 6291: { id: 6291, name: 'X', days: {} } } },
    });
    expect(out.events).toEqual([]);
    expect(out.write).toBe(true);
    expect(Object.values(out.state.showtimes).filter((s) => s.seats).length).toBe(
      testConfig().seats.check.maxPerRun,
    );
  });

  it('el aviso de Telegram muestra las mejores butacas libres', async () => {
    const base = await baseWithout6291();
    const out = await run(base, { seatMap: seatSite(), now: '2026-12-01T22:05:00Z' });
    const msg = toTelegram(out.events[0]!, { seats: testConfig().seats });
    expect(msg.html).toMatch(/Libres juntas: Fila [D-M] · \d+-\d+/);
  });
});
