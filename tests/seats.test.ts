import { describe, expect, it } from 'vitest';
import { bestContiguousSeats, occupancy, seatSuggestion } from '../src/seats/index.ts';

describe('butacas', () => {
  it('sugerencia según preferencia', () => {
    expect(seatSuggestion({ count: 2, position: 'centro', preferredRows: 'F-H' })).toBe(
      '2 butacas juntas, centro · filas F-H',
    );
  });
  it('ocupación ignora pasillos', () => {
    expect(
      occupancy([
        [true, false, null],
        [false, true, null],
      ]),
    ).toBe(50);
  });
  it('mejores contiguas cerca del centro', () => {
    const row = (s: string) => [...s].map((c) => (c === ' ' ? null : c === 'o'));
    const map = [row('oooooooo'), row('oooxxooo'), row('oooooooo'), row('oooooooo')];
    const [best] = bestContiguousSeats(map, 2, 0.6);
    expect(best).toMatchObject({ row: 2, seats: [3, 4] });
    expect(bestContiguousSeats(map, 2).every((p) => p.seats.length === 2)).toBe(true);
  });
});
