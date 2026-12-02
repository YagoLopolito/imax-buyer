import { describe, expect, it } from 'vitest';
import { parseFilmList, parseTree, ParseError, performanceUrl } from '../src/parser/index.ts';
import { fixtureJson } from './helpers.ts';

const opts = { houseId: 3250, cinemaId: 18 };

describe('parseFilmList', () => {
  it('lee /films real', () => {
    const films = parseFilmList(fixtureJson('api-films.json'));
    expect(films.length).toBe(31);
    expect(films).toContainEqual({ id: 6323, name: 'Las nuevas desventuras de Cliff Booth' });
  });
  it('falla si no es array', () => {
    expect(() => parseFilmList({})).toThrow(ParseError);
  });
});

describe('parseTree', () => {
  it('normaliza funciones IMAX reales', () => {
    const shows = parseTree(fixtureJson('api-tree-6323-3250.json'), opts);
    expect(shows.length).toBe(11);
    const s = shows.find((x) => x.performanceId === 574719)!;
    expect(s).toMatchObject({
      movieId: 6323,
      title: 'Las nuevas desventuras de Cliff Booth',
      format: 'IMAX-Subtitulado',
      cinema: 'IMAX Theatre (Norcenter)',
      date: '2026-12-02',
      time: '16:30',
      lateNight: false,
      onSale: true,
      url: 'https://entradas.todoshowcase.com/showcase/pelicula.aspx?filmid=6323&perf=574719&cinema=18&date=2026-12-02&show=87740A',
      movieUrl: 'https://entradas.todoshowcase.com/showcase/pelicula?filmid=6323&house_id=3250',
    });
    // ordenadas por fecha/hora
    const keys = shows.map((x) => x.date + x.time);
    expect(keys).toEqual([...keys].sort());
  });

  it('película sin IMAX → []', () => {
    expect(parseTree(fixtureJson('api-tree-6360-3250-empty.json'), opts)).toEqual([]);
  });

  it('trasnoche "N 00:30" → fecha real al día siguiente, link con día de cartelera', () => {
    const tree = {
      id: 1,
      name: 'X',
      days: {
        '2026-12-31': [
          {
            id: 18,
            name: 'IMAX Theatre (Norcenter)',
            formats: [
              {
                formatDescription: 'IMAX 3D-Castellano',
                showId: 'A1',
                performances: [{ performanceId: 9, showTime: 'N 0:30' }],
              },
            ],
          },
        ],
      },
    };
    const [s] = parseTree(tree, opts);
    expect(s).toMatchObject({
      date: '2027-01-01',
      billboardDate: '2026-12-31',
      time: '00:30',
      lateNight: true,
    });
    expect(s!.url).toContain('date=2026-12-31');
  });

  it('ignora formatos y cines no IMAX', () => {
    const tree = {
      id: 1,
      name: 'X',
      days: {
        '2026-12-01': [
          {
            id: 3,
            name: 'Showcase Norcenter',
            formats: [
              {
                formatDescription: '2D',
                showId: 'a',
                performances: [{ performanceId: 1, showTime: '10:00' }],
              },
            ],
          },
          {
            id: 18,
            name: 'IMAX Theatre (Norcenter)',
            formats: [
              {
                formatDescription: '2D-Castellano',
                showId: 'b',
                performances: [{ performanceId: 2, showTime: '11:00' }],
              },
            ],
          },
        ],
      },
    };
    expect(parseTree(tree, opts)).toEqual([]);
  });

  it.each([
    [null],
    [{ id: 1, name: 'X' }],
    [{ id: 1, name: 'X', days: { hoy: [] } }],
    [
      {
        id: 1,
        name: 'X',
        days: {
          '2026-12-01': [
            {
              id: 18,
              formats: [{ formatDescription: 'IMAX', performances: [{ showTime: '10:00' }] }],
            },
          ],
        },
      },
    ],
  ])('estructura inesperada → ParseError (%#)', (bad) => {
    expect(() => parseTree(bad, opts)).toThrow(ParseError);
  });

  it('performanceUrl escapa parámetros', () => {
    expect(
      performanceUrl({
        movieId: 1,
        performanceId: 2,
        cinemaId: 18,
        billboardDate: '2026-01-01',
        showId: 'A&B',
      }),
    ).toContain('show=A%26B');
  });
});
