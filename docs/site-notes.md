# Notas del sitio — todoshowcase.com

Investigación inicial: 2026-12-01 (Playwright + curl, User-Agent `imax-buyer-research/0.1 (personal monitor)`).
Actualizar este archivo **antes** de cambiar el scraping.

## Hosts involucrados

| Host                        | Qué es                                                        | Notas                                                                                                                     |
| --------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `www.todoshowcase.com`      | Sitio institucional + cartelera (HTML server-side, PHP)       | Detrás de Cloudflare, `Cache-Control: no-store` (dinámico). Sin anti-bot visible. Sin robots.txt real (devuelve la home). |
| `entradas.todoshowcase.com` | Venta de entradas (ASP.NET WebForms, "Voy al Cine")           | `/showcase/pelicula?filmid=…&house_id=…`                                                                                  |
| `api.voyalcine.net`         | API JSON pública que consume la página de entradas (Kestrel)  | Sin auth, sin CORS restrictivo visible, sin headers de cache. robots.txt → 404.                                           |
| `static.voyalcine.net`      | Pósters: `https://static.voyalcine.net/Uploads/i{filmId}.jpg` | A veces con sufijo (ej. `i6079b.jpg`); tomar la URL de la home cuando esté.                                               |

## Cómo se identifica IMAX Norcenter

- En la home, el selector de complejos tiene `IMAX THEATRE (Norcenter)` → bloque `#cartelera_cine_40219`.
- En los links de compra, **`house_id=3250` = IMAX Theatre (Norcenter)**.
  Otros: 3200, 3202, 3204, 3206, 3208, 3210, 3220 son los demás complejos (Norcenter 2D/3D es otro house).
- En la API, dentro de cada día, el cine IMAX aparece como:
  `{ "id": 18, "name": "IMAX Theatre (Norcenter)", "ewaveId": 3204, ... }`
  → **`cinema.id === 18`** es el identificador estable a usar (el `ewaveId` 3204 no coincide con el house_id de la URL; no usarlo).
- `formatDescription` observado: `IMAX-Subtitulado`. Puede aparecer `IMAX-Castellano`, `IMAX 3D-…`: se aceptan todos los que contengan `IMAX`.

## Endpoints JSON (preferidos)

### `GET https://api.voyalcine.net/films`

Lista de todas las películas activas (todas las cadenas/complejos, ~31 ítems, ~4.5 KB).

```json
[
  {
    "id": 6323,
    "name": "Las nuevas desventuras de Cliff Booth",
    "ewaveCode": "",
    "dB_Active": true,
    "formatDescription": "Sin Formato"
  }
]
```

No indica formato ni complejo → sirve sólo para descubrir `filmId`s.

### `GET https://api.voyalcine.net/films/{filmId}/tree/3250`

Árbol de funciones de esa película **filtrado al house 3250 (IMAX Norcenter)**. Si la película no tiene IMAX → `days: {}`.

```json
{
  "id": 6323,
  "name": "Las nuevas desventuras de Cliff Booth",
  "days": {
    "2026-12-02": [
      {
        "id": 18,
        "name": "IMAX Theatre (Norcenter)",
        "ewaveId": 3204,
        "formats": [
          {
            "formatDescription": "IMAX-Subtitulado",
            "showId": "87740A",
            "performances": [{ "performanceId": 574719, "showTime": "16:30" }]
          }
        ]
      }
    ]
  }
}
```

- Claves de `days` = fecha `YYYY-MM-DD` (fecha "de cartelera").
- `showTime` puede venir como `"N 00:30"` = **trasnoche**: la fecha real es el día siguiente (lógica copiada de `pelicula.js`).
- Si una película está en la API con funciones IMAX, **está a la venta** (el sitio sólo muestra días con funciones; las de preventa aparecen con tag "ANTICIPADA" en la home y también vienen acá).

Endpoints probados que **no** existen: `/`, `/swagger`, `/houses/3250`, `/films/house/3250` (404).

## URL directa de compra de una función

Construida en `templates/vac/js/pelicula.js` (`SelectPerformance`):

```
https://entradas.todoshowcase.com/showcase/pelicula.aspx?filmid={filmId}&perf={performanceId}&cinema={cinema.id}&date={díaDeCartelera}&show={showId}
```

Ej: `…/pelicula.aspx?filmid=6323&perf=574719&cinema=18&date=2026-12-02&show=87740A`

- Sin sesión: 302 → `entradas.aspx` → 302 → **`ingresar.aspx` (login con DNI/email + contraseña)**.
- Pendiente de verificar a mano (con login real): si después del login vuelve a la función elegida. Fallback seguro para el aviso: link a la película `…/showcase/pelicula?filmid={id}&house_id=3250`.

## Mapa de butacas / ocupación

**Requiere login** (la URL de la función redirige a `ingresar.aspx` antes de mostrar la sala).
Según las reglas del proyecto → **Fase 4 se omite**: no se calcula ocupación ni butacas libres; sólo se muestra la preferencia configurada (centro, N juntas).

## Fuente secundaria: HTML de la home

`https://www.todoshowcase.com/` (~165 KB). Bloque `<div id="cartelera_cine_40219">` con un `.boxfilm` por película IMAX:

- link `pelicula?filmid=XXXX&house_id=3250`, póster `img[src]`, título en `.titulo-pelicula h2 a`,
- tags: `.estreno2 p` = `ANTICIPADA` (preventa), `.tresd p` = `IMAX`.

Uso previsto: (a) obtener la URL del póster y el flag ANTICIPADA, (b) fallback / chequeo cruzado si la API cambia.

## Estrategia de monitoreo propuesta (por corrida)

1. `GET /films` (1 request) → lista de IDs.
2. `GET /films/{id}/tree/3250` para cada ID (~30 requests), **secuencial con ~300 ms entre requests** → ~10 s por corrida, ~6 req/min promedio con cron de 5 min.
3. `GET` home (1 request) → pósters + ANTICIPADA + chequeo cruzado (película IMAX en la home pero sin funciones en API → warning).
4. Backoff exponencial ante 429/5xx; si falla la estructura → `MONITOR_BROKEN`.

Optimización opcional: consultar `tree/3250` sólo para películas de la home IMAX + IDs nuevos de `/films`, y hacer barrido completo cada N corridas.

## Otros

- `www.todoshowcase.com/cron/data.js`: sólo precios por complejo (no sirve para funciones).
- Precio IMAX: no figura en la API; se ve recién en el checkout (con login).

## Fixtures (`tests/fixtures/`)

| Archivo                                         | Contenido                      |
| ----------------------------------------------- | ------------------------------ |
| `api-films.json`                                | `/films` real                  |
| `api-tree-{6323,6362,6363,6079,6291}-3250.json` | árboles IMAX reales            |
| `api-tree-6360-3250-empty.json`                 | película sin IMAX (`days: {}`) |
| `home-imax-block.html`                          | bloque `#cartelera_cine_40219` |
| `home-full.html`                                | home completa                  |
