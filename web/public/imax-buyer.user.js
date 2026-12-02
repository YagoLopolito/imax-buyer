// ==UserScript==
// @name         IMAX Buyer · compra rápida
// @namespace    https://imax-buyer.vercel.app/
// @version      1.1.0
// @description  Desde la app IMAX Buyer: carga las entradas (2x1 de +Showcase + General) según la cantidad de personas, aplica los códigos y te deja en la elección de butacas. Las butacas y el pago los hacés vos.
// @match        https://imax-buyer.vercel.app/*
// @match        https://entradas.todoshowcase.com/showcase/*
// @run-at       document-start
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM.deleteValue
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @downloadURL  https://imax-buyer.vercel.app/imax-buyer.user.js
// @updateURL    https://imax-buyer.vercel.app/imax-buyer.user.js
// ==/UserScript==

/*
 * Qué hace (y qué NO):
 * - En la app: al tocar una función (links "#comprar=…"), guarda cuántos van y qué códigos 2x1 usar
 *   (de los guardados en la app, sin usar y sin vencer) y abre la función en Showcase.
 * - En Showcase, paso "Selección de Precio": pone floor(N/2) × "+Showcase 2X1 IMAX" (cada uno son
 *   2 entradas) y el resto en General (o la entrada común del día). Si faltan códigos, más General.
 * - Paso "Redención de promociones": completa los códigos y sigue.
 * - Se DETIENE en el mapa de butacas. Nunca elige butacas, nunca avanza al pago, nunca guarda tarjetas.
 * - Sólo actúa si la compra empezó desde la app en los últimos 20 minutos. "Cancelar" lo frena.
 * - Los códigos sólo viven en este navegador (localStorage de la app + almacenamiento del userscript).
 */
(function () {
  'use strict';

  const VERSION = '1.1.0';
  const INTENT_TTL_MS = 20 * 60 * 1000;
  const MAX_TICKETS = 10; // tope del sitio por transacción
  const MAX_ACTIONS = 25; // freno ante loops (cada cambio de cantidad recarga la página)
  const TICKET_HOST = 'entradas.todoshowcase.com';
  const K = { intent: 'imax.intent', applied: 'imax.applied' };

  // ---------- lógica pura (testeada en tests/userscript.test.ts) ----------

  /** Códigos usables: sin usar, sin vencer; primero los que vencen antes. */
  function pickCodes(codes, people, today) {
    const need = Math.min(5, Math.floor(Math.max(0, people) / 2));
    return (Array.isArray(codes) ? codes : [])
      .filter((c) => c && c.code && !c.used && (!c.expires || c.expires >= today))
      .sort((a, b) => (a.expires || '9999').localeCompare(b.expires || '9999'))
      .slice(0, need)
      .map((c) => ({ id: c.id, code: String(c.code).trim() }));
  }

  /**
   * Cantidades a poner en el paso de precio.
   * rows: [{ name, label, kind: 'tick'|'prom'|'super', max }]
   * Devuelve { values: {name: n}, promos, general, generalLabel } o { error }.
   */
  function planPrice(rows, people, codesAvailable) {
    const n = Math.max(1, Math.min(MAX_TICKETS, Math.floor(people) || 1));
    const ticks = rows.filter((r) => r.kind === 'tick');
    const general =
      ticks.find((r) => /\bGeneral\b/i.test(r.label)) ||
      ticks.find((r) => !/jub|men|niñ/i.test(r.label));
    const promo = rows.find((r) => r.kind === 'prom' && /showcase\s*2\s*x\s*1/i.test(r.label));
    let promos = promo ? Math.min(Math.floor(n / 2), codesAvailable, promo.max) : 0;
    let gen = n - promos * 2;
    if (gen > 0 && !general) {
      if (!promo) return { error: 'No encontré la entrada General en el paso de precio.' };
      return { error: 'No hay entrada General para completar (¿faltan códigos 2x1?).' };
    }
    if (general && gen > general.max) return { error: `Máximo ${general.max} entradas General.` };
    const values = {};
    for (const r of rows) values[r.name] = 0;
    if (promo && promos) values[promo.name] = promos;
    if (general && gen) values[general.name] = gen;
    return { values, promos, general: gen, generalLabel: general ? general.label : '' };
  }

  if (typeof module === 'object' && module && module.exports) {
    module.exports = { pickCodes, planPrice };
    return;
  }

  // ---------- almacenamiento (GM.* async en iOS/Firefox, GM_* sync en Tampermonkey) ----------
  const store = {
    async get(k) {
      if (typeof GM !== 'undefined' && GM.getValue) return GM.getValue(k, null);
      return typeof GM_getValue === 'function' ? GM_getValue(k, null) : null;
    },
    async set(k, v) {
      if (typeof GM !== 'undefined' && GM.setValue) return GM.setValue(k, v);
      if (typeof GM_setValue === 'function') GM_setValue(k, v);
    },
    async del(k) {
      if (typeof GM !== 'undefined' && GM.deleteValue) return GM.deleteValue(k);
      if (typeof GM_deleteValue === 'function') GM_deleteValue(k);
    },
  };
  const readLS = (k, fallback) => {
    try {
      const raw = localStorage.getItem(k);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  };
  const todayBA = () => new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10); // Argentina, UTC-3

  if (location.hostname === TICKET_HOST) void ticketSite();
  else void appSite();

  // ---------- en la app ----------
  async function appSite() {
    localStorage.setItem('imax.userscript', JSON.stringify({ version: VERSION, at: Date.now() }));

    // Códigos que se aplicaron en Showcase → marcarlos usados (se pueden desmarcar en la app).
    const applied = await store.get(K.applied);
    if (Array.isArray(applied) && applied.length) {
      const codes = readLS('imax.codes.v1', []);
      for (const a of applied)
        for (const c of codes)
          if (a.ids.includes(c.id) && !c.used) {
            c.used = true;
            c.usedOn = a.label;
          }
      localStorage.setItem('imax.codes.v1', JSON.stringify(codes));
      await store.del(K.applied);
    }

    const m = /^#comprar=(.+)$/.exec(location.hash);
    if (!m) return;
    let url;
    try {
      url = new URL(decodeURIComponent(m[1]));
    } catch {
      return;
    }
    if (url.protocol !== 'https:' || url.hostname !== TICKET_HOST) return;
    const prefs = readLS('imax.prefs.v1', {});
    const people = Math.max(1, Math.min(MAX_TICKETS, Number(prefs.seatCount) || 2));
    const codes = pickCodes(readLS('imax.codes.v1', []), people, todayBA());
    await store.set(K.intent, {
      people,
      codes,
      perf: url.searchParams.get('perf') || '',
      label: url.searchParams.get('date') || '',
      at: Date.now(),
      step: 'price',
      actions: 0,
    });
    document.documentElement.dataset.imaxIntent = 'ok';
    location.replace(url.href);
  }

  // ---------- en Showcase ----------
  /*
   * El sitio usa UpdatePanel (ASP.NET AJAX): cambiar una cantidad, y a veces CONTINUAR, hace un
   * postback parcial que reemplaza el bloque SIN recargar la página. Por eso se sigue en la misma
   * página: después de cada acción se espera a que el control se reemplace y se vuelve a mirar.
   */
  async function ticketSite() {
    if (document.readyState === 'loading')
      await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
    for (let i = 0; i < MAX_ACTIONS; i++) {
      const acted = await step();
      if (!acted) return;
      await waitReplaced(acted.el, acted.timeoutMs);
    }
  }

  /** Espera a que el elemento salga del DOM (postback parcial) o se cumpla el tiempo. */
  function waitReplaced(el, timeoutMs) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (!el.isConnected || Date.now() - t0 > timeoutMs) {
          clearInterval(iv);
          setTimeout(resolve, 400); // que termine de pintar el bloque nuevo
        }
      }, 150);
    });
  }

  /** Un paso sobre la página actual. Devuelve el control a vigilar si hizo algo en esta página. */
  async function step() {
    const intent = await store.get(K.intent);
    if (!intent) return null;
    if (Date.now() - intent.at > INTENT_TTL_MS) return store.del(K.intent);

    const stop = async (msg, kind) => {
      await store.del(K.intent);
      banner(msg, kind || 'error');
    };
    const save = () => store.set(K.intent, intent);
    if (++intent.actions > MAX_ACTIONS) return stop('Frené: demasiados pasos. Seguí a mano.');

    const priceSelects = [...document.querySelectorAll('select[name$="Quantity"]')];
    const voucherInputs = [
      ...document.querySelectorAll('input[type="text"][name*="gridVouchers"][name$="Codigo"]'),
    ];
    const seatMap = document.getElementById('ctl00_Contenido_tblMap');
    const continueBtn = document.querySelector('input[name$="btnContinue"]');

    if (seatMap) {
      if (intent.step === 'codes-sent' && intent.codes.length) {
        const applied = (await store.get(K.applied)) || [];
        applied.push({
          ids: intent.codes.map((c) => c.id),
          label: `Aplicado ${new Date().toLocaleString('es-AR')}${intent.label ? ' · función del ' + intent.label : ''}`,
        });
        await store.set(K.applied, applied);
      }
      const p = intent.plan || {};
      return stop(
        `Listo: ${describe(p.promos || 0, p.general || 0)}. Elegí las butacas y pagá vos.`,
        'ok',
      );
    }

    if (voucherInputs.length) {
      if (intent.step === 'codes-sent')
        return stop('Showcase no aceptó algún código 2x1. Revisalo en esta página.');
      if (intent.step !== 'codes') return stop('Llegué a la página de códigos sin esperarla.');
      if (voucherInputs.length > intent.codes.length)
        return stop(`Showcase pide ${voucherInputs.length} códigos y hay ${intent.codes.length}.`);
      voucherInputs.forEach((inp, i) => {
        inp.value = intent.codes[i].code;
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
      });
      intent.codes = intent.codes.slice(0, voucherInputs.length);
      intent.step = 'codes-sent';
      await save();
      banner('Cargando los códigos 2x1…', 'info');
      if (!continueBtn) return stop('No encontré CONTINUAR.');
      continueBtn.click();
      // Si el sitio rechaza el código, vuelve a esta página (o la actualiza) y se avisa.
      return { el: voucherInputs[0], timeoutMs: 15000 };
    }

    if (priceSelects.length && document.querySelector('select[name$="cboTickQuantity"]')) {
      if (intent.step !== 'price')
        return stop('No avanzó del paso de precio: revisá y tocá CONTINUAR vos.');
      const rows = priceSelects.map((s) => ({
        el: s,
        name: s.name,
        label: (s.closest('tr')?.querySelector('td')?.textContent || '').trim(),
        kind: /cboPromQuantity$/.test(s.name)
          ? 'prom'
          : /cboTickQuantity$/.test(s.name)
            ? 'tick'
            : 'super',
        max: Math.max(...[...s.options].map((o) => Number(o.value) || 0)),
      }));
      const plan = planPrice(rows, intent.people, intent.codes.length);
      if (plan.error) return stop(plan.error);
      intent.plan = { promos: plan.promos, general: plan.general };
      const next = rows.find((r) => Number(r.el.value) !== plan.values[r.name]);
      if (next) {
        // Cada cambio hace un postback parcial; después se sigue con la próxima fila.
        await save();
        banner(`Cargando ${describe(plan.promos, plan.general)}…`, 'info');
        next.el.value = String(plan.values[next.name]);
        next.el.dispatchEvent(new Event('change', { bubbles: true }));
        return { el: next.el, timeoutMs: 8000 };
      }
      intent.codes = intent.codes.slice(0, plan.promos);
      intent.step = plan.promos ? 'codes' : 'seats';
      await save();
      banner(`Cargando ${describe(plan.promos, plan.general)}…`, 'info');
      if (!continueBtn) return stop('No encontré CONTINUAR.');
      continueBtn.click();
      return { el: continueBtn, timeoutMs: 15000 };
    }

    if (document.querySelector('input[name$="txtpass"]')) {
      intent.actions--; // el login no cuenta
      await save();
      banner('Iniciá sesión y sigo yo hasta las butacas.', 'info', false);
      return null;
    }
    await save();
    return null;
  }

  function describe(promos, general) {
    const parts = [];
    if (promos) parts.push(`${promos} × 2x1 (${promos * 2} entradas)`);
    if (general) parts.push(`${general} General`);
    return parts.join(' + ') || '0 entradas';
  }

  function banner(text, kind, withCancel = kind === 'info') {
    const colors = { ok: '#1f7a3a', info: '#1e3a8a', error: '#9a1c1c' };
    let el = document.getElementById('imax-buyer-banner');
    if (!el) {
      el = document.createElement('div');
      el.id = 'imax-buyer-banner';
      el.style.cssText =
        'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483647;padding:12px 14px;border-radius:12px;' +
        'color:#fff;font:600 15px/1.35 system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.35);display:flex;gap:10px;align-items:center';
      document.body.appendChild(el);
    }
    el.style.background = colors[kind] || colors.info;
    el.textContent = '🎟️ IMAX Buyer: ' + text + ' ';
    const close = document.createElement('button');
    close.textContent = withCancel ? 'Cancelar' : '✕';
    close.style.cssText =
      'margin-left:auto;background:rgba(255,255,255,.2);color:#fff;border:0;border-radius:8px;padding:6px 10px;font:inherit';
    close.onclick = async () => {
      if (withCancel) await store.del(K.intent);
      el.remove();
    };
    el.appendChild(close);
  }
})();
