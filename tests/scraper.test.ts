import { describe, expect, it } from 'vitest';
import { parseHomeImax } from '../src/monitor/scraper.ts';
import { fixture } from './helpers.ts';

describe('parseHomeImax', () => {
  it('lee el bloque IMAX de la home real', () => {
    const movies = parseHomeImax(fixture('home-full.html'))!;
    expect(movies.map((m) => m.movieId)).toEqual([6362, 6363, 6079, 6323, 6291]);
    expect(movies[0]).toMatchObject({
      title: 'Duna (2021)',
      poster: 'https://static.voyalcine.net/Uploads/i6362.jpg',
      presale: true,
    });
    expect(movies.find((m) => m.movieId === 6323)!.presale).toBe(false);
  });
  it('null si no está el bloque', () => {
    expect(parseHomeImax('<html><body>nada</body></html>')).toBeNull();
  });
});
