import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const NO_CACHE_FILES = new Set([
  'sw.js',
  'registerSW.js',
  'index.html',
  'manifest.webmanifest',
]);

export function extractPrecacheEntries(swContent) {
  const match = swContent.match(/precacheAndRoute\(\s*(\[[\s\S]*?\])\s*,/);
  if (!match) {
    throw new Error('Could not find Workbox precacheAndRoute([...]) in sw.js');
  }
  const normalizedJson = match[1].replace(/([{,])\s*(url|revision)\s*:/g, '$1"$2":');
  const parsed = JSON.parse(normalizedJson);
  if (!Array.isArray(parsed)) {
    throw new Error('Parsed Workbox precache manifest is not an array');
  }
  return parsed;
}

export function auditDistDirectory(distDir, options = {}) {
  const expectedBase = options.expectedBase ?? './';
  const swPath = path.join(distDir, 'sw.js');
  const manifestPath = path.join(distDir, 'manifest.webmanifest');
  const indexPath = path.join(distDir, 'index.html');
  const registerSwPath = path.join(distDir, 'registerSW.js');
  const headersPath = path.join(distDir, '_headers');

  for (const requiredFile of [swPath, manifestPath, indexPath, registerSwPath, headersPath]) {
    if (!fs.existsSync(requiredFile)) {
      throw new Error(`Missing required build artifact: ${requiredFile}`);
    }
  }

  const swContent = fs.readFileSync(swPath, 'utf8');
  const entries = extractPrecacheEntries(swContent);
  const urls = entries.map((entry) => entry.url);

  // Check for duplicate URLs
  const seen = new Set();
  const duplicates = [];
  for (const url of urls) {
    if (seen.has(url)) {
      duplicates.push(url);
    }
    seen.add(url);
  }
  if (duplicates.length > 0) {
    throw new Error(`Duplicate precache entries in sw.js: ${duplicates.join(', ')}`);
  }

  // Verify every precached asset exists on disk
  for (const url of urls) {
    const assetPath = path.join(distDir, url);
    if (!fs.existsSync(assetPath)) {
      throw new Error(`Precached entry missing on disk: ${url}`);
    }
  }

  // Verify main bundle JS, CSS, shell, manifest, icons, and KaTeX fonts are precached
  const jsEntries = urls.filter((u) => /^assets\/index-.*\.js$/.test(u));
  if (jsEntries.length !== 1) {
    throw new Error(`Expected exactly 1 main JS bundle in precache, got ${jsEntries.length}: ${jsEntries.join(', ')}`);
  }
  const mainJsBytes = fs.statSync(path.join(distDir, jsEntries[0])).size;
  if (mainJsBytes < 1_000_000) {
    throw new Error(`Main JS bundle (${jsEntries[0]}) unexpectedly small (${mainJsBytes} bytes)`);
  }

  const cssEntries = urls.filter((u) => /^assets\/index-.*\.css$/.test(u));
  if (cssEntries.length !== 1) {
    throw new Error(`Expected exactly 1 main CSS bundle in precache, got ${cssEntries.length}`);
  }

  for (const requiredPrecacheUrl of [
    'index.html',
    'registerSW.js',
    'manifest.webmanifest',
    'icon.svg',
    'apple-touch-icon.png',
    'pwa-192x192.png',
    'pwa-512x512.png',
  ]) {
    if (!seen.has(requiredPrecacheUrl)) {
      throw new Error(`Required PWA asset missing from sw.js precache: ${requiredPrecacheUrl}`);
    }
  }

  // Verify all KaTeX woff2 fonts on disk are precached
  const assetsDir = path.join(distDir, 'assets');
  const diskWoff2 = fs
    .readdirSync(assetsDir)
    .filter((name) => name.endsWith('.woff2'))
    .map((name) => `assets/${name}`);
  if (diskWoff2.length === 0) {
    throw new Error('No .woff2 KaTeX fonts found in dist/assets');
  }
  for (const fontUrl of diskWoff2) {
    if (!seen.has(fontUrl)) {
      throw new Error(`KaTeX font missing from sw.js precache: ${fontUrl}`);
    }
  }

  // Verify _headers is not precached and has expected directives
  if (seen.has('_headers')) {
    throw new Error('_headers file should not be included in sw.js precache manifest');
  }
  const headersText = fs.readFileSync(headersPath, 'utf8');
  if (!headersText.includes('/sw.js') || !headersText.includes('no-cache')) {
    throw new Error('public/_headers must specify no-cache for /sw.js');
  }
  if (!headersText.includes('/assets/*') || !headersText.includes('immutable')) {
    throw new Error('public/_headers must specify immutable cache headers for /assets/*');
  }

  // Verify manifest & base-path wiring
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const indexHtml = fs.readFileSync(indexPath, 'utf8');
  const registerSw = fs.readFileSync(registerSwPath, 'utf8');

  if (expectedBase === './') {
    if (manifest.start_url !== '.' || manifest.scope !== '.') {
      throw new Error(`Expected relative manifest start_url/scope '.', got ${manifest.start_url} / ${manifest.scope}`);
    }
    if (!registerSw.includes("'./sw.js'") || !registerSw.includes("scope: './'")) {
      throw new Error(`Unexpected registerSW.js for relative base: ${registerSw}`);
    }
  } else {
    if (manifest.start_url !== expectedBase || manifest.scope !== expectedBase) {
      throw new Error(
        `Expected manifest start_url/scope '${expectedBase}', got '${manifest.start_url}' / '${manifest.scope}'`,
      );
    }
    if (
      !registerSw.includes(`'${expectedBase}sw.js'`) ||
      !registerSw.includes(`scope: '${expectedBase}'`)
    ) {
      throw new Error(`Unexpected registerSW.js for base '${expectedBase}': ${registerSw}`);
    }
    if (
      !indexHtml.includes(`${expectedBase}assets/`) ||
      !indexHtml.includes(`${expectedBase}manifest.webmanifest`) ||
      !indexHtml.includes(`${expectedBase}registerSW.js`)
    ) {
      throw new Error(`index.html does not reference expected base '${expectedBase}'`);
    }
  }

  return {
    totalEntries: entries.length,
    mainJsFile: jsEntries[0],
    mainJsBytes,
    mainCssFile: cssEntries[0],
    woff2Count: diskWoff2.length,
    manifestStartUrl: manifest.start_url,
    manifestScope: manifest.scope,
  };
}

function startStaticServer(distDir, mountPrefix = '/') {
  const normalizedPrefix = mountPrefix.endsWith('/') ? mountPrefix : `${mountPrefix}/`;

  const server = http.createServer((req, res) => {
    const rawUrl = (req.url || '/').split('?')[0];

    if (normalizedPrefix !== '/' && rawUrl === normalizedPrefix.slice(0, -1)) {
      res.writeHead(301, { Location: normalizedPrefix });
      res.end();
      return;
    }

    if (!rawUrl.startsWith(normalizedPrefix)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const relUrl = rawUrl.slice(normalizedPrefix.length);
    const targetRel = relUrl === '' || relUrl.endsWith('/') ? `${relUrl}index.html` : relUrl;
    const resolvedRoot = path.resolve(distDir);
    const filePath = path.resolve(resolvedRoot, targetRel);

    if (filePath !== resolvedRoot && !filePath.startsWith(`${resolvedRoot}${path.sep}`)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const headers = { 'Content-Type': contentType };

    if (NO_CACHE_FILES.has(targetRel)) {
      headers['Cache-Control'] = 'no-cache';
    } else if (targetRel.startsWith('assets/')) {
      headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    }

    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind static test server'));
        return;
      }
      resolve({
        server,
        url: `http://127.0.0.1:${addr.port}${normalizedPrefix}`,
        close: () =>
          new Promise((closeResolve) => {
            server.closeAllConnections?.();
            server.close(() => closeResolve());
          }),
      });
    });
  });
}

function getCliArgValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx >= 0 && argv[idx + 1]) {
    return argv[idx + 1];
  }
  return null;
}

async function terminateChildProcess(child, timeoutMs = 2000) {
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        clearTimeout(killTimer);
        resolve();
      }
    };

    child.once('exit', finish);
    child.once('close', finish);

    try {
      child.kill('SIGTERM');
    } catch {
      finish();
      return;
    }

    const killTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
      finish();
    }, timeoutMs);
    killTimer.unref?.();
  });
}

function spawnTracked(command, args, options, state) {
  return new Promise((resolve, reject) => {
    if (state.aborted) {
      reject(new Error(`Aborted before running ${command}`));
      return;
    }

    const child = spawn(command, args, options);
    state.activeChild = child;

    child.on('error', (err) => {
      if (state.activeChild === child) {
        state.activeChild = null;
      }
      reject(err);
    });

    child.on('exit', (code, signal) => {
      if (state.activeChild === child) {
        state.activeChild = null;
      }
      resolve({ code: code ?? (signal ? 1 : 0), signal });
    });
  });
}

async function main() {
  const repoRoot = process.cwd();
  const argv = process.argv.slice(2);
  const skipBuild = argv.includes('--skip-build');
  const distArg = getCliArgValue(argv, '--dist-dir');
  const browserScriptArg = getCliArgValue(argv, '--browser-script');
  const distDir = distArg ? path.resolve(repoRoot, distArg) : path.join(repoRoot, 'dist');
  const browserScript = browserScriptArg
    ? path.resolve(repoRoot, browserScriptArg)
    : path.join(repoRoot, 'scripts', 'verify-pwa-browser.py');

  const state = {
    aborted: false,
    activeChild: null,
    rootServer: null,
    subpathServer: null,
    tmpSubpathDir: fs.mkdtempSync(path.join(os.tmpdir(), 'mathmate-ghpages-dist-')),
    cleanupPromise: null,
  };

  const cleanupResources = async () => {
    if (state.cleanupPromise) {
      return state.cleanupPromise;
    }
    state.cleanupPromise = (async () => {
      if (state.activeChild) {
        await terminateChildProcess(state.activeChild);
        state.activeChild = null;
      }
      await Promise.all([
        state.rootServer ? state.rootServer.close().catch(() => {}) : Promise.resolve(),
        state.subpathServer ? state.subpathServer.close().catch(() => {}) : Promise.resolve(),
      ]);
      state.rootServer = null;
      state.subpathServer = null;
      if (state.tmpSubpathDir) {
        fs.rmSync(state.tmpSubpathDir, { recursive: true, force: true });
      }
    })();
    return state.cleanupPromise;
  };

  const onSignal = (signal) => {
    const exitCode = signal === 'SIGINT' ? 130 : 143;
    if (state.aborted) {
      return;
    }
    state.aborted = true;
    console.error(`[verify:pwa] Received ${signal}; cleaning up child processes, servers, and temp files...`);
    void cleanupResources().finally(() => {
      process.exit(exitCode);
    });
  };

  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    if (!skipBuild) {
      console.log('[verify:pwa] Building production bundle (default relative base)...');
      const buildRes = await spawnTracked('npm', ['run', 'build'], { cwd: repoRoot, stdio: 'inherit' }, state);
      if (state.aborted) return;
      if (buildRes.code !== 0) {
        throw new Error(`npm run build failed with exit code ${buildRes.code}`);
      }
    }

    const rootAudit = auditDistDirectory(distDir, { expectedBase: './' });
    console.log(
      `[verify:pwa] Precache audit (./) OK — ${rootAudit.totalEntries} entries, JS=${rootAudit.mainJsFile} (${(rootAudit.mainJsBytes / 1024).toFixed(1)} KiB), CSS=${rootAudit.mainCssFile}, woff2=${rootAudit.woff2Count}`,
    );

    console.log('[verify:pwa] Building GitHub Pages subpath bundle (VITE_BASE_PATH=/mathmate/)...');
    const viteBin = path.join(repoRoot, 'node_modules', '.bin', 'vite');
    const subpathBuildRes = await spawnTracked(
      viteBin,
      ['build', '--outDir', state.tmpSubpathDir, '--emptyOutDir'],
      {
        cwd: repoRoot,
        env: { ...process.env, VITE_BASE_PATH: '/mathmate/' },
        stdio: 'inherit',
      },
      state,
    );
    if (state.aborted) return;
    if (subpathBuildRes.code !== 0) {
      throw new Error(`Subpath build failed with exit code ${subpathBuildRes.code}`);
    }

    const subpathAudit = auditDistDirectory(state.tmpSubpathDir, { expectedBase: '/mathmate/' });
    console.log(
      `[verify:pwa] Precache audit (/mathmate/) OK — ${subpathAudit.totalEntries} entries, start_url=${subpathAudit.manifestStartUrl}, scope=${subpathAudit.manifestScope}`,
    );

    if (!browserScriptArg) {
      const pyCheck = await spawnTracked(
        'python3',
        ['-c', 'import playwright'],
        { cwd: repoRoot, stdio: 'pipe' },
        state,
      );
      if (pyCheck.code !== 0) {
        throw new Error(
          'Python Playwright is required for real-browser audit. Install with `pip install playwright` (and ensure Chrome/Chromium is available).',
        );
      }
    }

    if (state.aborted) return;

    state.rootServer = await startStaticServer(distDir, '/');
    state.subpathServer = await startStaticServer(state.tmpSubpathDir, '/mathmate/');

    console.log(`[verify:pwa] Serving root dist at ${state.rootServer.url}`);
    console.log(`[verify:pwa] Serving subpath dist at ${state.subpathServer.url}`);

    const browserRes = await spawnTracked(
      'python3',
      [browserScript, '--root-url', state.rootServer.url, '--subpath-url', state.subpathServer.url],
      { cwd: repoRoot, stdio: 'inherit' },
      state,
    );

    if (!state.aborted && browserRes.code !== 0) {
      process.exitCode = browserRes.code;
    }
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    if (!state.aborted) {
      await cleanupResources();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error('[verify:pwa] Failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
