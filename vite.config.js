import { defineConfig } from 'vite';

// Local dev serves from "/"; the GitHub Pages build lives under "/youtube-crate/".
// Spotify does not accept "localhost" redirect URIs, so the dev server runs on 127.0.0.1.
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/youtube-crate/' : '/',
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  preview: { host: '127.0.0.1', port: 5173, strictPort: true },
}));
