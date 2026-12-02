import { describe, expect, it } from 'vitest';
import { loadConfig, validateConfig } from '../src/config.ts';

describe('config', () => {
  it('config.json del repo es válido', () => {
    expect(loadConfig().cinema.houseId).toBe(3250);
  });
  it('rechaza eventos desconocidos', () => {
    const c = loadConfig();
    c.notify.telegram.events = ['NOPE' as never];
    expect(() => validateConfig(c)).toThrow(/NOPE/);
  });
});
