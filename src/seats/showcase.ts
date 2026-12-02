/**
 * Cliente de sesión de entradas.todoshowcase.com (ASP.NET WebForms), SÓLO para leer el mapa de butacas.
 *
 * Flujo (ver docs/site-notes.md):
 *   URL de la función → (si no hay sesión) ingresar.aspx → login → vuelve a la función
 *   → entradas.aspx ("Selección de Precio") → 1 entrada común (General) → CONTINUAR → butacas.aspx (mapa).
 *
 * Nunca elige butacas, nunca usa promos ni códigos 2x1 y nunca avanza al pago.
 */
import * as cheerio from 'cheerio';
import { sleep as realSleep } from '../monitor/http.ts';

export interface Credentials {
  user: string;
  pass: string;
}

export function credentialsFromEnv(env: NodeJS.ProcessEnv = process.env): Credentials | null {
  const user = env.SHOWCASE_USER?.trim();
  const pass = env.SHOWCASE_PASS;
  return user && pass ? { user, pass } : null;
}

export type SeatsErrorKind = 'auth' | 'flow' | 'http';

export class SeatsError extends Error {
  constructor(
    message: string,
    readonly kind: SeatsErrorKind,
  ) {
    super(message);
  }
}

export interface SessionOptions {
  userAgent: string;
  timeoutMs: number;
  /** Pausa antes de cada request. */
  delayMs: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface Page {
  url: string;
  html: string;
}

const LOGIN_USER = 'ctl00$Contenido$txtIdOrMail';
const LOGIN_PASS = 'ctl00$Contenido$txtpass';
const LOGIN_BUTTON = 'ctl00$Contenido$btnGet';
export const SEAT_MAP_SELECTOR = '#ctl00_Contenido_tblMap';

const isLoginPage = (p: Page) => /ingresar\.aspx/i.test(p.url) || p.html.includes(LOGIN_PASS);
const isPricePage = (html: string) => /cboTickQuantity/.test(html);
const isSeatPage = (html: string) => html.includes('ctl00_Contenido_tblMap');

/** Campos de un form WebForms tal como los mandaría el navegador (sin botones submit). */
export function formFields(html: string): { action: string; fields: Record<string, string> } {
  const $ = cheerio.load(html);
  const form = $('form').first();
  if (!form.length) throw new SeatsError('La página no tiene formulario', 'flow');
  const fields: Record<string, string> = {};
  form.find('input[name]').each((_, el) => {
    const i = $(el);
    const type = (i.attr('type') ?? 'text').toLowerCase();
    if (['submit', 'image', 'button', 'reset', 'file'].includes(type)) return;
    if ((type === 'checkbox' || type === 'radio') && i.attr('checked') === undefined) return;
    fields[i.attr('name')!] = i.attr('value') ?? '';
  });
  form.find('select[name]').each((_, el) => {
    const s = $(el);
    const opt = s.find('option[selected]').first().length
      ? s.find('option[selected]').first()
      : s.find('option').first();
    fields[s.attr('name')!] = opt.attr('value') ?? opt.text();
  });
  return { action: form.attr('action') ?? '', fields };
}

/**
 * Del paso "Selección de Precio": deja todo en 0 salvo 1 entrada común.
 * - Se usa "General"; si no existe (ej. los miércoles es "Descuento Miércoles"), la primera
 *   entrada de la grilla de precios que no sea Jub/Men. Nunca promos (2x1) ni prepagos.
 * - Los nombres `ctl0N` dependen del orden de la grilla, por eso se busca la fila por texto.
 * - CONTINUAR es un `__doPostBack` (type="button"); si fuera submit, se manda su name/value.
 */
export function priceFormForOneTicket(html: string): {
  action: string;
  fields: Record<string, string>;
  ticket: string;
} {
  const $ = cheerio.load(html);
  const { action, fields } = formFields(html);
  const tickets: { name: string; label: string }[] = [];
  $('select[name]').each((_, el) => {
    const name = $(el).attr('name')!;
    if (!/Quantity$/.test(name)) return;
    fields[name] = '0';
    if (/cboTickQuantity$/.test(name))
      tickets.push({ name, label: $(el).closest('tr').find('td').first().text().trim() });
  });
  const pick =
    tickets.find((t) => /\bGeneral\b/i.test(t.label)) ??
    tickets.find((t) => !/jub|men|niñ/i.test(t.label));
  if (!pick)
    throw new SeatsError('No encontré una entrada común (General) en el paso de precio', 'flow');
  fields[pick.name] = '1';

  const btn = $('input[name$="btnContinue"]').first();
  if (!btn.length)
    throw new SeatsError('No encontré el botón CONTINUAR en el paso de precio', 'flow');
  const btnName = btn.attr('name')!;
  if ((btn.attr('type') ?? '').toLowerCase() === 'submit') {
    fields[btnName] = btn.attr('value') ?? 'CONTINUAR';
  } else {
    fields.__EVENTTARGET = btnName;
    fields.__EVENTARGUMENT = '';
  }
  return { action, fields, ticket: pick.label };
}

export class ShowcaseSession {
  private cookies = new Map<string, string>();
  private loggedIn = false;
  /** Requests hechas (para el registro de la corrida). */
  requests = 0;

  constructor(
    private readonly creds: Credentials,
    private readonly opts: SessionOptions,
  ) {}

  /** HTML de `butacas.aspx` para la función (URL de compra directa). */
  async seatMapHtml(showtimeUrl: string): Promise<string> {
    let page = await this.request(showtimeUrl);
    if (isLoginPage(page)) {
      page = await this.login(page);
      // Después del login el sitio vuelve a la función; si no, se pide de nuevo.
      if (!isPricePage(page.html) && !isSeatPage(page.html)) page = await this.request(showtimeUrl);
      if (isLoginPage(page)) throw new SeatsError('La sesión no quedó iniciada', 'auth');
    }
    if (isSeatPage(page.html)) return page.html;
    if (!isPricePage(page.html))
      throw new SeatsError(`Página inesperada antes del precio: ${pathOf(page.url)}`, 'flow');

    const { action, fields } = priceFormForOneTicket(page.html);
    const seats = await this.request(new URL(action, page.url).href, fields);
    if (isLoginPage(seats)) {
      this.loggedIn = false;
      throw new SeatsError('Se perdió la sesión en el paso de precio', 'auth');
    }
    if (!isSeatPage(seats.html))
      throw new SeatsError(`No llegó al mapa de butacas (${pathOf(seats.url)})`, 'flow');
    return seats.html;
  }

  private async login(loginPage: Page): Promise<Page> {
    this.loggedIn = false; // sin sesión o vencida: se vuelve a entrar
    const { action, fields } = formFields(loginPage.html);
    if (!(LOGIN_USER in fields) || !(LOGIN_PASS in fields))
      throw new SeatsError('Cambió el formulario de login', 'flow');
    fields[LOGIN_USER] = this.creds.user;
    fields[LOGIN_PASS] = this.creds.pass;
    fields.__EVENTTARGET = LOGIN_BUTTON;
    fields.__EVENTARGUMENT = '';
    const after = await this.request(new URL(action || loginPage.url, loginPage.url).href, fields);
    if (isLoginPage(after))
      throw new SeatsError('Login rechazado (revisar SHOWCASE_USER / SHOWCASE_PASS)', 'auth');
    this.loggedIn = true;
    return after;
  }

  /** GET/POST con cookies propias y redirects manuales (para guardar cookies de cada salto). */
  private async request(url: string, form?: Record<string, string>): Promise<Page> {
    const doFetch = this.opts.fetchImpl ?? fetch;
    const wait = this.opts.sleep ?? realSleep;
    let method = form ? 'POST' : 'GET';
    let body: string | undefined = form ? new URLSearchParams(form).toString() : undefined;
    let current = url;
    for (let hop = 0; hop < 8; hop++) {
      await wait(this.opts.delayMs);
      this.requests++;
      let res: Response;
      try {
        res = await doFetch(current, {
          method,
          redirect: 'manual',
          headers: {
            'User-Agent': this.opts.userAgent,
            Accept: 'text/html',
            ...(this.cookies.size ? { Cookie: this.cookieHeader() } : {}),
            ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
          },
          body,
          signal: AbortSignal.timeout(this.opts.timeoutMs),
        });
      } catch (err) {
        throw new SeatsError(
          `Error de red en ${pathOf(current)}: ${(err as Error).message}`,
          'http',
        );
      }
      this.storeCookies(res);
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) throw new SeatsError(`Redirect sin destino en ${pathOf(current)}`, 'http');
        current = new URL(loc, current).href;
        method = 'GET';
        body = undefined;
        continue;
      }
      if (!res.ok) throw new SeatsError(`HTTP ${res.status} en ${pathOf(current)}`, 'http');
      return { url: current, html: await res.text() };
    }
    throw new SeatsError('Demasiados redirects', 'http');
  }

  private storeCookies(res: Response) {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const eq = pair!.indexOf('=');
      if (eq > 0) this.cookies.set(pair!.slice(0, eq).trim(), pair!.slice(eq + 1).trim());
    }
  }

  private cookieHeader() {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }
}

/** Sólo el path (sin query) para logs: no exponer parámetros. */
function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return '?';
  }
}
