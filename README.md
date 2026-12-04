# imax-buyer

Monitor de la cartelera **IMAX de Showcase Norcenter** (todoshowcase.com). Avisa por **Telegram** y **mail** apenas sale a la venta una función IMAX, con link directo a la función, butacas sugeridas y recordatorio del 2x1.

> La app **no compra**: elegir butacas, pagar y los captchas se hacen siempre a mano. El único login automático es el del monitor para **leer** el mapa de butacas (ver [Butacas](#butacas)). Con el [userscript de compra rápida](#compra-rápida-userscript), tu navegador carga las entradas y aplica tus códigos 2x1 hasta la elección de butacas.

## Cómo funciona

```
GitHub Actions (loop cada 5 min)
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
- Las películas **silenciadas** desde Telegram no generan `NEW_MOVIE` / `NEW_SHOWTIMES` (ver [Silenciar películas](#silenciar-películas)).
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

#### Silenciar películas

Cada aviso de funciones trae el botón **🔕 No me interesa (no avisar más)**: a partir de ahí no llegan más avisos de esa película (por ningún canal) y el monitor deja de mirar su mapa de butacas. En la UI aparece con el badge **🔕 SILENCIADA**.

| Comando        | Qué hace                                                         |
| -------------- | ---------------------------------------------------------------- |
| `/silenciar`   | Lista la cartelera IMAX con un botón por película para silenciar |
| `/silenciadas` | Lista las silenciadas con un botón 🔔 para volver a avisar       |
| `/ayuda`       | Muestra los comandos                                             |

- No hay webhook: el monitor lee botones y comandos (`getUpdates`) al **principio de cada vuelta**, así que la respuesta tarda hasta ~5 min.
- Las funciones de una película silenciada se siguen registrando: al reactivarla sólo avisa las funciones que salgan **después**.
- Sólo se aceptan botones y comandos del chat `TELEGRAM_CHAT_ID`. Lo silenciado queda en `data/state.json` (`muted`).
- En grupos, si el bot tiene _privacy mode_, escribí el comando como `/silenciar@TuBot` (o elegilo del menú). Para que aparezca el menú: @BotFather → `/setcommands` → `silenciar - No avisar más una película` / `silenciadas - Ver y reactivar silenciadas`.
- Si el bot tiene un webhook configurado, `getUpdates` falla (los avisos siguen andando): borrarlo con `https://api.telegram.org/bot<TOKEN>/deleteWebhook`. Ojo: abrir `getUpdates` en el navegador (paso 3) no afecta.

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
# butacas: cuenta de Showcase sólo para leer el mapa de la sala
gh secret set SHOWCASE_USER; gh secret set SHOWCASE_PASS
# UI (opcional): link que va en los avisos
gh variable set UI_URL --body "https://..."
```

Probalo con _Actions → check → Run workflow_ (podés tildar `dry_run`).

### 4. `config.json`

| Campo                              | Qué hace                                                    |
| ---------------------------------- | ----------------------------------------------------------- |
| `cinema.houseId` / `cinemaId`      | IMAX Norcenter = house `3250`, cine `18`                    |
| `monitor.requestDelayMs`           | Pausa entre requests al sitio (default 300 ms)              |
| `monitor.maxRetries`               | Reintentos con backoff ante 429/5xx                         |
| `monitor.brokenAfterFailures`      | Corridas fallidas seguidas antes de `MONITOR_BROKEN`        |
| `monitor.watchIntervalMinutes`     | Intervalo de `npm run watch`                                |
| `monitor.heartbeatMinutes`         | Cada cuánto se commitea el estado aunque no cambie nada     |
| `notify.telegram` / `notify.email` | `enabled` y `events` (qué tipos de evento manda cada canal) |
| `seats.count`                      | Butacas juntas que necesitamos (default 2)                  |
| `seats.skipFrontRows`              | Filas de adelante que no sirven (default 5 = A–E)           |
| `seats.skipSideSeats`              | Butacas de cada punta de la fila que no sirven (default 3)  |
| `seats.check.enabled`              | Leer el mapa de butacas (necesita `SHOWCASE_USER/PASS`)     |
| `seats.check.maxPerRun`            | Tope de mapas por corrida (~4 requests c/u, default 15)     |
| `seats.check.refreshMinutes`       | Cada cuánto se vuelve a mirar una función (default 120)     |
| `ui.url`                           | Link a la UI en los avisos (o variable `UI_URL`)            |

### 5. UI

La UI se publica en **Vercel** (https://imax-buyer.vercel.app) con el workflow `deploy-ui.yml`: proyecto `imax-buyer`, que se crea solo en el primer deploy. Para activarlo, creá un token en https://vercel.com/account/tokens con acceso a tu team de Vercel y cargalo con `gh secret set VERCEL_TOKEN`. El team de Vercel va en el secret `VERCEL_SCOPE` (secret y no variable, para que no aparezca en los logs públicos); el proyecto se puede cambiar con la variable `VERCEL_PROJECT`.

Ojo con el límite de Vercel Free (100 deploys/día): el proyecto **no** debe estar conectado al repo por Git (lo bloquea `vercel.json`; si alguien lo conecta, cada commit del estado buildea la raíz del repo y la página da 404). El loop republica la UI sólo cuando cambia la cartelera o cada `DEPLOY_EVERY_MIN` (30) minutos.

La UI muestra: cartelera IMAX con pósters, badge **NUEVO**, funciones por día (cada horario es el link directo de compra), butacas sugeridas, historial de alertas, estado del monitor, **códigos 2x1** y preferencias.

- **Códigos 2x1**: se guardan **sólo en el localStorage** de tu navegador (nunca en el repo ni en el sitio publicado). Un toque copia el código; se marcan como usados (y en qué función) y avisa los que vencen pronto. Hay exportar/importar para pasarlos de un dispositivo a otro.
- **Abrir la función nueva automáticamente**: opción en Ajustes. Funciona sólo con la página abierta y si el navegador permite ventanas emergentes para el sitio; si no, aparece un banner con botón "Comprar".

## Compra rápida (userscript)

`web/public/imax-buyer.user.js` se publica con la UI (`<app>/imax-buyer.user.js`). Se instala en Tampermonkey (compu), Firefox + Tampermonkey (Android) o la app Userscripts (iPhone/Safari). Instrucciones en la app → Ajustes → Compra rápida.

- Los horarios de la app y los botones de Telegram apuntan a `<app>#comprar=<función>` (`src/buy-link.ts`). La app redirige enseguida a Showcase; si el userscript está, antes anota **cuántos van** (Personas de la app) y **qué códigos usar** (sin usar, sin vencer, primero los que vencen antes).
- En "Selección de Precio" pone `floor(N/2)` × **+Showcase 2X1 IMAX** (cada uno = 2 entradas) y el resto en **General** (o la entrada común del día). Si faltan códigos, más General. Nunca otras promos ni prepagos.
- En "Redención de promociones" completa los códigos y sigue. Si Showcase rechaza uno, frena y avisa.
- **Se detiene en el mapa de butacas**: las butacas y el pago, siempre a mano. Sólo actúa si la compra empezó desde la app en los últimos 20 min; el cartel tiene "Cancelar".
- Los códigos aplicados quedan marcados como usados en la app (desmarcalos si al final no compraste). Nunca salen del navegador.

## Butacas

El mapa de la sala **sólo se ve logueado** en Showcase. Con `SHOWCASE_USER` / `SHOWCASE_PASS` el monitor inicia sesión, elige **"General" × 1**, lee `butacas.aspx` y se va: nunca elige butacas, nunca usa promos ni códigos 2x1 y nunca llega al pago.

- **Función llena** = no quedan `seats.count` (2) butacas libres juntas fuera de las primeras `seats.skipFrontRows` (5) filas, o sea desde la F (la A no se vende), y sin contar las `seats.skipSideSeats` (3) butacas de cada punta de la fila (los costados). Un pasillo corta la contigüidad.
- Las llenas **no se notifican** (el aviso dice cuántas se omitieron) y en la UI se marcan **LLENA** u ocultan (Ajustes / botón en la cartelera).
- Los avisos y la UI muestran el % de ocupación de cada función y las mejores butacas libres juntas (centro, entre la mitad y 2/3 de la sala).
- Cada corrida mira primero las funciones nuevas y después refresca las demás, con tope (`seats.check`). Si el login falla o no se puede leer el mapa, **se avisa igual** marcado "sin ver butacas" y queda el aviso en el estado del monitor.
- Usar una cuenta propia: Showcase podría bloquearla si ve muchos logins.

## Limitaciones y plan B

- El `schedule` de GitHub no es confiable (con `*/5` no llegó a dispararse nunca). Por eso `check.yml` corre en **modo loop**: una corrida chequea cada 5 min durante ~5h40m y al terminar se relanza sola (`workflow_dispatch` con `GITHUB_TOKEN`). El `schedule` horario sólo reinicia la cadena si se corta.
- Para arrancar la cadena (o si se cortó): Actions → check → Run workflow (con "Quedarse corriendo" tildado), o `gh workflow run check.yml --ref main`. Para frenarla: cancelar la corrida en curso (no se relanza si se cancela a mano).
- Mientras hay un loop corriendo, una corrida manual (dry-run / prueba de avisos) queda en espera hasta que termine: para probar ya, cancelar el loop y relanzarlo después.
- El repo es **público** para tener minutos de Actions ilimitados. Nunca commitear secretos ni códigos.
- Plan B: `npm run watch` en una PC/VPS siempre prendida (con `.env`), o un cron externo que dispare `workflow_dispatch`.
- GitHub desactiva los `schedule` tras 60 días sin actividad en el repo; los commits de estado (latido horario) lo mantienen activo.

## Trabajo en equipo

`main` protegida, ramas `feat/...` con PR que revisa el otro, commits chicos en español (`feat:`, `fix:`, `test:`). Antes de tocar el scraping, actualizar las notas internas del sitio (no están en el repo).

**Prohibido**: automatizar la elección de butacas o el pago, guardar tarjetas, que el monitor (server) use promos o códigos 2x1, login fuera de la lectura de butacas, resolver captchas, commitear secretos o códigos. Aplicar los 2x1 sólo lo hace el userscript, en el navegador de cada uno y desde una compra empezada en la app.
