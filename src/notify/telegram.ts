export interface TelegramEnv {
  token: string;
  chatId: string;
}

export function telegramEnv(env: NodeJS.ProcessEnv = process.env): TelegramEnv | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  return token && chatId ? { token, chatId } : null;
}

export async function sendTelegram(
  html: string,
  env: TelegramEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl(`https://api.telegram.org/bot${env.token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: env.chatId,
      text: html,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    // No incluir la URL (lleva el token) en el error.
    const body = await res.text().catch(() => '');
    throw new Error(`Telegram respondió ${res.status}: ${body.slice(0, 200)}`);
  }
}
