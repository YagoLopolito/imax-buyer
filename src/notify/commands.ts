import type { MonitorEvent, State } from '../types.ts';
import { muteData, unmuteData, type TelegramButton, type TelegramMessage } from './format.ts';
import type { TelegramInbox, TelegramUpdate } from './telegram.ts';

/**
 * Silenciar películas desde Telegram.
 *
 * - Botón "🔕 No me interesa" en cada aviso de funciones (callback `mute:<movieId>`).
 * - /silenciar → cartelera actual con un botón por película para silenciarla.
 * - /silenciadas → películas silenciadas con botón "🔔" para volver a avisar (`unmute:<movieId>`).
 *
 * No hay webhook (el monitor corre en Actions): los botones y comandos se leen con getUpdates
 * al principio de cada corrida, así que la respuesta tarda hasta un intervalo (~5 min).
 * Sólo se aceptan updates del chat configurado (TELEGRAM_CHAT_ID).
 */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export interface CommandResult {
  muted: State['muted'];
  offset: number;
  /** Respuestas a los botones (cartelito), por callback id. */
  answers: { id: string; text: string }[];
  /** Mensajes a mandar al chat. */
  replies: TelegramMessage[];
}

const isMovieEvent = (e: MonitorEvent) => e.type === 'NEW_MOVIE' || e.type === 'NEW_SHOWTIMES';

/** ¿El evento es de una película silenciada? */
export function isMutedEvent(e: MonitorEvent, state: Pick<State, 'muted'>): boolean {
  return isMovieEvent(e) && !!e.movie && String(e.movie.movieId) in state.muted;
}

function titleOf(state: State, muted: State['muted'], id: string): string {
  return state.movies[id]?.title ?? muted[id]?.title ?? `película ${id}`;
}

/** "/silenciar@MiBot algo" → "silenciar". */
function command(text: string | undefined): string | null {
  const m = /^\/([a-záéíóúñ_]+)(?:@\w+)?(?:\s|$)/i.exec(text?.trim() ?? '');
  return m ? m[1]!.toLowerCase() : null;
}

function rows(buttons: TelegramButton[]): TelegramButton[][] {
  return buttons.map((b) => [b]);
}

function listMuted(state: State, muted: State['muted']): TelegramMessage {
  const ids = Object.keys(muted).sort((a, b) =>
    titleOf(state, muted, a).localeCompare(titleOf(state, muted, b)),
  );
  if (!ids.length)
    return {
      html: '🔔 No hay películas silenciadas: aviso funciones nuevas de todas.',
      buttons: [],
    };
  return {
    html: [
      '🔕 <b>Películas silenciadas</b>',
      'No aviso sus funciones nuevas. Tocá una para volver a avisar:',
    ].join('\n'),
    buttons: rows(
      ids.map((id) => ({
        text: `🔔 ${titleOf(state, muted, id)}`,
        callback_data: unmuteData(Number(id)),
      })),
    ),
  };
}

function listToMute(state: State, muted: State['muted']): TelegramMessage {
  const movies = Object.values(state.movies)
    .filter((m) => !(String(m.movieId) in muted))
    .sort((a, b) => a.title.localeCompare(b.title));
  if (!movies.length)
    return {
      html: 'No hay películas en la cartelera IMAX para silenciar. /silenciadas muestra las silenciadas.',
      buttons: [],
    };
  return {
    html: [
      '🔕 <b>¿Qué película no te interesa?</b>',
      'Tocá una y dejo de avisar sus funciones nuevas. /silenciadas para deshacer.',
    ].join('\n'),
    buttons: rows(
      movies.map((m) => ({ text: `🔕 ${m.title}`, callback_data: muteData(m.movieId) })),
    ),
  };
}

const HELP = [
  '🤖 <b>Comandos</b>',
  '/silenciar — elegir una película para no recibir más avisos',
  '/silenciadas — ver las silenciadas y volver a activarlas',
  '',
  'También podés tocar <b>🔕 No me interesa</b> en cualquier aviso.',
  '<i>Respondo en la próxima vuelta del monitor (hasta ~5 min).</i>',
].join('\n');

/** Procesa los updates de Telegram (puro: no hace I/O). */
export function handleUpdates(
  updates: TelegramUpdate[],
  state: State,
  chatId: string,
  now: Date,
): CommandResult {
  const muted = { ...state.muted };
  let offset = state.telegramOffset;
  const answers: CommandResult['answers'] = [];
  const replies: TelegramMessage[] = [];

  for (const u of [...updates].sort((a, b) => a.update_id - b.update_id)) {
    offset = Math.max(offset, u.update_id + 1);
    const cb = u.callback_query;
    if (cb) {
      if (String(cb.message?.chat.id) !== chatId) continue;
      const m = /^(mute|unmute):(\d+)$/.exec(cb.data ?? '');
      if (!m) {
        answers.push({ id: cb.id, text: 'Botón desconocido' });
        continue;
      }
      const id = m[2]!;
      const title = titleOf(state, muted, id);
      const who = cb.from?.first_name ? ` (${esc(cb.from.first_name)})` : '';
      if (m[1] === 'mute') {
        if (!(id in muted)) {
          muted[id] = { title, at: now.toISOString() };
          replies.push({
            html: `🔕 <b>${esc(title)}</b>: no aviso más funciones nuevas${who}.`,
            buttons: [[{ text: '↩️ Deshacer', callback_data: unmuteData(Number(id)) }]],
          });
        }
        answers.push({ id: cb.id, text: `🔕 Silenciada: ${title}` });
      } else {
        if (id in muted) {
          delete muted[id];
          replies.push({
            html: `🔔 <b>${esc(title)}</b>: vuelvo a avisar funciones nuevas${who}.`,
            buttons: [[{ text: '🔕 Silenciar de nuevo', callback_data: muteData(Number(id)) }]],
          });
        }
        answers.push({ id: cb.id, text: `🔔 Reactivada: ${title}` });
      }
      continue;
    }
    const msg = u.message;
    if (!msg || String(msg.chat.id) !== chatId) continue;
    switch (command(msg.text)) {
      case 'silenciar':
      case 'mute':
        replies.push(listToMute(state, muted));
        break;
      case 'silenciadas':
      case 'reactivar':
      case 'muted':
        replies.push(listMuted(state, muted));
        break;
      case 'ayuda':
      case 'help':
      case 'start':
        replies.push({ html: HELP, buttons: [] });
        break;
    }
  }
  return { muted, offset, answers, replies };
}

/**
 * Lee los botones / comandos pendientes, aplica los cambios al estado y responde.
 * Nunca tira: si Telegram falla, la corrida sigue igual (se reintenta la próxima).
 */
export async function processTelegramCommands(
  state: State,
  inbox: TelegramInbox,
  now: Date,
  log: (msg: string) => void,
): Promise<State> {
  let updates: TelegramUpdate[];
  try {
    updates = await inbox.getUpdates(state.telegramOffset);
  } catch (err) {
    log(`[telegram] no pude leer comandos: ${(err as Error).message}`);
    return state;
  }
  if (!updates.length) return state;
  const res = handleUpdates(updates, state, inbox.chatId, now);
  for (const a of res.answers) await inbox.answer(a.id, a.text).catch(() => {});
  for (const r of res.replies) {
    await inbox
      .send(r)
      .catch((err) => log(`[telegram] no pude responder: ${(err as Error).message}`));
  }
  const diff = (a: State['muted'], b: State['muted']) =>
    Object.keys(a)
      .filter((k) => !(k in b))
      .map((k) => a[k]!.title);
  const on = diff(res.muted, state.muted);
  const off = diff(state.muted, res.muted);
  if (on.length) log(`Silenciadas desde Telegram: ${on.join(', ')}`);
  if (off.length) log(`Reactivadas desde Telegram: ${off.join(', ')}`);
  return { ...state, muted: res.muted, telegramOffset: res.offset };
}
