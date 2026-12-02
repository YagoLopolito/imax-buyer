/**
 * Todo lo personal (códigos 2x1, preferencias) vive SOLO en localStorage de este navegador.
 * Nunca se manda a ningún servidor ni se publica.
 */

export interface Prefs {
  /** Cuántas personas vamos (butacas y códigos 2x1 se calculan con esto). */
  seatCount: number;
  seatPosition: string;
  seatRows: string;
  /** Horas durante las que una función/película se marca como NUEVA. */
  newHours: number;
  /** Abrir sola la función nueva si la página está abierta. */
  autoOpen: boolean;
  /** Notificación del navegador cuando aparece algo nuevo. */
  browserNotify: boolean;
  /** Cada cuántos segundos se recargan los datos. */
  refreshSeconds: number;
  /** Días antes del vencimiento para avisar. */
  expiryWarnDays: number;
  /** Mostrar también (marcadas LLENA) las funciones donde no entramos. Por defecto se ocultan. */
  showFull: boolean;
  /** Cartelera agrupada por película o por día. */
  cartView: 'movies' | 'days';
}

export const DEFAULT_PREFS: Prefs = {
  seatCount: 2,
  seatPosition: 'centro',
  seatRows: 'medio-atrás',
  newHours: 24,
  autoOpen: false,
  browserNotify: true,
  refreshSeconds: 60,
  expiryWarnDays: 7,
  showFull: false,
  cartView: 'movies',
};

/** Cada código 2x1 cubre 2 entradas; si son impares, la que sobra va a precio General. */
export const codesNeeded = (people: number) => Math.floor(Math.max(0, people) / 2);

export interface Code {
  id: string;
  code: string;
  source: string;
  /** YYYY-MM-DD o '' */
  expires: string;
  used: boolean;
  usedOn: string;
  createdAt: string;
}

const K = {
  prefs: 'imax.prefs.v1',
  codes: 'imax.codes.v1',
  seen: 'imax.seenShowtimes.v1',
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const write = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));

export const loadPrefs = (): Prefs => ({ ...DEFAULT_PREFS, ...read<Partial<Prefs>>(K.prefs, {}) });
export const savePrefs = (p: Prefs) => write(K.prefs, p);

export const loadCodes = (): Code[] => read<Code[]>(K.codes, []);
export const saveCodes = (c: Code[]) => write(K.codes, c);

/** performanceIds que este navegador ya vio (para auto-abrir sólo lo realmente nuevo). */
export const loadSeen = (): Set<string> | null => {
  const arr = read<string[] | null>(K.seen, null);
  return arr ? new Set(arr) : null;
};
export const saveSeen = (s: Set<string>) => write(K.seen, [...s].slice(-2000));

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export type CodeStatus = 'used' | 'expired' | 'soon' | 'ok';

export function codeStatus(c: Code, warnDays: number, today = new Date()): CodeStatus {
  if (c.used) return 'used';
  if (!c.expires) return 'ok';
  const t = today.toISOString().slice(0, 10);
  if (c.expires < t) return 'expired';
  const soon = new Date(today.getTime() + warnDays * 86_400_000).toISOString().slice(0, 10);
  return c.expires <= soon ? 'soon' : 'ok';
}
