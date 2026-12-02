# Decisiones

## 2026-12-01 — Fuente de datos: barrido completo de la API

`api.voyalcine.net` no tiene un endpoint "todas las funciones IMAX". Por corrida: `/films` + home + `tree/3250` por cada película (~33 requests secuenciales, 300 ms entre cada una, ~30 s). Se eligió el barrido completo (y no sólo las películas que la home marca como IMAX) para no depender de que la home se actualice antes que la API. Ver `site-notes.md`.

## 2026-12-01 — Butacas: sin mapa

El mapa de la sala requiere login → no se calcula ocupación (regla de CLAUDE.md). Sólo se muestra la preferencia.

## 2026-12-01 — UI: Vercel

`POST /repos/.../pages` devolvió _"Your current plan does not support GitHub Pages for this repository"_ (422). Propuesta: Vercel con deploy desde Actions (`deploy-ui.yml`, `vercel deploy web/dist --prod`). Destino: team **Wasca Games**, proyecto `imax-buyer`. La conexión de Vercel de Claude no tiene permiso para crear proyectos (403), así que el workflow hace `vercel link --yes --project imax-buyer` (crea el proyecto si no existe) y después `deploy --prod`. Sólo requiere el secret `VERCEL_TOKEN`.

Por qué deploy desde Actions y no la integración Git de Vercel: los commits de estado los hace el bot de Actions y en el plan Hobby Vercel puede no construir commits de otros autores en repos privados.

## 2026-12-01 — Minutos de GitHub Actions → repo público

**Decisión:** el repo pasó a **público** y el cron sigue cada 5 min. Se revisó el historial antes del cambio: sin secretos, tokens ni datos personales. Se mantiene Vercel para la UI (ya andando) aunque ahora Pages también sería gratis.

Contexto de la decisión:

Repo privado + plan Free = 2.000 min/mes. Cada job se redondea a 1 min → cron cada 5 min ≈ 8.640 min/mes (+ deploys de la UI). No entra.

Opciones:

1. **Hacer el repo público** (recomendada): Actions sin límite de minutos y GitHub Pages gratis (no hace falta Vercel). En el repo no hay secretos (van en GitHub Secrets) ni códigos (localStorage). Lo que queda público: el código, la cartelera (que ya es pública) y el historial de avisos. Con repo público la UI puede leer `data/*.json` directo de `raw.githubusercontent.com` (`VITE_DATA_URL`) sin redeploy por cada cambio.
2. Privado con cron cada ~25-30 min (pierde la ventaja de "primeros").
3. Privado + runner self-hosted en una PC siempre prendida (minutos gratis).
4. Privado, `npm run watch` en PC/VPS como monitor principal y Actions como respaldo espaciado.
