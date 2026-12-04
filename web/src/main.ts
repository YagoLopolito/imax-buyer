import './style.css';
import { buyLink } from '../../src/buy-link.ts';
import { describeFit, fitShowtime, type Fit } from '../../src/seats/fit.ts';
import type { MonitorEvent, State, StoredMovie, StoredShowtime } from '../../src/types.ts';
import {
  codesNeeded,
  codeStatus,
  DEFAULT_PREFS,
  loadCodes,
  loadPrefs,
  loadSeen,
  newId,
  saveCodes,
  savePrefs,
  saveSeen,
  type Code,
  type Prefs,
} from './store.ts';

interface HistoryEntry extends MonitorEvent {
  channels: Record<string, 'ok' | 'error' | 'skipped'>;
}

type Tab = 'cartelera' | 'alertas' | 'codigos' | 'ajustes';
const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: 'cartelera', label: 'Cartelera', icon: '🎬' },
  { id: 'alertas', label: 'Alertas', icon: '🔔' },
  { id: 'codigos', label: 'Códigos 2x1', icon: '🎟️' },
  { id: 'ajustes', label: 'Ajustes', icon: '⚙️' },
];

const app = document.querySelector<HTMLDivElement>('#app')!;
let state: State | null = null;
let history: HistoryEntry[] = [];
let loadError = '';
let prefs: Prefs = loadPrefs();
let codes: Code[] = loadCodes();
let freshAlerts: StoredShowtime[] = [];
let timer: number | undefined;

// ---------- utilidades ----------
const h = (s: unknown) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const DAYS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function dayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  const today = baTodayIso();
  const tomorrow = addDaysIso(today, 1);
  const prefix = iso === today ? 'Hoy · ' : iso === tomorrow ? 'Mañana · ' : '';
  return `${prefix}${DAYS[dt.getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}
function addDaysIso(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** "Ahora" en Buenos Aires como YYYY-MM-DD y HH:MM. */
function baNow(): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return { date: `${g('year')}-${g('month')}-${g('day')}`, time: `${g('hour')}:${g('minute')}` };
}
const baTodayIso = () => baNow().date;

const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
function ago(iso: string | null | undefined): string {
  if (!iso) return 'nunca';
  const s = (Date.parse(iso) - Date.now()) / 1000;
  const abs = Math.abs(s);
  if (abs < 60) return rtf.format(Math.round(s), 'second');
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}
const isRecent = (iso: string | undefined) =>
  !!iso && Date.now() - Date.parse(iso) < prefs.newHours * 3_600_000;

/** ¿Entramos los que vamos (prefs.seatCount) en esta función, en las filas que cuentan? */
function fitOf(s: StoredShowtime): Fit {
  const fit = fitShowtime(s.seats, prefs.seatCount);
  // Datos viejos (sin bloques): sólo se sabe si entran 2 juntas.
  if (fit.kind === 'unknown' && s.seats && !s.seats.error && s.seats.full !== undefined)
    return s.seats.full ? { kind: 'none' } : { kind: 'unknown' };
  return fit;
}

/** Llena para nosotros: no entramos ni separados (en grupos de 2+) desde la fila que cuenta. */
const isFull = (s: StoredShowtime) => fitOf(s).kind === 'none';

const people = () => `${prefs.seatCount} persona${prefs.seatCount === 1 ? '' : 's'}`;

function seatTitle(s: StoredShowtime): string {
  const base = `${s.format} · abre la compra (pide login)`;
  if (!s.seats) return `${base}\nButacas: todavía sin mirar`;
  if (s.seats.error && s.seats.occupancy === undefined)
    return `${base}\nButacas: no se pudieron ver (${s.seats.error})`;
  const fit = fitOf(s);
  const verdict =
    fit.kind === 'together'
      ? `${people()} juntas: ${describeFit(fit)}`
      : fit.kind === 'split'
        ? `${people()} separadas: ${describeFit(fit)}`
        : fit.kind === 'none'
          ? `No entran ${people()}${s.seats.fromRow ? ` desde la fila ${s.seats.fromRow}` : ''}`
          : '';
  const parts = [`Ocupación ${s.seats.occupancy}%`, `${s.seats.free} libres`];
  return `${base}\n${verdict}\n${parts.join(' · ')} · visto ${ago(s.seats.checkedAt)}`;
}

function upcoming(): StoredShowtime[] {
  if (!state) return [];
  const now = baNow();
  return Object.values(state.showtimes)
    .filter((s) => s.date > now.date || (s.date === now.date && s.time >= now.time))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

function toast(msg: string) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, 2200);
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast(`Copiado: ${text}`);
}

// ---------- datos ----------
/** Por defecto los JSON van junto a la página; VITE_DATA_URL permite leerlos de otro lado (ej. raw de GitHub). */
const DATA_BASE = (import.meta.env.VITE_DATA_URL as string | undefined) ?? '';

async function fetchJson<T>(path: string): Promise<T> {
  const url = DATA_BASE ? DATA_BASE.replace(/\/?$/, '/') + path.replace(/^data\//, '') : path;
  const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function refresh() {
  try {
    const [s, hist] = await Promise.all([
      fetchJson<State>('data/state.json'),
      fetchJson<HistoryEntry[]>('data/history.json').catch(() => []),
    ]);
    state = s;
    history = hist;
    loadError = '';
    detectNew();
  } catch (err) {
    loadError = (err as Error).message;
  }
  render();
  clearTimeout(timer);
  timer = window.setTimeout(refresh, Math.max(20, prefs.refreshSeconds) * 1000);
}

/** Funciones que este navegador no había visto: banner, notificación y (opcional) auto-abrir. */
function detectNew() {
  if (!state) return;
  const all = Object.values(state.showtimes);
  const seen = loadSeen();
  if (!seen) {
    saveSeen(new Set(all.map((s) => String(s.performanceId))));
    return;
  }
  const unseen = all.filter((s) => !seen.has(String(s.performanceId)));
  if (unseen.length === 0) return;
  for (const s of unseen) seen.add(String(s.performanceId));
  saveSeen(seen);
  // Las llenas no son "donde podamos ir": ni banner, ni notificación, ni auto-abrir.
  const fresh = unseen.filter((s) => !isFull(s));
  if (fresh.length === 0) return;
  fresh.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  freshAlerts = [...fresh, ...freshAlerts].slice(0, 30);

  const titles = [...new Set(fresh.map((s) => s.title))].join(', ');
  if (prefs.browserNotify && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification('🎬 Nueva función IMAX', {
      body: `${titles} — ${fresh.length} función(es)`,
      tag: 'imax-new',
    });
    n.onclick = () => window.open(buyLink(fresh[0]!.url), '_blank', 'noopener');
  }
  if (prefs.autoOpen) {
    const win = window.open(buyLink(fresh[0]!.url), '_blank', 'noopener');
    if (!win) toast('El navegador bloqueó la apertura automática: tocá "Comprar"');
  }
}

// ---------- vistas ----------
function monitorStatus(): { cls: string; label: string; detail: string } {
  if (loadError) return { cls: 'bad', label: 'Sin datos', detail: loadError };
  if (!state?.lastRun)
    return { cls: 'warn', label: 'Esperando', detail: 'Todavía no corrió el monitor' };
  if (state.monitor.broken)
    return {
      cls: 'bad',
      label: 'Fallando',
      detail: `Desde ${ago(state.monitor.brokenSince)}: ${state.lastRun.error ?? ''}`,
    };
  const age = Date.now() - Date.parse(state.lastRun.at);
  if (age > 90 * 60_000)
    return {
      cls: 'warn',
      label: 'Desactualizado',
      detail: `Último registro ${ago(state.lastRun.at)}`,
    };
  return { cls: 'ok', label: 'Vigilando', detail: `Último registro ${ago(state.lastRun.at)}` };
}

function header(tab: Tab): string {
  const st = monitorStatus();
  return `
  <header class="top">
    <div class="top-inner">
      <div class="brand">
        <span class="logo">IMAX</span>
        <div><strong>IMAX Buyer</strong><small>Showcase Norcenter</small></div>
      </div>
      ${nav(tab, 'top')}
      <button class="status ${st.cls}" data-goto="ajustes" title="${h(st.detail)}">
        <span class="dot"></span><span class="status-txt"><b>${h(st.label)}</b><small>${h(st.detail)}</small></span>
      </button>
    </div>
  </header>`;
}

function nav(tab: Tab, where: 'top' | 'bottom'): string {
  const warnCodes = codes.filter((c) => codeStatus(c, prefs.expiryWarnDays) === 'soon').length;
  return `<nav class="tabs tabs-${where}">${TABS.map(
    (t) => `<a href="#${t.id}" class="${t.id === tab ? 'active' : ''}">
      <span class="ico">${t.icon}${t.id === 'codigos' && warnCodes ? `<i class="pip">${warnCodes}</i>` : ''}</span>
      <span>${t.label}</span></a>`,
  ).join('')}</nav>`;
}

function peopleSelect(): string {
  return `<select data-action="people" aria-label="Personas">${Array.from(
    { length: 10 },
    (_, i) => i + 1,
  )
    .map((n) => `<option value="${n}" ${n === prefs.seatCount ? 'selected' : ''}>${n}</option>`)
    .join('')}</select>`;
}

/** Primera fila que cuenta según el último dato del monitor (ej. "F"). */
function fromRow(): string {
  return Object.values(state?.showtimes ?? {}).find((s) => s.seats?.fromRow)?.seats?.fromRow ?? '';
}

const relDay = (iso: string) => {
  const today = baTodayIso();
  return iso === today ? 'Hoy' : iso === addDaysIso(today, 1) ? 'Mañana' : '';
};
const shortDay = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return { wd: DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]!, d, mon: MONTHS[m - 1]! };
};

/** Resumen en palabras de si entramos en la función. */
function fitText(s: StoredShowtime): string {
  const fit = fitOf(s);
  const occ = s.seats?.occupancy;
  const occTxt = occ !== undefined ? ` · ${occ}% ocupada` : '';
  if (fit.kind === 'together') return `✔ Entramos juntos${occTxt}`;
  if (fit.kind === 'split') return `⇆ Entramos separados${occTxt}`;
  if (fit.kind === 'none') return 'Llena para nosotros';
  if (s.seats?.error) return 'No se pudieron ver las butacas';
  return 'Butacas todavía sin mirar';
}

function posterOf(movieId: number): string {
  return state?.movies[String(movieId)]?.poster ?? '';
}

function sidePanel(next: StoredShowtime | undefined, fullCount: number): string {
  const need = codesNeeded(prefs.seatCount);
  const nextBox = next
    ? `<section class="panel next">
        <span class="eyebrow">Próxima función con lugar</span>
        <div class="next-body">
          <img src="${h(posterOf(next.movieId))}" alt="" onerror="this.remove()">
          <div>
            <strong>${h(next.title)}</strong>
            <span class="next-when">${h(dayLabel(next.date))} · <b>${h(next.time)}</b></span>
            <small>${h(fitText(next))}</small>
          </div>
        </div>
        <a class="btn primary block" href="${h(buyLink(next.url))}" target="_blank" rel="noopener">Comprar entradas ↗</a>
      </section>`
    : '';
  return `
  <aside class="side">
    ${nextBox}
    <section class="panel">
      <span class="eyebrow">¿Cuántos vamos?</span>
      <div class="stepper">
        <button class="step" data-action="people-dec" aria-label="Uno menos" ${prefs.seatCount <= 1 ? 'disabled' : ''}>−</button>
        <output><b>${prefs.seatCount}</b><small>persona${prefs.seatCount === 1 ? '' : 's'}</small></output>
        <button class="step" data-action="people-inc" aria-label="Uno más" ${prefs.seatCount >= 10 ? 'disabled' : ''}>+</button>
      </div>
      <p class="side-note">Necesitás <b>${need} código${need === 1 ? '' : 's'} 2x1</b>${prefs.seatCount % 2 ? ' + 1 entrada General' : ''}.</p>
      ${
        fullCount
          ? `<label class="switch-row"><span>Mostrar funciones llenas <small>(${fullCount})</small></span>
              <input type="checkbox" class="toggle" data-action="toggle-full" ${prefs.showFull ? 'checked' : ''}></label>`
          : ''
      }
    </section>
    <section class="panel legend">
      <span class="eyebrow">Cómo leer los horarios</span>
      <ul>
        <li><span class="mini together">✔</span> Entramos juntos</li>
        <li><span class="mini split">⇆</span> Entramos, pero separados (grupos de 2+)</li>
        <li><span class="mini full">LLENA</span> No entramos${fromRow() ? ` (desde fila ${h(fromRow())})` : ''}</li>
        <li><span class="mini bar"><i style="width:30%;background:var(--ok)"></i><i style="width:30%;background:var(--warn)"></i><i style="width:40%;background:var(--bad)"></i></span> Ocupación de la sala</li>
        <li><span class="mini fresh">19:40</span> Función nueva</li>
      </ul>
    </section>
  </aside>`;
}

function viewCartelera(): string {
  if (!state)
    return loadError ? emptyBox('No se pudieron cargar los datos', loadError) : skeleton();
  const all = upcoming();
  const fullCount = all.filter(isFull).length;
  const shows = prefs.showFull ? all : all.filter((s) => !isFull(s));
  const movies = Object.values(state.movies);
  const byMovie = new Map<number, StoredShowtime[]>();
  for (const s of shows) byMovie.set(s.movieId, [...(byMovie.get(s.movieId) ?? []), s]);

  const banner = freshAlerts.length
    ? `<section class="banner">
        <div><strong>🆕 ${freshAlerts.length} función(es) nueva(s)</strong>
        <span>${h([...new Set(freshAlerts.map((s) => s.title))].join(', '))}</span></div>
        <div class="banner-actions">
          <a class="btn primary" href="${h(buyLink(freshAlerts[0]!.url))}" target="_blank" rel="noopener">Comprar</a>
          <button class="btn ghost" data-action="dismiss-banner">OK</button>
        </div>
      </section>`
    : '';

  const ordered = movies
    .filter((m) => byMovie.has(m.movieId))
    .sort(
      (a, b) =>
        Number(isRecent(b.firstSeen)) - Number(isRecent(a.firstSeen)) ||
        (byMovie.get(a.movieId)![0]!.date + byMovie.get(a.movieId)![0]!.time).localeCompare(
          byMovie.get(b.movieId)![0]!.date + byMovie.get(b.movieId)![0]!.time,
        ),
    );

  const body = ordered.length
    ? prefs.cartView === 'days'
      ? daysView(shows)
      : `<div class="movies">${ordered.map((m) => movieCard(m, byMovie.get(m.movieId)!)).join('')}</div>`
    : fullCount && !prefs.showFull
      ? emptyBox(
          'Todas las funciones están llenas',
          'Te avisamos cuando salgan funciones con lugar.',
        )
      : emptyBox(
          'No hay funciones IMAX a la venta',
          'Te avisamos por Telegram apenas aparezca una.',
        );

  const seg = (v: Prefs['cartView'], label: string) =>
    `<button class="${prefs.cartView === v ? 'on' : ''}" data-action="view" data-view="${v}">${label}</button>`;

  return `
  <div class="layout">
    ${sidePanel(
      shows.find((s) => !isFull(s)),
      fullCount,
    )}
    <div class="main-col">
      ${banner}
      <div class="toolbar">
        <div>
          <h1>Cartelera IMAX</h1>
          <p class="sub">${ordered.length} películas · ${shows.length} funciones · actualizado ${h(ago(state.lastChangeAt))}</p>
        </div>
        <div class="seg" role="group" aria-label="Agrupar">${seg('movies', '🎬 Por película')}${seg('days', '📅 Por día')}</div>
      </div>
      ${body}
    </div>
  </div>`;
}

function timeChip(s: StoredShowtime): string {
  const fit = fitOf(s);
  const o = s.seats?.occupancy;
  const lvl = o === undefined ? '' : o >= 70 ? 'high' : o >= 40 ? 'mid' : 'low';
  const status =
    fit.kind === 'none'
      ? 'LLENA'
      : fit.kind === 'together'
        ? `✔${o !== undefined ? ` ${o}%` : ''}`
        : fit.kind === 'split'
          ? `⇆${o !== undefined ? ` ${o}%` : ''}`
          : o !== undefined
            ? `${o}%`
            : '';
  const cls = [
    'time',
    `fit-${fit.kind}`,
    isRecent(s.firstSeen) ? 'fresh' : '',
    isFull(s) ? 'full' : '',
  ].join(' ');
  return `<a class="${cls}" href="${h(buyLink(s.url))}" target="_blank" rel="noopener" title="${h(seatTitle(s))}">
    <span class="t">${h(s.time)}${s.lateNight ? '<small>trasn.</small>' : ''}</span>
    ${status ? `<span class="st">${status}</span>` : ''}
    ${o !== undefined && fit.kind !== 'none' ? `<span class="bar ${lvl}"><i style="width:${Math.max(4, o)}%"></i></span>` : ''}
  </a>`;
}

function movieCard(m: StoredMovie, shows: StoredShowtime[]): string {
  const days = new Map<string, StoredShowtime[]>();
  for (const s of shows) days.set(s.date, [...(days.get(s.date) ?? []), s]);
  const formats = [...new Set(shows.map((s) => s.format.replace(/^IMAX-?/i, '').trim() || 'IMAX'))];
  const badges = [
    isRecent(m.firstSeen) ? '<span class="badge new">NUEVO</span>' : '',
    m.presale ? '<span class="badge pre">PREVENTA</span>' : '',
    state?.muted?.[String(m.movieId)]
      ? '<span class="badge muted" title="Silenciada desde Telegram: no se avisan funciones nuevas">🔕 SILENCIADA</span>'
      : '',
  ].join('');
  const next = shows.find((s) => !isFull(s));
  return `
  <article class="movie">
    <header class="movie-head">
      <div class="poster">
        <img src="${h(m.poster)}" alt="" loading="lazy" onerror="this.closest('.poster').classList.add('noimg');this.remove()">
      </div>
      <div class="info">
        ${badges ? `<div class="badges">${badges}</div>` : ''}
        <h2>${h(m.title)}</h2>
        <p class="meta"><span class="fmt">IMAX</span> ${h(formats.join(' · '))}</p>
        <p class="stats"><span><b>${shows.length}</b> funciones</span><span><b>${days.size}</b> días</span></p>
        ${next ? `<p class="next-line">Próxima: <b>${h(dayLabel(next.date))} · ${h(next.time)}</b></p>` : ''}
        <a class="link" href="${h(m.movieUrl)}" target="_blank" rel="noopener">Ver en Showcase ↗</a>
      </div>
    </header>
    <div class="days">
      ${[...days]
        .map(([d, list]) => {
          const p = shortDay(d);
          const rel = relDay(d);
          return `<div class="day ${rel ? 'soon' : ''}">
            <div class="dhead"><span class="wd">${rel || p.wd}</span><span class="dn">${rel ? `${p.wd} ` : ''}${p.d} ${p.mon}</span></div>
            <div class="times">${list.map(timeChip).join('')}</div>
          </div>`;
        })
        .join('')}
    </div>
  </article>`;
}

function daysView(shows: StoredShowtime[]): string {
  const byDate = new Map<string, StoredShowtime[]>();
  for (const s of shows) byDate.set(s.date, [...(byDate.get(s.date) ?? []), s]);
  return `<div class="daygrid">${[...byDate]
    .map(([d, list]) => {
      const byMovie = new Map<number, StoredShowtime[]>();
      for (const s of list) byMovie.set(s.movieId, [...(byMovie.get(s.movieId) ?? []), s]);
      const rel = relDay(d);
      const p = shortDay(d);
      return `<section class="daycard ${rel ? 'soon' : ''}">
        <h3>${rel ? `<em>${rel}</em>` : ''}<span>${p.wd} ${p.d} ${p.mon}</span><small>${list.length} funciones</small></h3>
        ${[...byMovie]
          .map(
            ([id, ss]) => `<div class="drow">
              <img class="thumb" src="${h(posterOf(id))}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
              <div class="drow-main">
                <strong>${h(ss[0]!.title)}</strong>
                <div class="times">${ss.map(timeChip).join('')}</div>
              </div>
            </div>`,
          )
          .join('')}
      </section>`;
    })
    .join('')}</div>`;
}

function viewAlertas(): string {
  if (!history.length) return emptyBox('Sin alertas todavía', 'Acá vas a ver cada aviso enviado.');
  const icon: Record<string, string> = {
    NEW_MOVIE: '🎬',
    NEW_SHOWTIMES: '🆕',
    MONITOR_BROKEN: '⚠️',
    MONITOR_RECOVERED: '✅',
  };
  const label: Record<string, string> = {
    NEW_MOVIE: 'Película nueva',
    NEW_SHOWTIMES: 'Funciones nuevas',
    MONITOR_BROKEN: 'Monitor fallando',
    MONITOR_RECOVERED: 'Monitor recuperado',
  };
  return `<ul class="alerts">${[...history]
    .reverse()
    .map((e) => {
      const ch = Object.entries(e.channels)
        .filter(([, v]) => v !== 'skipped')
        .map(
          ([k, v]) =>
            `<span class="ch ${v}">${k === 'telegram' ? 'Telegram' : 'Mail'} ${v === 'ok' ? '✓' : '✗'}</span>`,
        )
        .join('');
      const first = e.showtimes?.[0];
      return `<li class="alert ${e.type.toLowerCase()}">
        <span class="aicon">${icon[e.type] ?? '•'}</span>
        <div>
          <strong>${h(label[e.type] ?? e.type)}${e.movie ? `: ${h(e.movie.title)}` : ''}</strong>
          <small>${h(ago(e.createdAt))} · ${new Date(e.createdAt).toLocaleString('es-AR')}</small>
          ${e.showtimes?.length ? `<p>${e.showtimes.length} función(es) · desde ${h(dayLabel(first!.date))} ${h(first!.time)}</p>` : ''}
          ${e.message ? `<p>${h(e.message)}</p>` : ''}
          <div class="chs">${ch}</div>
        </div>
      </li>`;
    })
    .join('')}</ul>`;
}

function needBox(available: number): string {
  const need = codesNeeded(prefs.seatCount);
  const ok = available >= need;
  return `<div class="need ${ok ? 'ok' : 'short'}">
    <label>Personas ${peopleSelect()}</label>
    <span>${need} código${need === 1 ? '' : 's'} 2x1 (cada uno cubre 2 entradas${prefs.seatCount % 2 ? '; la impar va a precio General' : ''})</span>
    <strong>${ok ? `✅ Tenés ${available}` : `⚠️ Te falta${need - available === 1 ? '' : 'n'} ${need - available}`}</strong>
  </div>`;
}

function viewCodigos(): string {
  const order: Record<string, number> = { soon: 0, ok: 1, expired: 2, used: 3 };
  const list = [...codes].sort(
    (a, b) =>
      order[codeStatus(a, prefs.expiryWarnDays)]! - order[codeStatus(b, prefs.expiryWarnDays)]! ||
      (a.expires || '9999').localeCompare(b.expires || '9999'),
  );
  const available = codes.filter((c) =>
    ['ok', 'soon'].includes(codeStatus(c, prefs.expiryWarnDays)),
  ).length;
  const opts = upcoming()
    .slice(0, 60)
    .map((s) => `<option value="${h(`${s.title} · ${dayLabel(s.date)} ${s.time}`)}"></option>`)
    .join('');
  const statusLabel = { used: 'Usado', expired: 'Vencido', soon: 'Vence pronto', ok: 'Disponible' };
  return `
  <div class="cols cols-codes">
  <div class="col">
  <section class="card">
    <h2>Códigos 2x1 <span class="count">${available} disponibles</span></h2>
    <p class="muted">🔒 Se guardan solo en este navegador (localStorage). No se suben a ningún lado.</p>
    ${needBox(available)}
    <form id="code-form" class="code-form">
      <input name="code" placeholder="Código" required autocomplete="off" autocapitalize="characters">
      <input name="source" placeholder="Origen (ej. +Showcase)" value="+Showcase">
      <label class="date"><span>Vence</span><input name="expires" type="date"></label>
      <button class="btn primary">Agregar</button>
    </form>
  </section>
  <div class="row-actions">
    <button class="btn ghost" data-action="export">Exportar copia</button>
    <label class="btn ghost">Importar<input type="file" accept="application/json" data-action="import" hidden></label>
  </div>
  </div>
  <datalist id="perf-options">${opts}</datalist>
  <ul class="codes col">
    ${
      list
        .map((c) => {
          const st = codeStatus(c, prefs.expiryWarnDays);
          return `<li class="code ${st}" data-id="${h(c.id)}">
        <button class="code-value" data-action="copy" title="Copiar">${h(c.code)}<span>📋</span></button>
        <div class="code-meta">
          <span class="pill ${st}">${statusLabel[st]}</span>
          ${c.source ? `<span>${h(c.source)}</span>` : ''}
          ${c.expires ? `<span>vence ${h(c.expires.split('-').reverse().join('/'))}</span>` : ''}
        </div>
        <div class="code-used">
          <label><input type="checkbox" data-action="used" ${c.used ? 'checked' : ''}> Usado</label>
          ${c.used ? `<input class="used-on" data-action="usedOn" list="perf-options" placeholder="¿En qué función?" value="${h(c.usedOn)}">` : ''}
          <button class="icon-btn" data-action="delete" title="Borrar">🗑</button>
        </div>
      </li>`;
        })
        .join('') || '<li class="empty-small">Todavía no cargaste códigos.</li>'
    }
  </ul>
  </div>`;
}

/** El userscript deja `imax.userscript` en localStorage cada vez que corre en la app. */
function userscriptInfo(): { version: string } | null {
  try {
    return JSON.parse(localStorage.getItem('imax.userscript') ?? 'null') as {
      version: string;
    } | null;
  } catch {
    return null;
  }
}

function viewUserscript(): string {
  const us = userscriptInfo();
  const n = prefs.seatCount;
  const k = codesNeeded(n);
  return `
  <section class="card">
    <h2>Compra rápida</h2>
    <div class="status-box ${us ? 'ok' : 'warn'}"><span class="dot"></span><div>
      <strong>${us ? `Userscript instalado (v${h(us.version)})` : 'Userscript no instalado'}</strong>
      <small>Al tocar un horario carga ${n} entrada${n === 1 ? '' : 's'}: ${k ? `${k} × 2x1 de +Showcase` : 'sin 2x1'}${n - 2 * k ? ` + ${n - 2 * k} General` : ''} (si faltan códigos, más General), aplica los códigos y te deja en la elección de butacas.</small>
    </div></div>
    <p class="muted">Las butacas y el pago los hacés vos. Los códigos usados quedan marcados (podés desmarcarlos si no compraste).</p>
    <ol class="muted">
      <li>Instalá <b>Tampermonkey</b> (compu), <b>Firefox</b> + Tampermonkey (Android) o la app <b>Userscripts</b> (iPhone, Safari).</li>
      <li>Abrí <a class="link" href="./imax-buyer.user.js" target="_blank" rel="noopener">imax-buyer.user.js</a> y aceptá instalar.</li>
      <li>Volvé a esta página: arriba tiene que decir "instalado".</li>
    </ol>
  </section>`;
}

function viewAjustes(): string {
  const st = monitorStatus();
  const lr = state?.lastRun;
  const notifPerm = 'Notification' in window ? Notification.permission : 'unsupported';
  return `
  <div class="cols">
  <section class="card">
    <h2>Estado del monitor</h2>
    <div class="status-box ${st.cls}"><span class="dot"></span><div><strong>${h(st.label)}</strong><small>${h(st.detail)}</small></div></div>
    <dl class="kv">
      <dt>Última corrida registrada</dt><dd>${lr ? `${h(ago(lr.at))} · ${lr.ok ? 'OK' : 'error'}` : '—'}</dd>
      <dt>Último cambio en la cartelera</dt><dd>${h(ago(state?.lastChangeAt))}</dd>
      <dt>Consultas al sitio</dt><dd>${lr ? `${lr.requests} en ${(lr.durationMs / 1000).toFixed(1)} s` : '—'}</dd>
      ${lr?.error ? `<dt>Error</dt><dd class="err">${h(lr.error)}</dd>` : ''}
      ${lr?.warnings?.length ? `<dt>Avisos</dt><dd>${lr.warnings.map(h).join('<br>')}</dd>` : ''}
    </dl>
    <p class="muted">El monitor chequea cada 5 min en GitHub Actions. Si no hay cambios, guarda un registro por hora.</p>
  </section>
  ${viewUserscript()}
  <form id="prefs" class="card prefs">
    <h2>Preferencias</h2>
    <fieldset>
      <legend>Butacas</legend>
      <label>Personas <input type="number" name="seatCount" min="1" max="10" value="${prefs.seatCount}"></label>
      <label>Ubicación <input name="seatPosition" value="${h(prefs.seatPosition)}"></label>
      <label>Filas preferidas <input name="seatRows" value="${h(prefs.seatRows)}"></label>
      <label class="switch"><input type="checkbox" name="showFull" ${prefs.showFull ? 'checked' : ''}><span>Mostrar también las funciones donde no entramos (marcadas LLENA)</span></label>
    </fieldset>
    <fieldset>
      <legend>Avisos en esta página</legend>
      <label class="switch"><input type="checkbox" name="autoOpen" ${prefs.autoOpen ? 'checked' : ''}><span>Abrir la función nueva automáticamente si la página está abierta</span></label>
      <label class="switch"><input type="checkbox" name="browserNotify" ${prefs.browserNotify ? 'checked' : ''}><span>Notificación del navegador</span></label>
      ${notifPerm === 'default' ? '<button type="button" class="btn ghost" data-action="ask-notif">Permitir notificaciones</button>' : ''}
      ${notifPerm === 'denied' ? '<p class="muted">Las notificaciones están bloqueadas en el navegador.</p>' : ''}
      <label>Marcar como NUEVO durante (horas) <input type="number" name="newHours" min="1" max="168" value="${prefs.newHours}"></label>
      <label>Recargar datos cada (segundos) <input type="number" name="refreshSeconds" min="20" max="600" value="${prefs.refreshSeconds}"></label>
      <label>Avisar códigos que vencen en (días) <input type="number" name="expiryWarnDays" min="1" max="60" value="${prefs.expiryWarnDays}"></label>
    </fieldset>
    <p class="muted">💡 Para que la apertura automática funcione, permití ventanas emergentes para este sitio.</p>
    <div class="row-actions">
      <button class="btn primary">Guardar</button>
      <button type="button" class="btn ghost" data-action="reset-prefs">Restaurar</button>
    </div>
  </form>
  </div>`;
}

const emptyBox = (title: string, sub: string) =>
  `<section class="empty"><div class="empty-ico">🍿</div><strong>${h(title)}</strong><p>${h(sub)}</p></section>`;
const skeleton = () =>
  `<div class="movies"><div class="skel"></div><div class="skel"></div><div class="skel"></div></div>`;

// ---------- render y eventos ----------
function currentTab(): Tab {
  const t = location.hash.slice(1) as Tab;
  return TABS.some((x) => x.id === t) ? t : 'cartelera';
}

function render() {
  const tab = currentTab();
  const views: Record<Tab, () => string> = {
    cartelera: viewCartelera,
    alertas: viewAlertas,
    codigos: viewCodigos,
    ajustes: viewAjustes,
  };
  const scroll = window.scrollY;
  // No re-renderizar mientras se escribe en un formulario
  const active = document.activeElement;
  if (active instanceof HTMLInputElement && app.contains(active) && active.type !== 'checkbox')
    return;
  app.innerHTML = `${header(tab)}<main class="view view-${tab}">${views[tab]()}</main>${nav(tab, 'bottom')}`;
  window.scrollTo(0, scroll);
}

function updateCode(id: string, patch: Partial<Code>) {
  codes = codes.map((c) => (c.id === id ? { ...c, ...patch } : c));
  saveCodes(codes);
}

app.addEventListener('click', (ev) => {
  const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-action],[data-goto]');
  if (!el) return;
  if (el.dataset.goto) {
    location.hash = el.dataset.goto;
    return;
  }
  const id = el.closest<HTMLElement>('[data-id]')?.dataset.id ?? '';
  switch (el.dataset.action) {
    case 'copy': {
      const c = codes.find((x) => x.id === id);
      if (c) void copy(c.code);
      break;
    }
    case 'delete':
      if (confirm('¿Borrar este código?')) {
        codes = codes.filter((c) => c.id !== id);
        saveCodes(codes);
        render();
      }
      break;
    case 'toggle-full':
      prefs = { ...prefs, showFull: !prefs.showFull };
      savePrefs(prefs);
      render();
      break;
    case 'people-inc':
    case 'people-dec': {
      const n = prefs.seatCount + (el.dataset.action === 'people-inc' ? 1 : -1);
      prefs = { ...prefs, seatCount: Math.min(10, Math.max(1, n)) };
      savePrefs(prefs);
      render();
      break;
    }
    case 'view':
      prefs = { ...prefs, cartView: el.dataset.view === 'days' ? 'days' : 'movies' };
      savePrefs(prefs);
      render();
      break;
    case 'dismiss-banner':
      freshAlerts = [];
      render();
      break;
    case 'export': {
      const blob = new Blob([JSON.stringify(codes, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `codigos-2x1-${baTodayIso()}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      break;
    }
    case 'ask-notif':
      void Notification.requestPermission().then(render);
      break;
    case 'reset-prefs':
      prefs = { ...DEFAULT_PREFS };
      savePrefs(prefs);
      render();
      toast('Preferencias restauradas');
      break;
  }
});

app.addEventListener('change', (ev) => {
  const el = ev.target as HTMLInputElement;
  const id = el.closest<HTMLElement>('[data-id]')?.dataset.id ?? '';
  if (el.dataset.action === 'people') {
    prefs = { ...prefs, seatCount: Number(el.value) || 2 };
    savePrefs(prefs);
    render();
  } else if (el.dataset.action === 'used') {
    updateCode(id, { used: el.checked, usedOn: el.checked ? '' : '' });
    render();
    if (el.checked)
      app.querySelector<HTMLInputElement>(`[data-id="${CSS.escape(id)}"] .used-on`)?.focus();
  } else if (el.dataset.action === 'usedOn') {
    updateCode(id, { usedOn: el.value.trim() });
    toast('Guardado');
  } else if (el.dataset.action === 'import' && el.files?.[0]) {
    void el.files[0].text().then((txt) => {
      try {
        const arr = JSON.parse(txt) as Code[];
        if (!Array.isArray(arr)) throw new Error();
        const known = new Set(codes.map((c) => c.code));
        const added = arr
          .filter((c) => c?.code && !known.has(c.code))
          .map((c) => ({ ...c, id: newId() }));
        codes = [...codes, ...added];
        saveCodes(codes);
        toast(`${added.length} código(s) importados`);
        render();
      } catch {
        toast('Archivo inválido');
      }
    });
  }
});

app.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const form = ev.target as HTMLFormElement;
  const data = new FormData(form);
  if (form.id === 'code-form') {
    const code = String(data.get('code') ?? '').trim();
    if (!code) return;
    if (codes.some((c) => c.code === code)) return toast('Ese código ya está cargado');
    codes.push({
      id: newId(),
      code,
      source: String(data.get('source') ?? '').trim(),
      expires: String(data.get('expires') ?? ''),
      used: false,
      usedOn: '',
      createdAt: new Date().toISOString(),
    });
    saveCodes(codes);
    (document.activeElement as HTMLElement | null)?.blur();
    render();
    toast('Código agregado');
  } else if (form.id === 'prefs') {
    const num = (k: string, d: number) => Number(data.get(k)) || d;
    prefs = {
      ...prefs,
      seatCount: num('seatCount', 2),
      seatPosition: String(data.get('seatPosition') || DEFAULT_PREFS.seatPosition),
      seatRows: String(data.get('seatRows') || DEFAULT_PREFS.seatRows),
      newHours: num('newHours', 24),
      autoOpen: data.get('autoOpen') === 'on',
      browserNotify: data.get('browserNotify') === 'on',
      refreshSeconds: Math.max(20, num('refreshSeconds', 60)),
      expiryWarnDays: num('expiryWarnDays', 7),
      showFull: data.get('showFull') === 'on',
    };
    savePrefs(prefs);
    (document.activeElement as HTMLElement | null)?.blur();
    render();
    toast('Preferencias guardadas');
  }
});

window.addEventListener('hashchange', () => {
  (document.activeElement as HTMLElement | null)?.blur();
  window.scrollTo(0, 0);
  render();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void refresh();
});

render();
void refresh();
