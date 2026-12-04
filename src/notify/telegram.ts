import type { TelegramMessage } from './format.ts';

export interface TelegramEnv {
  token: string;
  chatId: string;
}

export function telegramEnv(env: NodeJS.ProcessEnv = process.env): TelegramEnv | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  return token && chatId ? { token, chatId } : null;
}

async function call(
  method: 'sendPhoto' | 'sendMessage' | 'getUpdates' | 'answerCallbackQuery',
  body: Record<string, unknown>,
  env: TelegramEnv,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  const chat = method === 'sendPhoto' || method === 'sendMessage';
  const res = await fetchImpl(`https://api.telegram.org/bot${env.token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(chat ? { chat_id: env.chatId, parse_mode: 'HTML', ...body } : body),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    // No incluir la URL (lleva el token) en el error.
    const text = await res.text().catch(() => '');
    throw new Error(`Telegram ${method} respondió ${res.status}: ${text.slice(0, 200)}`);
  }
  const json = (await res.json().catch(() => ({}))) as { result?: unknown };
  return json.result;
}

/** Lo que el monitor lee de Telegram: botones apretados y mensajes de texto (comandos). */
export interface TelegramUpdate {
  update_id: number;
  message?: {
    chat: { id: number | string };
    text?: string;
    from?: { first_name?: string };
  };
  callback_query?: {
    id: string;
    data?: string;
    from?: { first_name?: string };
    message?: { chat: { id: number | string } };
  };
}

/** Bandeja de entrada del bot (sin webhook: se consulta en cada corrida con getUpdates). */
export interface TelegramInbox {
  /** Updates desde `offset` (los anteriores quedan confirmados y Telegram los borra). */
  getUpdates: (offset: number) => Promise<TelegramUpdate[]>;
  /** Cartelito al apretar un botón. Falla si pasó mucho tiempo: no es grave. */
  answer: (callbackId: string, text: string) => Promise<void>;
  send: (msg: TelegramMessage) => Promise<void>;
  chatId: string;
}

export function telegramInbox(env: TelegramEnv, fetchImpl: typeof fetch = fetch): TelegramInbox {
  return {
    chatId: env.chatId,
    getUpdates: async (offset) =>
      ((await call(
        'getUpdates',
        { offset, timeout: 0, allowed_updates: ['message', 'callback_query'] },
        env,
        fetchImpl,
      )) as TelegramUpdate[] | undefined) ?? [],
    answer: async (callback_query_id, text) =>
      void (await call('answerCallbackQuery', { callback_query_id, text }, env, fetchImpl)),
    send: (msg) => sendTelegram(msg, env, fetchImpl),
  };
}

/**
 * Manda el aviso con el póster (sendPhoto). Si Telegram no puede bajar la imagen
 * o rechaza la foto, lo manda como texto con los mismos botones.
 */
export async function sendTelegram(
  msg: TelegramMessage,
  env: TelegramEnv,
  fetchImpl: typeof fetch = fetch,
  log: (m: string) => void = () => {},
): Promise<void> {
  const reply_markup = msg.buttons.length ? { inline_keyboard: msg.buttons } : undefined;
  if (msg.photo) {
    try {
      await call(
        'sendPhoto',
        { photo: msg.photo, caption: msg.html, reply_markup },
        env,
        fetchImpl,
      );
      return;
    } catch (err) {
      log(`[telegram] sin póster (${(err as Error).message}); se manda como texto`);
    }
  }
  await call(
    'sendMessage',
    { text: msg.html, reply_markup, link_preview_options: { is_disabled: true } },
    env,
    fetchImpl,
  );
}
