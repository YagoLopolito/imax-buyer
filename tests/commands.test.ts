import { describe, expect, it } from 'vitest';
import { handleUpdates, isMutedEvent, processTelegramCommands } from '../src/notify/commands.ts';
import type { TelegramUpdate } from '../src/notify/telegram.ts';
import { emptyState } from '../src/state.ts';
import type { State, StoredMovie } from '../src/types.ts';

const now = new Date('2026-12-04T12:00:00Z');
const movie = (movieId: number, title: string): StoredMovie => ({
  movieId,
  title,
  poster: '',
  presale: false,
  movieUrl: '',
  firstSeen: '',
  lastSeen: '',
});
const state = (over: Partial<State> = {}): State => ({
  ...emptyState(),
  movies: { '1': movie(1, 'Duna'), '2': movie(2, 'Avatar <3>') },
  ...over,
});
const press = (update_id: number, data: string, chat = -100): TelegramUpdate => ({
  update_id,
  callback_query: {
    id: `cb${update_id}`,
    data,
    from: { first_name: 'Yago' },
    message: { chat: { id: chat } },
  },
});
const text = (update_id: number, t: string, chat = -100): TelegramUpdate => ({
  update_id,
  message: { chat: { id: chat }, text: t },
});

describe('handleUpdates', () => {
  it('botón "no me interesa" silencia y ofrece deshacer', () => {
    const r = handleUpdates([press(5, 'mute:2')], state(), '-100', now);
    expect(r.muted).toEqual({ '2': { title: 'Avatar <3>', at: now.toISOString() } });
    expect(r.offset).toBe(6);
    expect(r.answers).toEqual([{ id: 'cb5', text: '🔕 Silenciada: Avatar <3>' }]);
    expect(r.replies[0]!.html).toBe(
      '🔕 <b>Avatar &lt;3&gt;</b>: no aviso más funciones nuevas (Yago).',
    );
    expect(r.replies[0]!.buttons).toEqual([[{ text: '↩️ Deshacer', callback_data: 'unmute:2' }]]);
  });

  it('apretar dos veces no duplica el mensaje', () => {
    const r = handleUpdates([press(1, 'mute:1'), press(2, 'mute:1')], state(), '-100', now);
    expect(r.replies).toHaveLength(1);
    expect(r.answers).toHaveLength(2);
  });

  it('reactivar', () => {
    const s = state({ muted: { '1': { title: 'Duna', at: '' } } });
    const r = handleUpdates([press(1, 'unmute:1')], s, '-100', now);
    expect(r.muted).toEqual({});
    expect(r.replies[0]!.html).toMatch(/🔔 <b>Duna<\/b>: vuelvo a avisar/);
  });

  it('ignora otros chats pero avanza el offset', () => {
    const r = handleUpdates(
      [press(7, 'mute:1', 999), text(8, '/silenciar', 999)],
      state(),
      '-100',
      now,
    );
    expect(r.muted).toEqual({});
    expect(r.replies).toEqual([]);
    expect(r.answers).toEqual([]);
    expect(r.offset).toBe(9);
  });

  it('/silenciar lista la cartelera no silenciada con botones', () => {
    const s = state({ muted: { '1': { title: 'Duna', at: '' } } });
    const r = handleUpdates([text(1, '/silenciar@ImaxBot')], s, '-100', now);
    expect(r.replies[0]!.buttons).toEqual([[{ text: '🔕 Avatar <3>', callback_data: 'mute:2' }]]);
  });

  it('/silenciadas lista las silenciadas (también si ya no están en cartelera)', () => {
    const s = state({ muted: { '9': { title: 'Vieja', at: '' }, '1': { title: 'Duna', at: '' } } });
    const r = handleUpdates([text(1, '/silenciadas')], s, '-100', now);
    expect(r.replies[0]!.buttons).toEqual([
      [{ text: '🔔 Duna', callback_data: 'unmute:1' }],
      [{ text: '🔔 Vieja', callback_data: 'unmute:9' }],
    ]);
    const none = handleUpdates([text(1, '/silenciadas')], state(), '-100', now);
    expect(none.replies[0]!.html).toMatch(/No hay películas silenciadas/);
  });

  it('mensajes comunes se ignoran', () => {
    const r = handleUpdates([text(1, 'hola'), text(2, 'che /silenciar')], state(), '-100', now);
    expect(r.replies).toEqual([]);
    expect(r.offset).toBe(3);
  });
});

describe('isMutedEvent', () => {
  const s = { muted: { '1': { title: 'Duna', at: '' } } };
  const ev = (type: 'NEW_MOVIE' | 'MONITOR_BROKEN', movieId?: number) => ({
    id: 'x',
    type,
    createdAt: '',
    movie: movieId ? { ...movie(movieId, 'x') } : undefined,
  });
  it('sólo avisos de películas silenciadas', () => {
    expect(isMutedEvent(ev('NEW_MOVIE', 1), s)).toBe(true);
    expect(isMutedEvent(ev('NEW_MOVIE', 2), s)).toBe(false);
    expect(isMutedEvent(ev('MONITOR_BROKEN'), s)).toBe(false);
  });
});

describe('processTelegramCommands', () => {
  it('si Telegram falla, deja el estado como estaba', async () => {
    const s = state();
    const out = await processTelegramCommands(
      s,
      {
        chatId: '-100',
        getUpdates: async () => {
          throw new Error('409');
        },
        answer: async () => {},
        send: async () => {},
      },
      now,
      () => {},
    );
    expect(out).toBe(s);
  });

  it('un error al responder no corta: igual guarda el silenciado', async () => {
    const out = await processTelegramCommands(
      state(),
      {
        chatId: '-100',
        getUpdates: async () => [press(3, 'mute:1')],
        answer: async () => {
          throw new Error('query is too old');
        },
        send: async () => {
          throw new Error('caído');
        },
      },
      now,
      () => {},
    );
    expect(out.muted['1']!.title).toBe('Duna');
    expect(out.telegramOffset).toBe(4);
  });
});
