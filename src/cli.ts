import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { loadConfig } from './config.ts';
import { sleep } from './monitor/http.ts';
import { envNotifier } from './notify/index.ts';
import { telegramEnv, telegramInbox } from './notify/telegram.ts';
import { sendTest } from './notify/test.ts';
import { runCheck } from './run.ts';
import type { SeatMapFetcher } from './seats/check.ts';
import { credentialsFromEnv, ShowcaseSession } from './seats/showcase.ts';
import type { Config } from './config.ts';
import { loadHistory, loadState, saveHistory, saveState } from './state.ts';

/** Carga .env local si existe (en Actions los secretos llegan como variables de entorno). */
function loadDotEnv(path = '.env'): void {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && !(m[1]! in process.env)) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
  }
}

const ts = () =>
  new Date().toLocaleString('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour12: false,
  });
const log = (msg: string) => console.log(`[${ts()}] ${msg}`);

/**
 * Lector del mapa de butacas con la cuenta de Showcase (sólo lectura del mapa, ver CLAUDE.md).
 * En modo watch se reutiliza entre corridas para no loguearse cada vez.
 */
let session: ShowcaseSession | null = null;
function seatMapFetcher(cfg: Config): SeatMapFetcher | undefined {
  const creds = credentialsFromEnv();
  if (!creds || !cfg.seats.check.enabled) return undefined;
  session ??= new ShowcaseSession(creds, {
    userAgent: cfg.monitor.userAgent,
    timeoutMs: cfg.monitor.timeoutMs,
    delayMs: cfg.monitor.requestDelayMs,
  });
  const s = session;
  return Object.assign((url: string) => s.seatMapHtml(url), { requests: () => s.requests });
}

async function once(dryRun: boolean): Promise<boolean> {
  const cfg = loadConfig();
  const tg = telegramEnv();
  const out = await runCheck({
    cfg,
    state: loadState(),
    history: loadHistory(),
    notifier: envNotifier(),
    dryRun,
    log,
    seatMap: seatMapFetcher(cfg),
    inbox: tg && cfg.notify.telegram.enabled ? telegramInbox(tg) : undefined,
  });
  if (out.write) {
    saveState(out.state);
    saveHistory(out.history);
  }
  log(
    `${out.ok ? 'OK' : 'ERROR'} · ${out.events.length} evento(s) · ` +
      `${Object.keys(out.state.showtimes).length} funciones IMAX vigentes · ` +
      (dryRun ? 'dry-run (no se escribió nada)' : out.write ? 'estado guardado' : 'sin cambios'),
  );
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `changed=${out.write}\nok=${out.ok}\n`);
  }
  return out.ok;
}

async function main() {
  loadDotEnv();
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  if (args.includes('--test-notify')) {
    const res = await sendTest(loadConfig(), loadState(), envNotifier(), log);
    log(`Prueba de avisos: ${JSON.stringify(res.channels)}`);
    const failed = Object.values(res.channels).includes('error');
    const none = !Object.values(res.channels).includes('ok');
    if (failed || none) {
      log(none && !failed ? 'Ningún canal habilitado.' : 'Falló al menos un canal.');
      process.exitCode = 1;
    }
    return;
  }
  if (args.includes('--watch')) {
    const minutes = loadConfig().monitor.watchIntervalMinutes;
    log(`Modo watch: cada ${minutes} min (Ctrl+C para cortar)`);
    for (;;) {
      try {
        await once(dryRun);
      } catch (err) {
        log(`ERROR inesperado: ${(err as Error).stack ?? err}`);
      }
      await sleep(minutes * 60_000);
    }
  }
  // En Actions, que un fallo del sitio no marque el workflow en rojo: el aviso lo da MONITOR_BROKEN.
  await once(dryRun);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
