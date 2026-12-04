/** Función IMAX normalizada (ver src/parser). */
export interface Showtime {
  movieId: number;
  title: string;
  /** Ej. "IMAX-Subtitulado" */
  format: string;
  cinema: string;
  /** Fecha real de la función (YYYY-MM-DD). En trasnoches es el día siguiente al de cartelera. */
  date: string;
  /** Día de cartelera tal como lo usa el sitio (YYYY-MM-DD). Se usa para armar el link. */
  billboardDate: string;
  /** HH:MM */
  time: string;
  lateNight: boolean;
  performanceId: number;
  showId: string;
  /** Link directo a la función (pide login en el sitio). */
  url: string;
  /** Link a la película filtrada a IMAX Norcenter (no pide login). */
  movieUrl: string;
  onSale: boolean;
  /** Último chequeo del mapa de butacas (si se pudo hacer). */
  seats?: SeatInfo;
}

/** Resultado de leer el mapa de butacas de una función (ver src/seats). */
export interface SeatInfo {
  checkedAt: string;
  /** Si no se pudo leer el mapa: motivo. El resto de los campos no está. */
  error?: string;
  /** % de butacas vendidas sobre las vendibles (libres + vendidas). */
  occupancy?: number;
  free?: number;
  total?: number;
  /** No hay `count` butacas libres juntas fuera de las primeras filas. */
  full?: boolean;
  /** Mejores butacas libres juntas, ej. ["H-18", "H-17"]. */
  best?: string[];
  /** Primera fila que cuenta (las anteriores no sirven), ej. "F". */
  fromRow?: string;
  /**
   * Bloques de butacas libres contiguas en las filas que cuentan, mejores primero:
   * [fila, primer número, último número, puntaje (menor = más cerca del centro ideal)].
   * La UI los usa para decir si entran N personas juntas o separadas.
   */
  runs?: SeatRun[];
}

export type SeatRun = [row: string, first: number, last: number, score: number];

export interface Movie {
  movieId: number;
  title: string;
  poster: string;
  /** Marcada como ANTICIPADA (preventa) en la home. */
  presale: boolean;
  movieUrl: string;
}

export interface Snapshot {
  fetchedAt: string;
  movies: Movie[];
  showtimes: Showtime[];
  warnings: string[];
  requests: number;
}

export type EventType = 'NEW_MOVIE' | 'NEW_SHOWTIMES' | 'MONITOR_BROKEN' | 'MONITOR_RECOVERED';

export interface MonitorEvent {
  /** Clave de dedupe: el mismo id nunca se notifica dos veces. */
  id: string;
  type: EventType;
  createdAt: string;
  movie?: Movie;
  showtimes?: Showtime[];
  message?: string;
  /** Funciones nuevas que se sacaron del aviso por estar llenas. */
  hiddenFull?: number;
  /** Mensaje de prueba (`--test-notify`): no es un evento real. */
  test?: boolean;
}

export interface StoredShowtime extends Showtime {
  /** ISO de la primera vez que se vio. "" = ya estaba en la primera corrida. */
  firstSeen: string;
}

export interface StoredMovie extends Movie {
  /** ISO de la primera vez que se vio. "" = ya estaba en la primera corrida. */
  firstSeen: string;
  lastSeen: string;
}

export interface State {
  version: 1;
  lastRun: {
    at: string;
    ok: boolean;
    error?: string;
    warnings: string[];
    durationMs: number;
    requests: number;
  } | null;
  /** Última vez que cambió algo relevante (películas/funciones/estado del monitor). */
  lastChangeAt: string | null;
  monitor: {
    broken: boolean;
    brokenSince: string | null;
    consecutiveFailures: number;
  };
  movies: Record<string, StoredMovie>;
  /** Funciones vigentes (clave = performanceId). */
  showtimes: Record<string, StoredShowtime>;
  /** performanceIds ya vistos alguna vez (aunque hayan desaparecido) → dedupe. */
  seenPerformances: Record<string, string>;
  /** ids de eventos ya notificados (últimos N). */
  notified: string[];
  /** Eventos que no se pudieron notificar por ningún canal; se reintentan. */
  pending: MonitorEvent[];
  /**
   * Películas silenciadas desde Telegram (clave = movieId): no se avisan sus funciones nuevas
   * ni se mira el mapa de butacas. Se siguen registrando (al reactivar no llueven avisos viejos).
   */
  muted: Record<string, MutedMovie>;
  /** Próximo update_id a pedirle a Telegram (getUpdates) para leer botones y comandos. */
  telegramOffset: number;
}

export interface MutedMovie {
  title: string;
  /** ISO de cuándo se silenció. */
  at: string;
}
