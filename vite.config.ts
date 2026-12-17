import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const base = process.env.VITE_BASE_PATH || './';

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      manifest: {
        name: 'Mathmate',
        short_name: 'Mathmate',
        description:
          'Offline-first paper-companion for practicing mathematical theorem proving daily.',
        theme_color: '#FBF8F1',
        background_color: '#FBF8F1',
        display: 'standalone',
        start_url: '.',
        scope: '.',
        icons: [],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,woff,woff2,ttf,svg,png,json,webmanifest}'],
      },
    }),
  ],
});
