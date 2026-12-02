export interface HttpOptions {
  userAgent: string;
  timeoutMs: number;
  maxRetries: number;
  /** Inyectable para tests. */
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class HttpError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * GET con User-Agent honesto, timeout y backoff exponencial ante 429/5xx/errores de red.
 * Respeta Retry-After. No reintenta 4xx (salvo 429).
 */
export async function httpGet(url: string, opts: HttpOptions): Promise<string> {
  const doFetch = opts.fetchImpl ?? fetch;
  const wait = opts.sleep ?? sleep;
  let lastError: unknown;
  for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
    if (attempt > 0) {
      const retryAfter = lastError instanceof RetryAfter ? lastError.ms : 0;
      await wait(Math.max(retryAfter, 1000 * 2 ** (attempt - 1)));
    }
    try {
      const res = await doFetch(url, {
        headers: { 'User-Agent': opts.userAgent, Accept: 'application/json, text/html' },
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      if (res.ok) return await res.text();
      if (res.status === 429 || res.status >= 500) {
        const ra = Number(res.headers.get('retry-after'));
        lastError = new RetryAfter(
          `HTTP ${res.status} en ${url}`,
          res.status,
          ra > 0 ? ra * 1000 : 0,
        );
        continue;
      }
      throw new HttpError(`HTTP ${res.status} en ${url}`, res.status);
    } catch (err) {
      if (err instanceof HttpError && !(err instanceof RetryAfter)) throw err;
      lastError = err;
    }
  }
  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new HttpError(`Falló tras ${opts.maxRetries + 1} intentos: ${msg}`);
}

class RetryAfter extends HttpError {
  constructor(
    message: string,
    status: number,
    readonly ms: number,
  ) {
    super(message, status);
  }
}
