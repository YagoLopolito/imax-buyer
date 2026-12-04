import { buyLink } from '../buy-link.ts';
import { formatBest, seatSuggestion, type SeatPreference } from '../seats/index.ts';
import type { MonitorEvent, Showtime } from '../types.ts';

const DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

export function formatDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAYS[dow]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

export function groupByDay(showtimes: Showtime[]): [string, Showtime[]][] {
  const map = new Map<string, Showtime[]>();
  for (const s of [...showtimes].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)))
    map.set(s.date, [...(map.get(s.date) ?? []), s]);
  return [...map];
}

/** "19:40 (12%)", "00:30 (trasnoche · 5%)". Sin dato de butacas, sólo la hora. */
export function timeLabel(s: Showtime): string {
  const extra = [
    s.lateNight ? 'trasnoche' : '',
    s.seats && !s.seats.error && s.seats.occupancy !== undefined ? `${s.seats.occupancy}%` : '',
  ].filter(Boolean);
  return extra.length ? `${s.time} (${extra.join(' · ')})` : s.time;
}

/** Líneas sobre butacas para el pie del aviso. */
export function seatLines(e: MonitorEvent, pref: SeatPreference): string[] {
  const shows = e.showtimes ?? [];
  const known = shows.filter((s) => s.seats && !s.seats.error);
  const unknown = shows.length - known.length;
  const lines: string[] = [];
  const best = [...known].sort((a, b) => a.seats!.occupancy! - b.seats!.occupancy!)[0];
  if (best?.seats?.best?.length)
    lines.push(
      `💺 Libres juntas: ${formatBest(best.seats.best)} (${formatDay(best.date)} ${best.time})`,
    );
  else lines.push(`💺 ${seatSuggestion(pref)}`);
  if (known.length) lines.push('📊 % = ocupación de la sala');
  if (e.hiddenFull)
    lines.push(
      `🚫 ${e.hiddenFull} función${e.hiddenFull === 1 ? '' : 'es'} llena${e.hiddenFull === 1 ? '' : 's'} no incluida${e.hiddenFull === 1 ? '' : 's'}`,
    );
  if (unknown && known.length + (e.hiddenFull ?? 0) > 0)
    lines.push(`❓ Sin ver butacas: ${unknown} función${unknown === 1 ? '' : 'es'}`);
  else if (unknown) lines.push('❓ No pude ver las butacas');
  return lines;
}

export interface FormatContext {
  seats: SeatPreference;
  uiUrl?: string;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function eventTitle(e: MonitorEvent): string {
  return (e.test ? '🧪 PRUEBA · ' : '') + baseTitle(e);
}

function baseTitle(e: MonitorEvent): string {
  switch (e.type) {
    case 'NEW_MOVIE':
      return `🎬 NUEVA en IMAX: ${e.movie?.title ?? ''}`;
    case 'NEW_SHOWTIMES':
      return `🆕 Nuevas funciones IMAX: ${e.movie?.title ?? ''}`;
    case 'MONITOR_BROKEN':
      return '⚠️ El monitor IMAX está fallando';
    case 'MONITOR_RECOVERED':
      return '✅ El monitor IMAX volvió a funcionar';
  }
}

/** Límite de caption de una foto en Telegram (texto visible). */
export const TELEGRAM_CAPTION_MAX = 1024;
/** Botones de horario como máximo (en filas de 3). */
export const MAX_TIME_BUTTONS = 9;

/** Botón de link (`url`) o de acción que lee el monitor en la próxima corrida (`callback_data`). */
export type TelegramButton =
  { text: string; url: string } | { text: string; callback_data: string };

/** callback_data de los botones de silenciar / reactivar (máx. 64 bytes). */
export const muteData = (movieId: number) => `mute:${movieId}`;
export const unmuteData = (movieId: number) => `unmute:${movieId}`;

export interface TelegramMessage {
  /** HTML (b, i, a). Va como caption de la foto o como texto si no hay foto. */
  html: string;
  /** URL del póster: si está, se manda con sendPhoto. */
  photo?: string;
  buttons: TelegramButton[][];
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function header(e: MonitorEvent): string {
  const test = e.test ? '🧪 <b>PRUEBA</b> · ' : '';
  switch (e.type) {
    case 'NEW_MOVIE':
      return `${test}🎬 <b>NUEVA EN IMAX</b>`;
    case 'NEW_SHOWTIMES':
      return `${test}🆕 <b>NUEVAS FUNCIONES IMAX</b>`;
    case 'MONITOR_BROKEN':
      return `${test}⚠️ <b>El monitor IMAX está fallando</b>`;
    case 'MONITOR_RECOVERED':
      return `${test}✅ <b>El monitor IMAX volvió a funcionar</b>`;
  }
}

/** Visible length aproximada (sin tags HTML), que es lo que cuenta Telegram. */
const visibleLength = (html: string) =>
  html.replace(/<[^>]+>/g, '').replace(/&(amp|lt|gt|quot);/g, '_').length;

/**
 * Aviso de Telegram: póster como foto, título, formato, horarios por día,
 * butacas y 2x1; botones con link directo a cada función.
 */
export function toTelegram(e: MonitorEvent, ctx: FormatContext): TelegramMessage {
  const buttons: TelegramButton[][] = [];
  const tail: TelegramButton[] = [];
  if (e.movie) tail.push({ text: '🎬 Ver en Showcase', url: e.movie.movieUrl });
  if (ctx.uiUrl) tail.push({ text: '📱 Abrir la app', url: ctx.uiUrl });

  if (!e.showtimes?.length) {
    const lines = [header(e)];
    if (e.message) lines.push('', esc(e.message));
    if (tail.length) buttons.push(tail);
    return { html: lines.join('\n'), buttons };
  }

  const shows = [...e.showtimes].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const formats = [...new Set(shows.map((s) => s.format.replace(/^IMAX[- ]?/i, '').trim()))]
    .filter(Boolean)
    .join(' / ');
  const meta = ['IMAX', formats, e.movie?.presale ? 'venta anticipada' : '']
    .filter(Boolean)
    .join(' · ');

  const head = [header(e)];
  if (e.message) head.push(`<i>${esc(e.message)}</i>`);
  head.push('', `<b>${esc(e.movie?.title ?? shows[0]!.title)}</b>`, `<i>${esc(meta)}</i>`, '');
  const foot = ['', ...seatLines(e, ctx.seats).map(esc), '🎁 Acordate del 2x1 de +Showcase'];

  const days = groupByDay(shows).map(([day, list]) => {
    const times = list.map(timeLabel).join(' · ');
    return `📅 <b>${cap(formatDay(day))}</b>  ${times}`;
  });
  const body: string[] = [];
  for (let i = 0; i < days.length; i++) {
    const rest = days.length - i - 1;
    const more = rest > 0 ? [`…y ${rest} día${rest === 1 ? '' : 's'} más`] : [];
    const candidate = [...head, ...body, days[i]!, ...more, ...foot].join('\n');
    if (visibleLength(candidate) > TELEGRAM_CAPTION_MAX - 20) {
      body.push(`…y ${days.length - i} día${days.length - i === 1 ? '' : 's'} más`);
      break;
    }
    body.push(days[i]!);
  }

  const timeButtons = shows.slice(0, MAX_TIME_BUTTONS).map((s) => ({
    text: `${cap(formatDay(s.date)).replace(/\/\d+$/, '')} · ${s.time}`,
    // Por la app: así el userscript carga las entradas y los 2x1 solo.
    url: ctx.uiUrl ? buyLink(s.url, ctx.uiUrl) : s.url,
  }));
  for (let i = 0; i < timeButtons.length; i += 3) buttons.push(timeButtons.slice(i, i + 3));
  if (tail.length) buttons.push(tail);
  if (e.movie && !e.test && (e.type === 'NEW_MOVIE' || e.type === 'NEW_SHOWTIMES'))
    buttons.push([
      { text: '🔕 No me interesa (no avisar más)', callback_data: muteData(e.movie.movieId) },
    ]);

  return {
    html: [...head, ...body, ...foot].join('\n'),
    photo: e.movie?.poster || undefined,
    buttons,
  };
}

export function toEmail(
  e: MonitorEvent,
  ctx: FormatContext,
): { subject: string; html: string; text: string } {
  const subject = eventTitle(e);
  const rows: string[] = [];
  const text: string[] = [subject];
  if (e.message) {
    rows.push(`<p>${esc(e.message)}</p>`);
    text.push(e.message);
  }
  if (e.showtimes?.length) {
    if (e.movie?.poster)
      rows.push(`<img src="${esc(e.movie.poster)}" alt="" width="160" style="border-radius:8px">`);
    rows.push('<ul>');
    for (const [day, list] of groupByDay(e.showtimes)) {
      const links = list.map((s) => `<a href="${esc(s.url)}">${esc(timeLabel(s))}</a>`).join(' · ');
      rows.push(`<li><b>${formatDay(day)}</b> (${esc(list[0]!.format)}): ${links}</li>`);
      text.push(`${formatDay(day)}: ${list.map((s) => `${s.time} ${s.url}`).join(' | ')}`);
    }
    rows.push('</ul>');
    if (e.movie) {
      rows.push(`<p><a href="${esc(e.movie.movieUrl)}">Ver película en Showcase</a></p>`);
      text.push(`Película: ${e.movie.movieUrl}`);
    }
    const seats = seatLines(e, ctx.seats);
    rows.push(
      `<p>${seats.map(esc).join('<br>')}<br>🎁 Acordate de aplicar el 2x1 de +Showcase.</p>`,
    );
    text.push(...seats, 'Acordate de aplicar el 2x1 de +Showcase.');
  }
  if (ctx.uiUrl) {
    rows.push(`<p><a href="${esc(ctx.uiUrl)}">Abrir la app</a></p>`);
    text.push(ctx.uiUrl);
  }
  return {
    subject,
    html: `<div style="font-family:system-ui,sans-serif"><h2>${esc(subject)}</h2>${rows.join('')}</div>`,
    text: text.join('\n'),
  };
}
