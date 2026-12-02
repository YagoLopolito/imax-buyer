import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const dataDir = fileURLToPath(new URL('../data', import.meta.url));
const publicData = fileURLToPath(new URL('./public/data', import.meta.url));

/** Copia data/state.json y data/history.json (públicos, sin secretos) a la UI. */
function copyData(): Plugin {
  const copy = () => {
    mkdirSync(publicData, { recursive: true });
    for (const f of ['state.json', 'history.json']) {
      if (existsSync(`${dataDir}/${f}`)) cpSync(`${dataDir}/${f}`, `${publicData}/${f}`);
    }
  };
  return {
    name: 'copy-data',
    // Antes de que Vite indexe public/
    config: copy,
    configureServer(server) {
      server.watcher.add(dataDir);
      for (const ev of ['add', 'change'] as const)
        server.watcher.on(ev, (p) => p.startsWith(dataDir) && copy());
    },
  };
}

export default defineConfig({
  root,
  base: './',
  plugins: [copyData()],
  build: { outDir: 'dist', emptyOutDir: true },
});
