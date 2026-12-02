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
  method: 'sendPhoto' | 'sendMessage',
  body: Record<string, unknown>,
  env: TelegramEnv,
  fetchImpl: typeof fetch,
): Promise<void> {
  const res = await fetchImpl(`https://api.telegram.org/bot${env.token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: env.chatId, parse_mode: 'HTML', ...body }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) {
    // No incluir la URL (lleva el token) en el error.
    const text = await res.text().catch(() => '');
    throw new Error(`Telegram ${method} respondió ${res.status}: ${text.slice(0, 200)}`);
  }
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
