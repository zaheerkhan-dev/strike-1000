import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * A running match owns its WebGL context and drops it on dispose, so hot-swapping
 * engine code re-creates the renderer on a dead canvas. Reload the page instead.
 */
function reloadOnEngineChange(): Plugin {
  return {
    name: 'strike-1000:reload-on-engine-change',
    apply: 'serve',
    enforce: 'pre',
    handleHotUpdate({ file, server }) {
      if (!file.includes('/src/game/')) return;
      server.ws.send({ type: 'full-reload' });
      return [];
    },
  };
}

export default defineConfig({
  plugins: [reloadOnEngineChange(), react(), tailwindcss()],
  build: { target: 'es2022' },
});
