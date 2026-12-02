# imax-buyer

Monitor de la cartelera **IMAX de Showcase Norcenter** (todoshowcase.com). Avisa por **Telegram** y **mail** apenas sale a la venta una función IMAX, con link directo a la función, butacas sugeridas y recordatorio del 2x1.

> La app **no compra**: login, pago, aplicar el 2x1 y captchas se hacen siempre a mano.

Reglas del proyecto: [CLAUDE.md](CLAUDE.md) · Cómo funciona el sitio: [docs/site-notes.md](docs/site-notes.md) · Decisiones: [docs/decisiones.md](docs/decisiones.md)

## Cómo funciona

```
GitHub Actions (cada 5 min)
  └─ npm run check
       1. GET api.voyalcine.net/films                  → todas las películas activas
       2. GET www.todoshowcase.com                     → pósters + "ANTICIPADA" (chequeo cruzado)
       3. GET api.voyalcine.net/films/{id}/tree/3250   → funciones IMAX Norcenter (una por película)
       4. diff contra data/state.json                  → NEW_MOVIE / NEW_SHOWTIMES / MONITOR_BROKEN
       5. Telegram + mail                              → un aviso por evento (dedupe)
       6. commit de data/state.json y data/history.json
  └─ deploy-ui → UI estática (lee data/*.json)
```

| Evento              | Cuándo                                                                          |
| ------------------- | ------------------------------------------------------------------------------- |
| `NEW_MOVIE`         | Una película que no estaba en la cartelera IMAX aparece con funciones           |
| `NEW_SHOWTIMES`     | Funciones nuevas (nunca vistas) de una película que ya estaba                   |
| `MONITOR_BROKEN`    | 2 corridas seguidas con error (sitio caído, API cambió, etc.). Se avisa una vez |
| `MONITOR_RECOVERED` | El monitor volvió a funcionar                                                   |

- La primera corrida registra la cartelera actual **sin avisar** (`monitor.notifyOnFirstRun`).
- Si un aviso no se pudo mandar por ningún canal, queda en `pending` y se reintenta en la próxima corrida.
- El estado se commitea sólo si algo cambió, o una vez por hora como "latido" (`monitor.heartbeatMinutes`).

## Comandos

```bash
npm install
npm run check              # una corrida real (notifica y guarda estado)
npm run check -- --dry-run # muestra los eventos sin notificar ni guardar nada
npm run check -- --test-notify # manda un aviso de prueba por los canales habilitados
npm run watch              # loop local cada monitor.watchIntervalMinutes (plan B a Actions)
npm test                   # tests sobre fixtures reales (no le pegan al sitio)
npm run lint && npm run typecheck
npm run web:dev            # UI en http://localhost:5173
npm run web:build          # UI estática en web/dist
```

> Ojo: si corrés `npm run check` (sin `--dry-run`) localmente, modificás `data/state.json`. No lo commitees desde tu rama: el estado lo maneja el workflow en `main`.

## Configuración

### 1. Bot de Telegram

1. En Telegram, hablale a **@BotFather** → `/newbot` → elegí nombre → te da el **token** (`123456:ABC...`).
2. Creá un grupo con Yago y Herni y **agregá el bot** al grupo.
3. Mandá cualquier mensaje en el grupo y abrí `https://api.telegram.org/bot<TOKEN>/getUpdates`: buscá `"chat":{"id":-100...}` → ese es el **chat id** (número negativo).
4. Probalo local: copiá `.env.example` a `.env`, completá `TELEGRAM_BOT_TOKEN` y `TELEGRAM_CHAT_ID`.

### 2. Mail (opcional)

Por SMTP. Dos opciones simples:

| Proveedor | SMTP_HOST         | SMTP_PORT | SMTP_USER | SMTP_PASS                                                             |
| --------- | ----------------- | --------- | --------- | --------------------------------------------------------------------- |
| Gmail     | `smtp.gmail.com`  | `465`     | tu mail   | [contraseña de aplicación](https://myaccount.google.com/apppasswords) |
| Resend    | `smtp.resend.com` | `465`     | `resend`  | API key de Resend (requiere dominio verificado)                       |

`MAIL_TO` = destinatarios separados por coma. Después activá `notify.email.enabled` en `config.json`.

### 3. Secretos de GitHub

Repo → _Settings → Secrets and variables → Actions_, o con `gh`:

```bash
gh secret set TELEGRAM_BOT_TOKEN
gh secret set TELEGRAM_CHAT_ID
# mail (opcional)
gh secret set SMTP_HOST; gh secret set SMTP_PORT; gh secret set SMTP_USER
gh secret set SMTP_PASS; gh secret set MAIL_FROM; gh secret set MAIL_TO
# UI (opcional): link que va en los avisos
gh variable set UI_URL --body "https://..."
```

Probalo con _Actions → check → Run workflow_ (podés tildar `dry_run`).

### 4. `config.json`

| Campo                              | Qué hace                                                    |
| ---------------------------------- | ----------------------------------------------------------- |
| `cinema.houseId` / `cinemaId`      | IMAX Norcenter = house `3250`, cine `18` (ver site-notes)   |
| `monitor.requestDelayMs`           | Pausa entre requests al sitio (default 300 ms)              |
| `monitor.maxRetries`               | Reintentos con backoff ante 429/5xx                         |
| `monitor.brokenAfterFailures`      | Corridas fallidas seguidas antes de `MONITOR_BROKEN`        |
| `monitor.watchIntervalMinutes`     | Intervalo de `npm run watch`                                |
| `monitor.heartbeatMinutes`         | Cada cuánto se commitea el estado aunque no cambie nada     |
| `notify.telegram` / `notify.email` | `enabled` y `events` (qué tipos de evento manda cada canal) |
| `seats`                            | Preferencia de butacas que va en los avisos                 |
| `ui.url`                           | Link a la UI en los avisos (o variable `UI_URL`)            |

### 5. UI

GitHub Pages **no está disponible** en repos privados con el plan Free, así que la UI se publica en **Vercel** con el workflow `deploy-ui.yml`: proyecto `imax-buyer` del team **Wasca Games**, que se crea solo en el primer deploy. Para activarlo, creá un token en https://vercel.com/account/tokens con acceso a Wasca Games y cargalo con `gh secret set VERCEL_TOKEN`. Team y proyecto se pueden cambiar con las variables de Actions `VERCEL_SCOPE` y `VERCEL_PROJECT`. Ver [docs/decisiones.md](docs/decisiones.md).

La UI muestra: cartelera IMAX con pósters, badge **NUEVO**, funciones por día (cada horario es el link directo de compra), butacas sugeridas, historial de alertas, estado del monitor, **códigos 2x1** y preferencias.

- **Códigos 2x1**: se guardan **sólo en el localStorage** de tu navegador (nunca en el repo ni en el sitio publicado). Un toque copia el código; se marcan como usados (y en qué función) y avisa los que vencen pronto. Hay exportar/importar para pasarlos de un dispositivo a otro.
- **Abrir la función nueva automáticamente**: opción en Ajustes. Funciona sólo con la página abierta y si el navegador permite ventanas emergentes para el sitio; si no, aparece un banner con botón "Comprar".

## Butacas

El mapa de la sala **sólo se ve logueado** en Showcase, así que no se calcula ocupación ni butacas libres reales: los avisos y la UI muestran la preferencia configurada (por defecto 2 juntas, centro). `src/seats` ya tiene el algoritmo de "mejores N contiguas cerca del centro" por si en el futuro hay un mapa público.

## Limitaciones y plan B

- El `schedule` de GitHub Actions es "cada 5 min como mínimo" y en horas pico se atrasa varios minutos.
- **Minutos de Actions**: en repos privados del plan Free hay 2.000 min/mes y cada corrida se cobra como 1 minuto → cada 5 min son ~8.600 min/mes. Ver opciones en [docs/decisiones.md](docs/decisiones.md).
- Plan B si 5 min no alcanza o se acaban los minutos: `npm run watch` en una PC/VPS siempre prendida (con `.env`), o un cron externo que dispare `workflow_dispatch`.
- GitHub desactiva los `schedule` tras 60 días sin actividad en el repo; los commits de estado (latido horario) lo mantienen activo.

## Trabajo en equipo

`main` protegida, ramas `feat/...` con PR que revisa el otro, commits chicos en español (`feat:`, `fix:`, `test:`). Antes de tocar el scraping, actualizar `docs/site-notes.md`.

**Prohibido**: automatizar compra/login/pago, resolver captchas, commitear secretos o códigos.
