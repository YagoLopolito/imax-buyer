import { describe, expect, it } from 'vitest';
import { dispatch } from '../src/notify/index.ts';
import {
  formatDay,
  MAX_TIME_BUTTONS,
  TELEGRAM_CAPTION_MAX,
  toEmail,
  toTelegram,
} from '../src/notify/format.ts';
import { sendTelegram } from '../src/notify/telegram.ts';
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

  it('Telegram: póster, título, días, butacas, 2x1 y botones de compra', () => {
    const m = toTelegram(event, { ...ctx, uiUrl: 'https://app' });
    expect(m.photo).toBe('p.jpg');
    expect(m.html).toContain('NUEVA EN IMAX');
    expect(m.html).toContain('Cliff &lt;Booth&gt;');
    expect(m.html).toContain('Mié 02/12');
    expect(m.html).toContain('16:30 · 19:30 · 22:35');
    expect(m.html).toContain('venta anticipada');
    expect(m.html).toContain('2 butacas juntas, centro');
    expect(m.html).toContain('2x1');
    const flat = m.buttons.flat();
    expect(flat).toHaveLength(MAX_TIME_BUTTONS + 3);
    expect(m.buttons[0]).toHaveLength(3);
    // Los horarios pasan por la app (#comprar=) para que el userscript cargue entradas y 2x1.
    expect(flat[1]).toEqual({
      text: 'Mié 02 · 16:30',
      url: `https://app/#comprar=${encodeURIComponent(shows[1]!.url)}`,
    });
    expect(flat.at(-3)).toEqual({ text: '🎬 Ver en Showcase', url: 'https://m' });
    expect(flat.at(-2)).toEqual({ text: '📱 Abrir la app', url: 'https://app' });
    // Última fila: silenciar la película desde Telegram.
    expect(m.buttons.at(-1)).toEqual([
      { text: '🔕 No me interesa (no avisar más)', callback_data: `mute:${event.movie!.movieId}` },
    ]);
  });

  it('Telegram: si no entra en el caption, resume los días que sobran', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      ...shows[0]!,
      performanceId: i,
      date: `2027-${String(Math.floor(i / 28) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
    }));
    const m = toTelegram({ ...event, showtimes: many }, ctx);
    expect(m.html.replace(/<[^>]+>/g, '').length).toBeLessThanOrEqual(TELEGRAM_CAPTION_MAX);
    expect(m.html).toMatch(/…y \d+ días más/);
    expect(m.html).toContain('2x1');
  });

  it('Telegram: monitor caído va como texto sin foto', () => {
    const m = toTelegram(
      { id: 'b', type: 'MONITOR_BROKEN', createdAt: '', message: 'HTTP 503' },
      ctx,
    );
    expect(m.photo).toBeUndefined();
    expect(m.html).toContain('fallando');
    expect(m.html).toContain('HTTP 503');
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
    const r = await sendTest(c, state, { telegram: async (m) => void sent.push(m.html) }, () => {});
    expect(r.channels.telegram).toBe('ok');
    expect(sent[0]).toContain('🧪 <b>PRUEBA</b>');
  });
});

describe('sendTelegram', () => {
  const env = { token: 'T', chatId: '-100' };
  const msg = { html: '<b>x</b>', photo: 'p.jpg', buttons: [[{ text: 'a', url: 'https://a' }]] };
  const fake = (statuses: number[]) => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const f = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response('{}', { status: statuses[calls.length - 1] ?? 200 });
    }) as unknown as typeof fetch;
    return { f, calls };
  };

  it('manda foto con caption y botones', async () => {
    const { f, calls } = fake([200]);
    await sendTelegram(msg, env, f);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toMatch(/sendPhoto$/);
    expect(calls[0]!.body).toMatchObject({
      chat_id: '-100',
      photo: 'p.jpg',
      caption: '<b>x</b>',
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: msg.buttons },
    });
  });

  it('si la foto falla, manda texto con los mismos botones', async () => {
    const { f, calls } = fake([400, 200]);
    await sendTelegram(msg, env, f);
    expect(calls.map((c) => c.url.split('/').at(-1))).toEqual(['sendPhoto', 'sendMessage']);
    expect(calls[1]!.body).toMatchObject({
      text: '<b>x</b>',
      reply_markup: { inline_keyboard: msg.buttons },
    });
  });

  it('el error no incluye el token', async () => {
    const { f } = fake([400, 401]);
    await expect(sendTelegram(msg, env, f)).rejects.toThrow(/401/);
    await expect(sendTelegram(msg, env, fake([400, 401]).f)).rejects.not.toThrow(/botT/);
  });
});
