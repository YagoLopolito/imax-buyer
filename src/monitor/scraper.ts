import * as cheerio from 'cheerio';

export const HOME_URL = 'https://www.todoshowcase.com/';
/** Bloque de la home con la cartelera de "IMAX THEATRE (Norcenter)". */
export const IMAX_BLOCK_SELECTOR = '#cartelera_cine_40219';

export interface HomeImaxMovie {
  movieId: number;
  title: string;
  poster: string;
  presale: boolean;
}

/**
 * Lee el bloque IMAX de la home: pósters, títulos y tag ANTICIPADA.
 * Devuelve null si el bloque no existe (posible cambio del sitio).
 */
export function parseHomeImax(html: string): HomeImaxMovie[] | null {
  const $ = cheerio.load(html);
  const block = $(IMAX_BLOCK_SELECTOR);
  if (block.length === 0) return null;
  const out: HomeImaxMovie[] = [];
  block.find('.boxfilm').each((_, el) => {
    const box = $(el);
    const href = box.find('a[href*="filmid="]').first().attr('href') ?? '';
    const id = Number(/filmid=(\d+)/.exec(href)?.[1]);
    if (!Number.isInteger(id) || id <= 0) return;
    const tags = box
      .find('.tag-container p')
      .map((__, p) => $(p).text().trim().toUpperCase())
      .get();
    out.push({
      movieId: id,
      title: box.find('.titulo-pelicula').text().replace(/\s+/g, ' ').trim(),
      poster: box.find('.afiche-pelicula img').attr('src') ?? '',
      presale: tags.includes('ANTICIPADA'),
    });
  });
  return out;
}

export function defaultPoster(movieId: number): string {
  return `https://static.voyalcine.net/Uploads/i${movieId}.jpg`;
}
