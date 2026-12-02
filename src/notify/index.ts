import type { Config } from '../config.ts';
import type { MonitorEvent } from '../types.ts';
import { emailEnv, sendEmail, type EmailEnv } from './email.ts';
import { toEmail, toTelegram, type FormatContext, type TelegramMessage } from './format.ts';
import { sendTelegram, telegramEnv, type TelegramEnv } from './telegram.ts';

export type ChannelResult = 'ok' | 'error' | 'skipped';

export interface Notifier {
  telegram?: (msg: TelegramMessage) => Promise<void>;
  email?: (msg: { subject: string; html: string; text: string }) => Promise<void>;
}

/** Notificador real a partir de variables de entorno. Canal sin credenciales = undefined. */
export function envNotifier(env: NodeJS.ProcessEnv = process.env): Notifier {
  const tg: TelegramEnv | null = telegramEnv(env);
  const mail: EmailEnv | null = emailEnv(env);
  return {
    telegram: tg ? (msg) => sendTelegram(msg, tg, fetch, console.log) : undefined,
    email: mail ? (msg) => sendEmail(msg, mail) : undefined,
  };
}

export interface DispatchResult {
  channels: Record<string, ChannelResult>;
  /** true si se entregó por al menos un canal habilitado o si no había canales que aplicaran. */
  delivered: boolean;
}

export async function dispatch(
  event: MonitorEvent,
  cfg: Config,
  notifier: Notifier,
  log: (msg: string) => void = console.log,
): Promise<DispatchResult> {
  const ctx: FormatContext = { seats: cfg.seats, uiUrl: cfg.ui.url || process.env.UI_URL };
  const channels: Record<string, ChannelResult> = {};
  let attempted = 0;
  let ok = 0;

  const run = async (name: 'telegram' | 'email', send: () => Promise<void>) => {
    const ch = cfg.notify[name];
    if (!ch.enabled || !ch.events.includes(event.type)) {
      channels[name] = 'skipped';
      return;
    }
    attempted++;
    if (!notifier[name]) {
      // Cuenta como fallo: el evento queda pendiente y se reintenta (nunca fallar en silencio).
      log(`[${name}] habilitado pero faltan credenciales en el entorno`);
      channels[name] = 'error';
      return;
    }
    try {
      await send();
      channels[name] = 'ok';
      ok++;
    } catch (err) {
      channels[name] = 'error';
      log(`[${name}] error: ${(err as Error).message}`);
    }
  };

  await run('telegram', () => notifier.telegram!(toTelegram(event, ctx)));
  await run('email', () => notifier.email!(toEmail(event, ctx)));
  return { channels, delivered: attempted === 0 || ok > 0 };
}
