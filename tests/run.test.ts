import { describe, expect, it } from 'vitest';
import { runCheck } from '../src/run.ts';
import { emptyState } from '../src/state.ts';
import type { Notifier } from '../src/notify/index.ts';
import type { TelegramInbox, TelegramUpdate } from '../src/notify/telegram.ts';
import type { State } from '../src/types.ts';
import { fakeFetch, fixtureJson, noSleep, testConfig } from './helpers.ts';

function recorder(fail = false): Notifier & { sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    telegram: async ({ html }) => {
      if (fail) throw new Error('caído');
      sent.push(html);
    },
  };
}

const at = (iso: string) => () => new Date(iso);
const quiet = () => {};

async function run(
  state: State,
  opts: {
    site?: Parameters<typeof fakeFetch>[0];
    notifier?: Notifier;
    dryRun?: boolean;
    now?: string;
    cfg?: ReturnType<typeof testConfig>;
    inbox?: TelegramInbox;
  } = {},
) {
  return runCheck({
    cfg: opts.cfg ?? testConfig(),
    state,
    history: [],
    notifier: opts.notifier ?? recorder(),
    dryRun: opts.dryRun,
    now: at(opts.now ?? '2026-12-01T22:00:00Z'),
    fetchDeps: { fetchImpl: fakeFetch(opts.site), sleep: noSleep },
    log: quiet,
    inbox: opts.inbox,
  });
}

function fakeInbox(
  updates: TelegramUpdate[],
): TelegramInbox & { offsets: number[]; out: string[] } {
  const offsets: number[] = [];
  const out: string[] = [];
  return {
    chatId: '-100',
    offsets,
    out,
    getUpdates: async (offset) => {
      offsets.push(offset);
      return updates.filter((u) => u.update_id >= offset);
    },
    answer: async () => {},
    send: async (m) => void out.push(m.html),
  };
}

const press = (update_id: number, data: string): TelegramUpdate => ({
  update_id,
  callback_query: { id: `cb${update_id}`, data, message: { chat: { id: -100 } } },
});

describe('runCheck', () => {
  it('primera corrida: registra todo sin notificar', async () => {
    const n = recorder();
    const out = await run(emptyState(), { notifier: n });
    expect(out.ok).toBe(true);
    expect(out.events).toEqual([]);
    expect(n.sent).toEqual([]);
    expect(Object.keys(out.state.movies).sort()).toEqual(['6079', '6291', '6323', '6362', '6363']);
    expect(out.write).toBe(true);
    expect(Object.values(out.state.showtimes).every((s) => s.firstSeen === '')).toBe(true);
  });

  it('hace 1 request a /films + 1 a la home + 1 por película', async () => {
    const f = fakeFetch();
    await runCheck({
      cfg: testConfig(),
      state: emptyState(),
      history: [],
      notifier: {},
      now: at('2026-12-01T22:00:00Z'),
      fetchDeps: { fetchImpl: f, sleep: noSleep },
      log: quiet,
    });
    expect(f.calls.length).toBe(1 + 1 + 31);
  });

  it('película nueva → notifica NEW_MOVIE una sola vez', async () => {
    const base = (
      await run(emptyState(), { site: { trees: { 6291: { id: 6291, name: 'X', days: {} } } } })
    ).state;
    const n = recorder();
    const out = await run(base, { notifier: n, now: '2026-12-01T22:05:00Z' });
    expect(out.events.map((e) => e.type)).toEqual(['NEW_MOVIE']);
    expect(n.sent[0]).toMatch(/NUEVA EN IMAX[\s\S]*Los Juegos del Hambre/);
    expect(out.history).toHaveLength(1);
    const again = await run(out.state, { notifier: n, now: '2026-12-01T22:10:00Z' });
    expect(again.events).toEqual([]);
    expect(n.sent).toHaveLength(1);
  });

  it('funciones nuevas → NEW_SHOWTIMES', async () => {
    const tree = fixtureJson('api-tree-6363-3250.json');
    const reduced = { ...tree, days: {} };
    const base = (await run(emptyState(), { site: { trees: { 6363: reduced } } })).state;
    // 6363 no estaba → sería NEW_MOVIE; probamos con 6079 recortado
    const t79 = fixtureJson('api-tree-6079-3250.json');
    const firstDay = Object.keys(t79.days)[0]!;
    const base2 = (
      await run(emptyState(), {
        site: { trees: { 6079: { ...t79, days: { [firstDay]: t79.days[firstDay] } } } },
      })
    ).state;
    const out = await run(base2, { now: '2026-12-01T22:05:00Z' });
    expect(out.events.map((e) => e.type)).toEqual(['NEW_SHOWTIMES']);
    expect(out.events[0]!.movie!.movieId).toBe(6079);
    expect(base.movies['6363']).toBeUndefined();
  });

  it('dry-run: muestra eventos, no notifica ni cambia el estado', async () => {
    const base = (
      await run(emptyState(), { site: { trees: { 6291: { id: 6291, name: 'X', days: {} } } } })
    ).state;
    const n = recorder();
    const out = await run(base, { notifier: n, dryRun: true });
    expect(out.events).toHaveLength(1);
    expect(n.sent).toEqual([]);
    expect(out.write).toBe(false);
    expect(out.state).toBe(base);
  });

  it('si falla el envío, el evento queda pendiente y se reintenta', async () => {
    const base = (
      await run(emptyState(), { site: { trees: { 6291: { id: 6291, name: 'X', days: {} } } } })
    ).state;
    const out = await run(base, { notifier: recorder(true), now: '2026-12-01T22:05:00Z' });
    expect(out.state.pending).toHaveLength(1);
    expect(out.state.notified).toHaveLength(0);
    const n = recorder();
    const retry = await run(out.state, { notifier: n, now: '2026-12-01T22:10:00Z' });
    expect(n.sent).toHaveLength(1);
    expect(retry.state.pending).toHaveLength(0);
  });

  it('sin credenciales de Telegram no marca como notificado', async () => {
    const base = (
      await run(emptyState(), { site: { trees: { 6291: { id: 6291, name: 'X', days: {} } } } })
    ).state;
    const out = await run(base, { notifier: {}, now: '2026-12-01T22:05:00Z' });
    expect(out.state.pending).toHaveLength(1);
  });

  it('API caída 2 veces → MONITOR_BROKEN (una vez) y luego MONITOR_RECOVERED', async () => {
    const base = (await run(emptyState())).state;
    const n = recorder();
    const site = { fail: { 'api.voyalcine.net/films': 503 } };
    const f1 = await run(base, { site, notifier: n, now: '2026-12-01T22:05:00Z' });
    expect(f1.ok).toBe(false);
    expect(f1.events).toEqual([]);
    const f2 = await run(f1.state, { site, notifier: n, now: '2026-12-01T22:10:00Z' });
    expect(f2.events.map((e) => e.type)).toEqual(['MONITOR_BROKEN']);
    expect(f2.state.monitor.broken).toBe(true);
    const f3 = await run(f2.state, { site, notifier: n, now: '2026-12-01T22:15:00Z' });
    expect(f3.events).toEqual([]);
    const ok = await run(f3.state, { notifier: n, now: '2026-12-01T22:20:00Z' });
    expect(ok.events.map((e) => e.type)).toEqual(['MONITOR_RECOVERED']);
    expect(n.sent).toHaveLength(2);
    // las funciones previas no se perdieron durante la caída
    expect(Object.keys(ok.state.showtimes).length).toBe(Object.keys(base.showtimes).length);
  });

  it('formato de API cambiado → error de corrida (camino a MONITOR_BROKEN)', async () => {
    const out = await run(emptyState(), {
      site: { trees: { 6323: { id: 6323, name: 'X', days: [] } } },
    });
    expect(out.ok).toBe(false);
    expect(out.state.lastRun!.error).toMatch(/formato/);
  });

  it('home lista IMAX pero la API no devuelve nada → error', async () => {
    const empty = Object.fromEntries(
      [6362, 6363, 6079, 6323, 6291].map((id) => [id, { id, name: 'X', days: {} }]),
    );
    const out = await run(emptyState(), { site: { trees: empty } });
    expect(out.ok).toBe(false);
  });

  it('home caída → sólo aviso, sigue funcionando', async () => {
    const out = await run(emptyState(), { site: { fail: { 'www.todoshowcase.com': 500 } } });
    expect(out.ok).toBe(true);
    expect(out.state.lastRun!.warnings.join()).toMatch(/home/);
  });

  it('sin cambios: no escribe salvo heartbeat', async () => {
    const base = (await run(emptyState())).state;
    expect((await run(base, { now: '2026-12-01T22:05:00Z' })).write).toBe(false);
    expect((await run(base, { now: '2026-12-01T23:01:00Z' })).write).toBe(true);
  });

  it('película silenciada desde Telegram: no avisa sus funciones nuevas, pero las registra', async () => {
    const t79 = fixtureJson('api-tree-6079-3250.json');
    const firstDay = Object.keys(t79.days)[0]!;
    const base = (
      await run(emptyState(), {
        site: { trees: { 6079: { ...t79, days: { [firstDay]: t79.days[firstDay] } } } },
      })
    ).state;
    const n = recorder();
    const inbox = fakeInbox([press(10, 'mute:6079')]);
    const out = await run(base, { notifier: n, inbox, now: '2026-12-01T22:05:00Z' });
    expect(out.events).toEqual([]);
    expect(n.sent).toEqual([]);
    expect(inbox.out[0]).toMatch(/🔕 <b>Duna/);
    expect(out.state.muted['6079']!.title).toMatch(/Duna/);
    expect(out.state.telegramOffset).toBe(11);
    expect(out.write).toBe(true);
    // Las funciones quedaron vistas: al reactivar no llegan avisos viejos.
    const back = await run(out.state, {
      notifier: n,
      inbox: fakeInbox([press(11, 'unmute:6079')]),
      now: '2026-12-01T22:10:00Z',
    });
    expect(back.state.muted).toEqual({});
    expect(back.events).toEqual([]);
    expect(n.sent).toEqual([]);
  });

  it('un pendiente de una película que se silencia no se reintenta', async () => {
    const base = (
      await run(emptyState(), { site: { trees: { 6291: { id: 6291, name: 'X', days: {} } } } })
    ).state;
    const failed = await run(base, { notifier: recorder(true), now: '2026-12-01T22:05:00Z' });
    expect(failed.state.pending).toHaveLength(1);
    const n = recorder();
    const out = await run(failed.state, {
      notifier: n,
      inbox: fakeInbox([press(1, 'mute:6291')]),
      now: '2026-12-01T22:10:00Z',
    });
    expect(n.sent).toEqual([]);
    expect(out.state.pending).toEqual([]);
  });

  it('dry-run no lee Telegram (no confirma los updates)', async () => {
    const base = (await run(emptyState())).state;
    const inbox = fakeInbox([press(1, 'mute:6079')]);
    const out = await run(base, { inbox, dryRun: true });
    expect(inbox.offsets).toEqual([]);
    expect(out.state.muted).toEqual({});
  });
});
