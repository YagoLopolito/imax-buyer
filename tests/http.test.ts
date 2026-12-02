import { describe, expect, it } from 'vitest';
import { httpGet } from '../src/monitor/http.ts';

const opts = (responses: (() => Response)[], waits: number[] = []) => {
  let i = 0;
  const headers: Record<string, string>[] = [];
  return {
    headers,
    o: {
      userAgent: 'test-agent',
      timeoutMs: 1000,
      maxRetries: 3,
      sleep: async (ms: number) => void waits.push(ms),
      fetchImpl: (async (_u: string, init: RequestInit) => {
        headers.push(init.headers as Record<string, string>);
        return responses[Math.min(i++, responses.length - 1)]!();
      }) as unknown as typeof fetch,
    },
  };
};

describe('httpGet', () => {
  it('manda User-Agent', async () => {
    const { o, headers } = opts([() => new Response('ok')]);
    expect(await httpGet('u', o)).toBe('ok');
    expect(headers[0]!['User-Agent']).toBe('test-agent');
  });
  it('backoff exponencial ante 5xx y respeta Retry-After en 429', async () => {
    const waits: number[] = [];
    const { o } = opts(
      [
        () => new Response('', { status: 503 }),
        () => new Response('', { status: 429, headers: { 'retry-after': '10' } }),
        () => new Response('ok'),
      ],
      waits,
    );
    expect(await httpGet('u', o)).toBe('ok');
    expect(waits).toEqual([1000, 10000]);
  });
  it('no reintenta 404', async () => {
    const { o, headers } = opts([() => new Response('', { status: 404 })]);
    await expect(httpGet('u', o)).rejects.toThrow(/404/);
    expect(headers).toHaveLength(1);
  });
  it('se rinde después de maxRetries', async () => {
    const { o, headers } = opts([() => new Response('', { status: 500 })]);
    await expect(httpGet('u', o)).rejects.toThrow(/4 intentos/);
    expect(headers).toHaveLength(4);
  });
});
