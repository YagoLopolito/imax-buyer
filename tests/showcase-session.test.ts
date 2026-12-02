import { describe, expect, it } from 'vitest';
import {
  credentialsFromEnv,
  priceFormForOneTicket,
  SeatsError,
  ShowcaseSession,
} from '../src/seats/showcase.ts';
import { fixture, noSleep } from './helpers.ts';

const BASE = 'https://entradas.todoshowcase.com/showcase/';
const SHOW = `${BASE}pelicula.aspx?filmid=6323&perf=575723&cinema=18&date=2026-12-03&show=87740A`;
const CREDS = { user: 'usuario-prueba', pass: 'clave-prueba' };

interface Call {
  method: string;
  url: string;
  cookie: string;
  body: URLSearchParams;
}

/** Sitio de entradas falso (nunca le pega al real): login → precio → butacas. */
function fakeTicketSite(opts: { password?: string; dropSessionAtPrice?: boolean } = {}) {
  const calls: Call[] = [];
  let session = '';
  const redirect = (to: string, cookie?: string) =>
    new Response(null, {
      status: 302,
      headers: [['location', to], ...(cookie ? [['set-cookie', cookie] as [string, string]] : [])],
    });
  const html = (s: string) => new Response(s, { headers: { 'content-type': 'text/html' } });

  const f = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const cookie = headers.get('cookie') ?? '';
    const call: Call = {
      method: init?.method ?? 'GET',
      url: url.href,
      cookie,
      body: new URLSearchParams(String(init?.body ?? '')),
    };
    calls.push(call);
    expect(init?.redirect).toBe('manual');
    expect(headers.get('user-agent')).toMatch(/imax-buyer/);
    const logged = session !== '' && cookie.includes(`ASP.NET_SessionId=${session}`);
    const page = url.pathname.split('/').pop();

    if (page === 'pelicula.aspx')
      return logged
        ? redirect('entradas.aspx')
        : redirect('ingresar.aspx', 'ASP.NET_SessionId=anon; path=/; HttpOnly');
    if (page === 'ingresar.aspx' && call.method === 'GET')
      return html(fixture('showcase-ingresar.html'));
    if (page === 'ingresar.aspx' && call.method === 'POST') {
      const ok =
        call.body.get('ctl00$Contenido$txtIdOrMail') === CREDS.user &&
        call.body.get('ctl00$Contenido$txtpass') === (opts.password ?? CREDS.pass) &&
        call.body.get('__EVENTTARGET') === 'ctl00$Contenido$btnGet';
      if (!ok) return html(fixture('showcase-ingresar.html'));
      session = 'logueado';
      return redirect(SHOW, `ASP.NET_SessionId=${session}; path=/; HttpOnly`);
    }
    if (page === 'entradas.aspx' && call.method === 'GET')
      return logged ? html(fixture('showcase-entradas.html')) : redirect('ingresar.aspx');
    if (page === 'entradas.aspx' && call.method === 'POST') {
      if (!logged || opts.dropSessionAtPrice) return redirect('ingresar.aspx');
      if (call.body.get('__EVENTTARGET') !== 'ctl00$Contenido$btnContinue')
        return html(fixture('showcase-entradas.html'));
      return redirect('butacas.aspx');
    }
    if (page === 'butacas.aspx')
      return logged ? html(fixture('showcase-butacas-575723.html')) : redirect('ingresar.aspx');
    return new Response('not found', { status: 404 });
  };
  return Object.assign(f as typeof fetch, { calls });
}

const session = (fetchImpl: typeof fetch) =>
  new ShowcaseSession(CREDS, {
    userAgent: 'imax-buyer/test',
    timeoutMs: 1000,
    delayMs: 0,
    fetchImpl,
    sleep: noSleep,
  });

describe('ShowcaseSession', () => {
  it('login → General × 1 → mapa de butacas', async () => {
    const site = fakeTicketSite();
    const html = await session(site).seatMapHtml(SHOW);
    expect(html).toContain('ctl00_Contenido_tblMap');

    const login = site.calls.find((c) => c.method === 'POST' && c.url.endsWith('ingresar.aspx'))!;
    expect(login.body.get('__VIEWSTATE')).toBeTruthy();

    const price = site.calls.find((c) => c.method === 'POST' && c.url.endsWith('entradas.aspx'))!;
    const qty = [...price.body].filter(([k]) => k.endsWith('Quantity'));
    expect(qty.filter(([, v]) => v !== '0')).toEqual([
      ['ctl00$Contenido$gridPrices$ctl03$cboTickQuantity', '1'],
    ]);
    // nunca promos ni códigos 2x1
    expect([...price.body].some(([k, v]) => /Prom|Super/.test(k) && v !== '0')).toBe(false);
    expect(price.body.get('__EVENTTARGET')).toBe('ctl00$Contenido$btnContinue');
    expect(price.cookie).toContain('ASP.NET_SessionId=logueado');
  });

  it('reutiliza la sesión: la segunda función no vuelve a loguear', async () => {
    const site = fakeTicketSite();
    const s = session(site);
    await s.seatMapHtml(SHOW);
    const before = site.calls.length;
    await s.seatMapHtml(SHOW);
    const second = site.calls.slice(before);
    expect(second.some((c) => c.url.includes('ingresar.aspx'))).toBe(false);
    expect(s.requests).toBe(site.calls.length);
  });

  it('contraseña mala → error de login (auth)', async () => {
    const err = await session(fakeTicketSite({ password: 'otra' }))
      .seatMapHtml(SHOW)
      .catch((e) => e);
    expect(err).toBeInstanceOf(SeatsError);
    expect(err.kind).toBe('auth');
    expect(err.message).not.toContain(CREDS.pass);
  });

  it('se pierde la sesión en el paso de precio → auth', async () => {
    const err = await session(fakeTicketSite({ dropSessionAtPrice: true }))
      .seatMapHtml(SHOW)
      .catch((e) => e);
    expect(err.kind).toBe('auth');
  });

  it('HTTP 500 → error http sin exponer la query', async () => {
    const f = (async () => new Response('x', { status: 500 })) as typeof fetch;
    const err = await session(f)
      .seatMapHtml(SHOW)
      .catch((e) => e);
    expect(err.kind).toBe('http');
    expect(err.message).not.toContain('perf=');
  });
});

describe('priceFormForOneTicket', () => {
  it('busca "General" por texto aunque cambie el orden de la grilla', () => {
    const swapped = fixture('showcase-entradas.html')
      .replace('>Jub/Men<', '>TMP<')
      .replace('>General<', '>Jub/Men<')
      .replace('>TMP<', '>General<');
    const { fields } = priceFormForOneTicket(swapped);
    expect(fields['ctl00$Contenido$gridPrices$ctl02$cboTickQuantity']).toBe('1');
    expect(fields['ctl00$Contenido$gridPrices$ctl03$cboTickQuantity']).toBe('0');
  });

  it('miércoles: sin "General" usa "Descuento Miércoles" (nunca Jub/Men ni promos)', () => {
    const html = fixture('showcase-entradas.html').replace('>General<', '>Descuento Miércoles<');
    const { fields, ticket } = priceFormForOneTicket(html);
    expect(ticket).toBe('Descuento Miércoles');
    expect(fields['ctl00$Contenido$gridPrices$ctl03$cboTickQuantity']).toBe('1');
    expect(fields['ctl00$Contenido$gridPrices$ctl02$cboTickQuantity']).toBe('0');
    expect(
      Object.entries(fields).filter(([k, v]) => /Quantity$/.test(k) && v !== '0'),
    ).toHaveLength(1);
  });

  it('sólo Jub/Men → error de flujo', () => {
    const html = fixture('showcase-entradas.html').replace('>General<', '>Menores<');
    expect(() => priceFormForOneTicket(html)).toThrow(/General/);
  });

  it('CONTINUAR como submit (por si cambia) → manda name/value', () => {
    const html = fixture('showcase-entradas.html').replace(
      'type="button" name="ctl00$Contenido$btnContinue"',
      'type="submit" name="ctl00$Contenido$btnContinue"',
    );
    const { fields } = priceFormForOneTicket(html);
    expect(fields['ctl00$Contenido$btnContinue']).toBe('CONTINUAR');
    expect(fields.__EVENTTARGET).toBeUndefined();
  });
});

describe('credentialsFromEnv', () => {
  it('necesita usuario y contraseña', () => {
    expect(credentialsFromEnv({})).toBeNull();
    expect(credentialsFromEnv({ SHOWCASE_USER: 'a' })).toBeNull();
    expect(credentialsFromEnv({ SHOWCASE_USER: ' a ', SHOWCASE_PASS: 'b' })).toEqual({
      user: 'a',
      pass: 'b',
    });
  });
});
