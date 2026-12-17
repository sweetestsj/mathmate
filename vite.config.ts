import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const rawBase = (process.env.VITE_BASE_PATH || './').trim() || './';
const base = rawBase === './' ? './' : rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
const manifestRoot = base === './' ? '.' : base;

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'auto',
      includeAssets: [
        'icon.svg',
        'apple-touch-icon.png',
        'pwa-192x192.png',
        'pwa-512x512.png',
      ],
      manifest: {
        name: 'Mathmate',
        short_name: 'Mathmate',
        description:
          'Offline-first paper-companion for practicing mathematical theorem proving daily.',
        theme_color: '#FBF8F1',
        background_color: '#FBF8F1',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: manifestRoot,
        scope: manifestRoot,
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,woff,woff2,ttf}'],
      },
    }),
  ],
});
