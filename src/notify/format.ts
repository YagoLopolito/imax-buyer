import { seatSuggestion, type SeatPreference } from '../seats/index.ts';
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

export const TELEGRAM_MAX = 4000;

/**
 * Mensaje en HTML de Telegram (subset: b, i, a). Si con un link por función
 * supera el límite de Telegram (4096), los horarios van sin link.
 */
export function toTelegramHtml(e: MonitorEvent, ctx: FormatContext): string {
  const full = buildTelegram(e, ctx, true);
  return full.length <= TELEGRAM_MAX ? full : buildTelegram(e, ctx, false).slice(0, TELEGRAM_MAX);
}

function buildTelegram(e: MonitorEvent, ctx: FormatContext, perfLinks: boolean): string {
  const lines = [`<b>${esc(eventTitle(e))}</b>`];
  if (e.message) lines.push(esc(e.message));
  if (e.showtimes?.length) {
    const fmt = [...new Set(e.showtimes.map((s) => s.format))].join(', ');
    lines.push(`Formato: ${esc(fmt)}${e.movie?.presale ? ' · <i>venta anticipada</i>' : ''}`);
    lines.push('');
    for (const [day, list] of groupByDay(e.showtimes)) {
      const times = list
        .map((s) => {
          const label = `${s.time}${s.lateNight ? ' (trasnoche)' : ''}`;
          return perfLinks ? `<a href="${esc(s.url)}">${label}</a>` : label;
        })
        .join(' · ');
      lines.push(`📅 <b>${formatDay(day)}</b>: ${times}`);
    }
    lines.push('');
    if (e.movie) lines.push(`🎟 <a href="${esc(e.movie.movieUrl)}">Ver película en Showcase</a>`);
    lines.push(`💺 Sugerencia: ${esc(seatSuggestion(ctx.seats))}`);
    lines.push('🎁 Acordate de aplicar el 2x1 de +Showcase');
  }
  if (ctx.uiUrl) lines.push(`📱 <a href="${esc(ctx.uiUrl)}">Abrir la app</a>`);
  return lines.join('\n');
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
      const links = list.map((s) => `<a href="${esc(s.url)}">${s.time}</a>`).join(' · ');
      rows.push(`<li><b>${formatDay(day)}</b> (${esc(list[0]!.format)}): ${links}</li>`);
      text.push(`${formatDay(day)}: ${list.map((s) => `${s.time} ${s.url}`).join(' | ')}`);
    }
    rows.push('</ul>');
    if (e.movie) {
      rows.push(`<p><a href="${esc(e.movie.movieUrl)}">Ver película en Showcase</a></p>`);
      text.push(`Película: ${e.movie.movieUrl}`);
    }
    const seats = `Butacas sugeridas: ${seatSuggestion(ctx.seats)}`;
    rows.push(`<p>💺 ${esc(seats)}<br>🎁 Acordate de aplicar el 2x1 de +Showcase.</p>`);
    text.push(seats, 'Acordate de aplicar el 2x1 de +Showcase.');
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
