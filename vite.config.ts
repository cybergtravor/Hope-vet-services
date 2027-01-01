/**
 * @fileoverview Vite build for the web app, with the installable-app manifest and the
 * service worker that lets the app open without internet. `registerType: 'prompt'` means a
 * new version waits until the person accepts it, so work in progress is never reloaded away.
 */
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'prompt',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: 'Hope Veterinary Services',
          short_name: 'Hope Vet',
          description: 'Veterinary clinic, pharmacy, livestock healthcare, and offline-first practice management in Entebbe, Uganda.',
          theme_color: '#1B4332',
          background_color: '#FAFBF9',
          display: 'standalone',
          orientation: 'any',
          start_url: '/',
          scope: '/',
          categories: ['medical', 'business', 'productivity'],
          shortcuts: [
            {
              name: 'Staff Portal',
              short_name: 'Portal',
              url: '/portal',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Client Portal',
              short_name: 'Clients',
              url: '/customer',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'Book Appointment',
              short_name: 'Book',
              url: '/book',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'On-Call Urgent',
              short_name: 'On-Call',
              url: '/on-call',
              icons: [{ src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
            },
          ],
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Everything needed to open the app offline. Photos are cached when first seen.
          globPatterns: ['**/*.{js,css,html,ico,svg}', '*.png'],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/uploads\//, /^\/sitemap\.xml$/, /^\/robots\.txt$/],
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'fonts',
                expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
            {
              // Public website content only. Signed-in data never goes through this cache.
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && /^\/api\/public\/(catalog|blog|testimonials|settings|services|portfolio)/.test(url.pathname),
              handler: 'NetworkFirst',
              options: {
                cacheName: 'public-content',
                networkTimeoutSeconds: 4,
                expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 7 },
                cacheableResponse: { statuses: [200] },
              },
            },
            {
              // Site photos and images published through the website editor (`hv-web-`).
              // Other uploads can be clinical or private and must not stay on a shared phone.
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && (url.pathname.startsWith('/images/') || url.pathname.startsWith('/uploads/hv-web-')),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'site-images',
                expiration: { maxEntries: 80, maxAgeSeconds: 60 * 60 * 24 * 30 },
                cacheableResponse: { statuses: [200] },
              },
            },
          ],
        },
      }),
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
