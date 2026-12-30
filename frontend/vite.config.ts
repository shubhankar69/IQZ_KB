import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  /**
   * The environment is read from this app's own `.env` (the Vite default,
   * `frontend/.env`). The app is self-contained: the backend has its own
   * `.env`, and the two share nothing. Only `VITE_`-prefixed variables are
   * exposed to the browser; the database and Keycloak credentials stay
   * server-side.
   */
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    /**
     * Pin the hot-reload socket to the same origin the page is served
     * from. Without this, Vite infers the host from the request, so a
     * page opened as `localhost` and one opened as `127.0.0.1` end up
     * with a socket pointed at the wrong host.
     */
    hmr: {
      protocol: 'ws',
      host: 'localhost',
      port: 5173,
    },
    /**
     * The API is proxied under the same origin as the app so that the SPA
     * never has to deal with a cross-origin request. The bearer token is
     * attached by the axios interceptor, so cookies are not involved.
     */
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    /**
     * The build ships no source maps.
     *
     * A source map next to the bundle is the whole application source
     * in the open: the modules, the comments, the names of every
     * function. It is a debugging aid, and it is not needed to serve
     * the app, so it is not shipped. A stack trace from production is
     * minified, and that is the trade being made on purpose.
     */
    sourcemap: false,
  },
});
