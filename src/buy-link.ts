/**
 * Link de compra que pasa por la app: `<app>#comprar=<url de la función>`.
 * La app redirige enseguida a Showcase (index.html). Si está instalado el userscript, antes
 * anota cuántos van y qué códigos 2x1 usar para cargar las entradas solo (web/public/imax-buyer.user.js).
 * Sin app configurada (uiUrl vacío en el monitor), el link va directo a Showcase.
 */
export function buyLink(showtimeUrl: string, appUrl = ''): string {
  const hash = `#comprar=${encodeURIComponent(showtimeUrl)}`;
  if (appUrl === '') return hash; // dentro de la app: relativo
  try {
    const u = new URL(appUrl);
    u.hash = hash;
    return u.href;
  } catch {
    return showtimeUrl;
  }
}
