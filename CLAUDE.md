# CLAUDE.md — Imax Buyer

## Qué es

App de Yago y Herni que vigila la cartelera **IMAX de Showcase Norcenter** (todoshowcase.com) y les avisa **lo antes posible** cuando sale a la venta una función IMAX, para comprar primeros con códigos 2x1 de la app +Showcase.

## Reglas de alcance

- **Solo IMAX de Showcase Norcenter** (2D y 3D si existiera). Se ignora cualquier otro complejo o formato.
- **Todas las películas**, sin watchlist. Se avisa por:
  - `NEW_MOVIE`: película nueva con funciones IMAX a la venta.
  - `NEW_SHOWTIMES`: funciones/fechas IMAX nuevas de una película que ya estaba.
- **La app NO compra.** Avisa, deja el link directo a la función y sugiere butacas. Login, pago, aplicar el 2x1 y captchas: siempre a mano. Nunca guardar tarjetas, contraseñas ni automatizar el checkout.
- **Respetar el sitio**: User-Agent honesto, sin saltear anti-bot, backoff ante errores/429, sin requests innecesarias.
- **Dedupe**: un mismo evento se notifica una sola vez.
- Si el parser falla o el sitio cambia → evento `MONITOR_BROKEN` notificado (nunca fallar en silencio).

## Arquitectura (GitHub, repo público)

- El repo es **público** desde 2026-12-01 (minutos de Actions ilimitados para el cron cada 5 min; ver docs/decisiones.md). Todo lo que se commitea es público.

- **Monitor = GitHub Actions** con `schedule` cada 5 min (el mínimo de GitHub; puede atrasarse unos minutos) + `workflow_dispatch` manual.
  - Corre `npm run check`: fetch → parse → diff → notify → commit del estado.
  - Estado en `data/state.json` versionado en el repo (el workflow lo commitea).
  - Si en algún momento 5 min no alcanza: plan B documentado (cron externo que dispare `workflow_dispatch`, o un VPS/PC con `npm run watch`).
- **UI = Vercel** (sitio estático, Vite + TypeScript), proyecto `imax-buyer` del team Wasca Games → https://imax-buyer.vercel.app. Lee `data/state.json` y `data/history.json` generados por el monitor.
  - La página publicada **no puede contener secretos ni códigos 2x1**.

## Notificaciones (todo configurable en `config.json`)

- **Telegram** (bot → grupo de Yago y Herni). Canal principal.
- **Mail** (ej. Resend/SMTP) a los dos.
- Cada canal se activa/desactiva y se puede filtrar por tipo de evento.
- Mensaje: película, formato, fechas/horas, link directo de compra, butacas sugeridas, recordatorio del 2x1.
- "Abrir la página automáticamente": desde la nube no se puede abrir el navegador; se resuelve con el link en Telegram y con la UI web (si está abierta, puede abrir la función nueva sola — opción configurable).

## Butacas

- Preferencia por defecto: **centro de la sala**, configurable (filas preferidas, cantidad de butacas juntas, por defecto 2).
- Si se puede leer el mapa de butacas de forma pública (sin login), calcular las mejores butacas libres contiguas según cercanía al centro y mostrar % de ocupación. Si requiere login, se omite y solo se muestra la preferencia.

## Códigos 2x1 (+Showcase)

- Se gestionan en la UI y se guardan en **localStorage del navegador** de cada uno (nunca en el repo ni en la UI publicada).
- Campos: código, origen, vencimiento, usado sí/no, usado en qué función.
- La UI copia el código al portapapeles con un clic y avisa de códigos por vencer.

## UI (linda)

- Cartelera IMAX con pósters, funciones por día, badge "NUEVO", ocupación y butacas sugeridas.
- Historial de alertas, estado del monitor (última corrida OK/error), panel de códigos 2x1, configuración de preferencias.
- Mobile first (se usa desde el celular al llegar el aviso), modo oscuro, en español.

## Stack

- Node LTS + TypeScript, Playwright (investigación/fallback de scraping; preferir los endpoints JSON del sitio), Vitest, Vite para la UI.
- Secretos (token de Telegram, chat id, credenciales de mail) en **GitHub Secrets** y `.env` local; `.env.example` siempre al día.

## Estructura

```
src/monitor/   fetch de cartelera (api.ts, scraper.ts)
src/parser/    normaliza a {movieId,title,format,cinema,date,time,url,onSale}
src/diff/      eventos NEW_MOVIE / NEW_SHOWTIMES
src/seats/     ocupación y sugerencia de butacas
src/notify/    telegram.ts, email.ts
web/           UI (Vite) → Vercel
data/          state.json, history.json
tests/         unitarios + fixtures reales
docs/          site-notes.md, decisiones
.github/workflows/  check.yml (cron), deploy-ui.yml (Vercel), ci.yml (PRs)
```

## Cómo trabajamos (Yago + Herni, cada uno con Claude Code)

- `main` protegida; trabajo en ramas `feat/...` y PRs que revisa el otro.
- Commits chicos, en español, convencionales (`feat:`, `fix:`, `test:`).
- Todo parser/diff con tests sobre fixtures; los tests no le pegan al sitio real.
- Modo `--dry-run` que muestra los eventos sin notificar.
- Antes de cambiar el scraping, actualizar `docs/site-notes.md`.
- Prohibido: automatizar compra/login/pago, resolver captchas, commitear secretos o códigos.
