import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditDistDirectory, extractPrecacheEntries } from '../../scripts/verify-pwa.mjs';

function createValidDistFixture(rootDir: string, base: './' | '/mathmate/' = './'): void {
  fs.mkdirSync(path.join(rootDir, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(rootDir, 'index.html'), base === './'
    ? '<link rel="manifest" href="./manifest.webmanifest"><script src="./registerSW.js"></script><script src="./assets/index-abc.js"></script>'
    : '<link rel="manifest" href="/mathmate/manifest.webmanifest"><script src="/mathmate/registerSW.js"></script><script src="/mathmate/assets/index-abc.js"></script>');
  fs.writeFileSync(
    path.join(rootDir, 'registerSW.js'),
    base === './'
      ? "navigator.serviceWorker.register('./sw.js', { scope: './' })"
      : "navigator.serviceWorker.register('/mathmate/sw.js', { scope: '/mathmate/' })",
  );
  fs.writeFileSync(
    path.join(rootDir, 'manifest.webmanifest'),
    JSON.stringify({
      name: 'Mathmate',
      start_url: base === './' ? '.' : base,
      scope: base === './' ? '.' : base,
      icons: [{ src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' }],
    }),
  );
  fs.writeFileSync(path.join(rootDir, 'icon.svg'), '<svg></svg>');
  fs.writeFileSync(path.join(rootDir, 'apple-touch-icon.png'), 'png');
  fs.writeFileSync(path.join(rootDir, 'pwa-192x192.png'), 'png');
  fs.writeFileSync(path.join(rootDir, 'pwa-512x512.png'), 'png');
  fs.writeFileSync(
    path.join(rootDir, '_headers'),
    '/sw.js\n  Cache-Control: no-cache\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n',
  );
  fs.writeFileSync(path.join(rootDir, 'assets', 'index-abc.js'), Buffer.alloc(1_200_000, 'a'));
  fs.writeFileSync(path.join(rootDir, 'assets', 'index-abc.css'), 'body{}');
  fs.writeFileSync(path.join(rootDir, 'assets', 'KaTeX_Main-Regular.woff2'), 'woff2');

  const entries = [
    { url: 'index.html', revision: '1' },
    { url: 'registerSW.js', revision: '2' },
    { url: 'manifest.webmanifest', revision: '3' },
    { url: 'icon.svg', revision: '4' },
    { url: 'apple-touch-icon.png', revision: '5' },
    { url: 'pwa-192x192.png', revision: '6' },
    { url: 'pwa-512x512.png', revision: '7' },
    { url: 'assets/index-abc.js', revision: null },
    { url: 'assets/index-abc.css', revision: null },
    { url: 'assets/KaTeX_Main-Regular.woff2', revision: null },
  ];
  fs.writeFileSync(
    path.join(rootDir, 'sw.js'),
    `e.precacheAndRoute(${JSON.stringify(entries).replace(/"(url|revision)":/g, '$1:')},{})`,
  );
}

describe('PWA precache audit helper', () => {
  it('extracts Workbox precacheAndRoute entries and fails closed when missing', () => {
    const entries = extractPrecacheEntries(
      'define(["./wb"],function(e){e.precacheAndRoute([{url:"index.html",revision:"abc"},{url:"assets/app.js",revision:null}],{})});',
    );
    expect(entries).toEqual([
      { url: 'index.html', revision: 'abc' },
      { url: 'assets/app.js', revision: null },
    ]);

    expect(() => extractPrecacheEntries('console.log("no precache");')).toThrow(
      /precacheAndRoute/,
    );
  });

  it('passes valid dist fixtures and rejects missing JS bundle, missing fonts, duplicate entries, and precached _headers', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mathmate-audit-unit-'));
    try {
      const okDir = path.join(tmpDir, 'ok');
      createValidDistFixture(okDir, './');
      const okRes = auditDistDirectory(okDir, { expectedBase: './' });
      expect(okRes.totalEntries).toBe(10);
      expect(okRes.woff2Count).toBe(1);

      const subpathDir = path.join(tmpDir, 'subpath');
      createValidDistFixture(subpathDir, '/mathmate/');
      const subRes = auditDistDirectory(subpathDir, { expectedBase: '/mathmate/' });
      expect(subRes.manifestStartUrl).toBe('/mathmate/');

      // Missing main JS from precache (simulates Workbox 2 MiB size drop)
      const droppedJsDir = path.join(tmpDir, 'dropped-js');
      createValidDistFixture(droppedJsDir, './');
      const swPath = path.join(droppedJsDir, 'sw.js');
      fs.writeFileSync(
        swPath,
        fs.readFileSync(swPath, 'utf8').replace('{url:"assets/index-abc.js",revision:null},', ''),
      );
      expect(() => auditDistDirectory(droppedJsDir)).toThrow(/main JS bundle/i);

      // Missing KaTeX .woff2 font from precache
      const missingFontDir = path.join(tmpDir, 'missing-font');
      createValidDistFixture(missingFontDir, './');
      const swFontPath = path.join(missingFontDir, 'sw.js');
      fs.writeFileSync(
        swFontPath,
        fs
          .readFileSync(swFontPath, 'utf8')
          .replace(',{url:"assets/KaTeX_Main-Regular.woff2",revision:null}', ''),
      );
      expect(() => auditDistDirectory(missingFontDir)).toThrow(/KaTeX font missing/i);

      // Duplicate precache entry in sw.js
      const dupEntryDir = path.join(tmpDir, 'dup-entry');
      createValidDistFixture(dupEntryDir, './');
      const swDupPath = path.join(dupEntryDir, 'sw.js');
      fs.writeFileSync(
        swDupPath,
        fs
          .readFileSync(swDupPath, 'utf8')
          .replace('{url:"icon.svg",revision:"4"},', '{url:"icon.svg",revision:"4"},{url:"icon.svg",revision:"4"},'),
      );
      expect(() => auditDistDirectory(dupEntryDir)).toThrow(/Duplicate precache entries.*icon\.svg/i);

      // _headers must never be precached in sw.js
      const precachedHeadersDir = path.join(tmpDir, 'precached-headers');
      createValidDistFixture(precachedHeadersDir, './');
      const swHeadersPath = path.join(precachedHeadersDir, 'sw.js');
      fs.writeFileSync(
        swHeadersPath,
        fs
          .readFileSync(swHeadersPath, 'utf8')
          .replace('{url:"icon.svg",revision:"4"},', '{url:"icon.svg",revision:"4"},{url:"_headers",revision:"8"},'),
      );
      expect(() => auditDistDirectory(precachedHeadersDir)).toThrow(
        /_headers file should not be included in sw\.js precache manifest/i,
      );
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
