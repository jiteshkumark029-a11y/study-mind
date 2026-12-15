import tailwindcss from '@tailwindcss/vite';
import legacy from '@vitejs/plugin-legacy';
import react from '@vitejs/plugin-react';
import {transform as lightningTransform} from 'lightningcss';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

/**
 * Unwraps CSS Cascade Layers (@layer ...) so browsers older than Chrome 99
 * (such as Android 5.1 / Oppo A37f Chrome <= 95) apply Tailwind v4 styles cleanly.
 */
function unwrapCssLayers(css: string): string {
  let out = '';
  let i = 0;
  const len = css.length;

  while (i < len) {
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) {
        out += css.slice(i);
        break;
      }
      out += css.slice(i, end + 2);
      i = end + 2;
      continue;
    }

    if (css.startsWith('@layer', i) && (i === 0 || /[\s};]/.test(css[i - 1]))) {
      let j = i + 6;
      while (j < len && css[j] !== '{' && css[j] !== ';') {
        j++;
      }
      if (j < len && css[j] === ';') {
        i = j + 1;
        continue;
      }
      if (j < len && css[j] === '{') {
        let depth = 1;
        let k = j + 1;
        let inStr: string | null = null;
        while (k < len && depth > 0) {
          const ch = css[k];
          if (inStr) {
            if (ch === '\\') {
              k += 2;
              continue;
            }
            if (ch === inStr) inStr = null;
          } else {
            if (ch === '"' || ch === "'") inStr = ch;
            else if (ch === '/' && css[k + 1] === '*') {
              const endC = css.indexOf('*/', k + 2);
              k = endC === -1 ? len : endC + 2;
              continue;
            } else if (ch === '{') depth++;
            else if (ch === '}') depth--;
          }
          k++;
        }
        const inner = css.slice(j + 1, k - 1);
        out += unwrapCssLayers(inner);
        i = k;
        continue;
      }
    }

    out += css[i];
    i++;
  }
  return out;
}

function downlevelCss(css: string, filename: string, minify: boolean): string {
  const unwrapped = css.includes('@layer') ? unwrapCssLayers(css) : css;
  try {
    const res = lightningTransform({
      filename,
      code: Buffer.from(unwrapped),
      minify,
      targets: {
        chrome: 64 << 16,
        android: 64 << 16,
        safari: 12 << 16,
      },
      errorRecovery: true,
    });
    return res.code.toString();
  } catch {
    return unwrapped;
  }
}

function legacyCssCompatPlugin(): Plugin {
  return {
    name: 'legacy-css-layer-unwrap',
    transform(code, id) {
      const cleanId = id.split('?')[0];
      if (cleanId.endsWith('.css') && (code.includes('@layer') || code.includes('oklch('))) {
        return { code: downlevelCss(code, cleanId, false), map: null };
      }
    },
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'asset' && chunk.fileName.endsWith('.css') && typeof chunk.source === 'string') {
          chunk.source = downlevelCss(chunk.source, chunk.fileName, true);
        }
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      legacyCssCompatPlugin(),
      legacy({
        targets: ['defaults', 'android >= 5', 'chrome >= 55', 'ios >= 12'],
        modernTargets: 'chrome >= 64, chromeAndroid >= 64, safari >= 12, iOS >= 12, firefox >= 67, edge >= 79',
        modernPolyfills: true,
      }),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png'],
        manifest: {
          id: '/',
          name: 'StudyMind — AI Study Companion',
          short_name: 'StudyMind',
          description:
            'AI-powered study companion for PDF analysis, adaptive tutoring, smart notes, quizzes, spaced repetition, and exam planning.',
          theme_color: '#0F1F40',
          background_color: '#09132A',
          display: 'standalone',
          orientation: 'portrait-primary',
          start_url: '/',
          scope: '/',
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
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          runtimeCaching: [
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const baseDir = typeof import.meta.dirname === 'string' ? import.meta.dirname : __dirname;
          const distDir = path.resolve(baseDir, 'dist');
          const srcAssets = path.resolve(baseDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    css: {
      lightningcss: {
        targets: {
          chrome: 64 << 16,
          android: 64 << 16,
          safari: 12 << 16,
        },
      },
    },
    optimizeDeps: {
      rolldownOptions: {
        transform: {
          target: 'chrome64',
        },
      },
    },
    build: {
      cssTarget: 'chrome64',
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
