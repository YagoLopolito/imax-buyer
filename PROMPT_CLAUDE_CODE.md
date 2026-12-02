Leé el CLAUDE.md de esta carpeta: son las reglas del proyecto y tienen prioridad.

Objetivo: crear el repo privado "imax-buyer" y la primera versión funcional: monitor en GitHub Actions + notificaciones Telegram/mail + UI en GitHub Pages, solo para IMAX de Showcase Norcenter.

Fase 0 — Investigación (mostrame los resultados antes de seguir)

- Con Playwright, analizá todoshowcase.com: cómo se elige Norcenter, cómo se identifican las funciones IMAX, qué endpoints JSON usa el sitio (mirá las requests de red), cómo es la URL directa de compra de una función y si el mapa de butacas/ocupación se ve sin login.
- Documentalo en docs/site-notes.md y guardá fixtures en tests/fixtures/.

Fase 1 — Base

- git init, Node LTS + TypeScript, ESLint/Prettier, Vitest, .gitignore, .env.example, README en español con la configuración (bot de Telegram, secretos de GitHub, mail).
- Crear el repo privado con `gh repo create` y agregar a Herni (usuario de GitHub: 0xherni) como colaborador.

Fase 2 — Monitor

- monitor → parser → diff (NEW_MOVIE, NEW_SHOWTIMES, MONITOR_BROKEN) con tests.
- Estado en data/state.json; `npm run check`, `npm run check -- --dry-run`, `npm run watch` (loop local).
- .github/workflows/check.yml: cron cada 5 min + workflow_dispatch, ejecuta check y commitea el estado si cambió.

Fase 3 — Notificaciones

- Telegram (bot a grupo) y mail, configurables por canal y tipo de evento en config.json. Mensaje con link directo y butacas sugeridas.

Fase 4 — Butacas

- Si el mapa es público: ocupación % y mejores N butacas contiguas cerca del centro (configurable). Si no, omitir y documentar.

Fase 5 — UI (GitHub Pages)

- Vite + TS, mobile first, modo oscuro, linda: cartelera IMAX con pósters, badge NUEVO, funciones por día, ocupación, butacas sugeridas, historial de alertas, estado del monitor, panel de códigos 2x1 (+Showcase) en localStorage (copiar con un clic, marcar usado, vencimientos) y preferencias.
- Opción configurable: abrir la función nueva automáticamente si la página está abierta.
- Workflow pages.yml. Si Pages no está disponible en repo privado con nuestro plan, avisame y proponé Vercel.

Cierre

- Corré los tests y un check real, y contame qué detectó, qué quedó pendiente y los próximos pasos.

No automatices compra, pago, login ni captchas. No commitees secretos ni códigos. Si algo del sitio no es claro, preguntame.
