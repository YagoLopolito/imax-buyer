import { describe, expect, it } from 'vitest';
import { dispatch } from '../src/notify/index.ts';
import { formatDay, toEmail, toTelegramHtml, TELEGRAM_MAX } from '../src/notify/format.ts';
import { parseTree } from '../src/parser/index.ts';
import type { MonitorEvent } from '../src/types.ts';
import { fixtureJson, testConfig } from './helpers.ts';

const cfg = testConfig();
const ctx = { seats: cfg.seats };
const shows = parseTree(fixtureJson('api-tree-6323-3250.json'), { houseId: 3250, cinemaId: 18 });
const event: MonitorEvent = {
  id: 'x',
  type: 'NEW_MOVIE',
  createdAt: '2026-12-01T22:00:00Z',
  movie: {
    movieId: 6323,
    title: 'Cliff <Booth>',
    poster: 'p.jpg',
    presale: true,
    movieUrl: 'https://m',
  },
  showtimes: shows,
};

describe('formato', () => {
  it('formatDay', () => expect(formatDay('2026-12-02')).toBe('mié 02/12'));

  it('Telegram: título, días, links directos, butacas y 2x1', () => {
    const html = toTelegramHtml(event, ctx);
    expect(html).toContain('NUEVA en IMAX: Cliff &lt;Booth&gt;');
    expect(html).toContain('mié 02/12');
    expect(html).toContain('perf=574719');
    expect(html).toContain('2 butacas juntas, centro');
    expect(html).toContain('2x1');
    expect(html).toContain('venta anticipada');
  });

  it('Telegram: si es muy largo, saca los links por función', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      ...shows[0]!,
      performanceId: i,
      date: `2027-01-${String((i % 28) + 1).padStart(2, '0')}`,
    }));
    const html = toTelegramHtml({ ...event, showtimes: many }, ctx);
    expect(html.length).toBeLessThanOrEqual(TELEGRAM_MAX);
    expect(html).not.toContain('perf=');
    expect(html).toContain('https://m');
  });

  it('Mail: asunto, html y texto', () => {
    const m = toEmail(event, ctx);
    expect(m.subject).toContain('NUEVA en IMAX');
    expect(m.html).toContain('perf=574719');
    expect(m.text).toContain('2x1');
  });
});

describe('dispatch', () => {
  it('respeta enabled y filtro por tipo de evento', async () => {
    const c = testConfig();
    c.notify.telegram = { enabled: true, events: ['NEW_SHOWTIMES'] };
    c.notify.email = { enabled: false, events: ['NEW_MOVIE'] };
    let sent = 0;
    const r = await dispatch(
      event,
      c,
      { telegram: async () => void sent++, email: async () => void sent++ },
      () => {},
    );
    expect(sent).toBe(0);
    expect(r).toEqual({ channels: { telegram: 'skipped', email: 'skipped' }, delivered: true });
  });
  it('entregado si al menos un canal anduvo', async () => {
    const c = testConfig();
    c.notify.email.enabled = true;
    const r = await dispatch(
      event,
      c,
      {
        telegram: async () => {
          throw new Error('x');
        },
        email: async () => {},
      },
      () => {},
    );
    expect(r).toEqual({ channels: { telegram: 'error', email: 'ok' }, delivered: true });
  });
});

describe('aviso de prueba', () => {
  it('usa funciones reales del estado y se manda aunque el canal filtre el tipo', async () => {
    const { sendTest, buildTestEvent } = await import('../src/notify/test.ts');
    const { applySnapshot } = await import('../src/diff/index.ts');
    const { emptyState } = await import('../src/state.ts');
    const state = applySnapshot(
      emptyState(),
      {
        fetchedAt: '',
        movies: [event.movie!],
        showtimes: shows,
        warnings: [],
        requests: 0,
      },
      new Date('2026-12-01T00:00:00Z'),
    );
    const ev = buildTestEvent(state);
    expect(ev.test).toBe(true);
    expect(ev.showtimes).toHaveLength(3);
    const c = testConfig();
    c.notify.telegram.events = ['MONITOR_BROKEN'];
    const sent: string[] = [];
    const r = await sendTest(c, state, { telegram: async (h) => void sent.push(h) }, () => {});
    expect(r.channels.telegram).toBe('ok');
    expect(sent[0]).toContain('🧪 PRUEBA');
  });
});
