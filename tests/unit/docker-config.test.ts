import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = process.cwd();

function readRepoFile(relPath: string): string {
  const fullPath = path.join(repoRoot, relPath);
  expect(fs.existsSync(fullPath)).toBe(true);
  return fs.readFileSync(fullPath, 'utf8');
}

function parseCloudflareHeaders(raw: string): Map<string, string> {
  const rules = new Map<string, string>();
  let currentPath: string | null = null;

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!line.startsWith(' ') && !line.startsWith('\t')) {
      currentPath = trimmed;
      continue;
    }
    const match = trimmed.match(/^Cache-Control:\s*(.+)$/i);
    if (currentPath && match?.[1]) {
      rules.set(currentPath, match[1].trim());
    }
  }

  return rules;
}

function extractNginxLocationBlocks(conf: string): Array<{ header: string; body: string }> {
  const blocks: Array<{ header: string; body: string }> = [];
  const locationRegex = /location\s+([^{]+)\{/g;
  let match: RegExpExecArray | null;

  while ((match = locationRegex.exec(conf)) !== null) {
    const header = match[1]?.trim() ?? '';
    let depth = 1;
    let idx = locationRegex.lastIndex;
    while (idx < conf.length && depth > 0) {
      if (conf[idx] === '{') depth += 1;
      else if (conf[idx] === '}') depth -= 1;
      idx += 1;
    }
    expect(depth).toBe(0);
    blocks.push({
      header,
      body: conf.slice(locationRegex.lastIndex, idx - 1),
    });
  }

  return blocks;
}

describe('Docker & Docker Compose configuration', () => {
  it('.dockerignore excludes build artifacts, dependencies, VCS metadata, and local files', () => {
    const content = readRepoFile('.dockerignore');
    const lines = new Set(
      content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#')),
    );

    for (const requiredPattern of [
      'node_modules',
      'dist',
      '.git',
      '.github',
      'coverage',
      'playwright-report',
      'test-results',
      '.vite',
      '*.local',
      '.DS_Store',
    ]) {
      expect(lines.has(requiredPattern)).toBe(true);
    }
  });

  it('Dockerfile defines deps, dev, test, builder, and nginx prod stages cleanly', () => {
    const dockerfile = readRepoFile('Dockerfile');

    expect(dockerfile).toMatch(/^FROM\s+node:22-alpine\s+AS\s+deps$/m);
    expect(dockerfile).toMatch(/WORKDIR\s+\/app/);
    expect(dockerfile).toMatch(/COPY\s+package\.json\s+package-lock\.json\s+\.\//);
    expect(dockerfile).toMatch(/RUN\s+npm\s+ci/);

    expect(dockerfile).toMatch(/^FROM\s+deps\s+AS\s+dev$/m);
    expect(dockerfile).toMatch(/EXPOSE\s+5173/);
    expect(dockerfile).toContain('--host');
    expect(dockerfile).toContain('5173');

    expect(dockerfile).toMatch(/^FROM\s+deps\s+AS\s+test$/m);
    expect(dockerfile).toMatch(/RUN\s+apk\s+add\s+--no-cache\s+bash\s+git\s+python3/);
    expect(dockerfile).toContain(
      'npm run typecheck && npm run validate:packs && npm run test && npm run build',
    );

    expect(dockerfile).toMatch(/^FROM\s+deps\s+AS\s+builder$/m);
    expect(dockerfile).toMatch(/ARG\s+VITE_BASE_PATH=\.\//);
    expect(dockerfile).toMatch(/ENV\s+VITE_BASE_PATH=\$\{VITE_BASE_PATH\}/);
    expect(dockerfile).toMatch(/RUN\s+npm\s+run\s+validate:packs\s+&&\s+npm\s+run\s+build/);

    expect(dockerfile).toMatch(/^FROM\s+nginx:1\.27-alpine\s+AS\s+prod$/m);
    expect(dockerfile).toMatch(
      /COPY\s+docker\/nginx\.conf\s+\/etc\/nginx\/conf\.d\/default\.conf/,
    );
    expect(dockerfile).toMatch(
      /COPY\s+--from=builder\s+\/app\/dist\s+\/usr\/share\/nginx\/html/,
    );
    expect(dockerfile).toMatch(/EXPOSE\s+8080/);
    expect(dockerfile).toMatch(/HEALTHCHECK[\s\S]*wget\s+-qO-\s+http:\/\/127\.0\.0\.1:8080\/healthz/);
  });

  it('docker-compose.yml wires app (default), dev (profile), and test (profile) services', () => {
    const compose = readRepoFile('docker-compose.yml');

    expect(compose).not.toMatch(/^version:/m);
    expect(compose).toMatch(/^services:/m);

    // Split top-level service blocks (2-space indent under services:)
    const appMatch = compose.match(/\n\s{2}app:\n([\s\S]*?)(?=\n\s{2}\w+:|$)/);
    const devMatch = compose.match(/\n\s{2}dev:\n([\s\S]*?)(?=\n\s{2}\w+:|$)/);
    const testMatch = compose.match(/\n\s{2}test:\n([\s\S]*?)(?=\n\s{2}\w+:|$)/);

    expect(appMatch?.[1]).toBeTruthy();
    expect(devMatch?.[1]).toBeTruthy();
    expect(testMatch?.[1]).toBeTruthy();

    const appBlock = appMatch![1]!;
    expect(appBlock).not.toContain('profiles:');
    expect(appBlock).toMatch(/target:\s*prod/);
    expect(appBlock).toContain('VITE_BASE_PATH: ${VITE_BASE_PATH:-/mathmate/}');
    expect(appBlock).toContain('"127.0.0.1:${MATHMATE_PORT:-5445}:8080"');
    const digest = crypto.createHash('sha256').update('mathmate').digest('hex');
    const derivedPort = 1000 + (parseInt(digest.slice(0, 8), 16) % 9000);
    expect(derivedPort).toBe(5445);
    expect(appBlock).toContain('http://127.0.0.1:8080/healthz');

    const devBlock = devMatch![1]!;
    expect(devBlock).toMatch(/profiles:\s*\[\s*["']?dev["']?\s*\]/);
    expect(devBlock).toMatch(/target:\s*dev/);
    expect(devBlock).toContain('VITE_BASE_PATH: ${VITE_BASE_PATH:-/mathmate/}');
    expect(devBlock).toContain('"127.0.0.1:${MATHMATE_DEV_PORT:-5173}:5173"');
    expect(devBlock).toContain('.:/app');
    expect(devBlock).toContain('/app/node_modules');

    const testBlock = testMatch![1]!;
    expect(testBlock).toMatch(/profiles:\s*\[\s*["']?test["']?\s*\]/);
    expect(testBlock).toMatch(/target:\s*test/);
    expect(testBlock).toContain(
      'npm run typecheck && npm run validate:packs && npm run test && npm run build',
    );
  });

  it('docker/nginx.conf maintains exact PWA cache-header parity with public/_headers on both / and /mathmate/ and preserves security headers', () => {
    const headersRaw = readRepoFile('public/_headers');
    const nginxConf = readRepoFile('docker/nginx.conf');

    const cfRules = parseCloudflareHeaders(headersRaw);
    expect(cfRules.size).toBeGreaterThanOrEqual(5);

    const locations = extractNginxLocationBlocks(nginxConf);
    expect(locations.length).toBeGreaterThanOrEqual(15);

    // Server essentials
    expect(nginxConf).toMatch(/listen\s+8080;/);
    expect(nginxConf).toMatch(/absolute_redirect\s+off;/);
    expect(nginxConf).toMatch(/root\s+\/usr\/share\/nginx\/html;/);
    expect(nginxConf).toMatch(/gzip\s+on;/);
    expect(nginxConf).toContain('text/css');
    expect(nginxConf).toContain('application/javascript');
    expect(nginxConf).toContain('application/json');
    expect(nginxConf).toContain('application/manifest+json');
    expect(nginxConf).toContain('image/svg+xml');

    // Do not duplicate text/html inside gzip_types (Nginx compresses text/html implicitly)
    const gzipTypesMatch = nginxConf.match(/gzip_types([\s\S]*?);/);
    expect(gzipTypesMatch?.[1]).toBeTruthy();
    expect(gzipTypesMatch![1]).not.toContain('text/html');

    // Healthcheck endpoints (root & subpath)
    for (const healthHeader of ['= /healthz', '= /mathmate/healthz']) {
      const healthBlock = locations.find((b) => b.header === healthHeader);
      expect(healthBlock).toBeDefined();
      expect(healthBlock!.body).toContain('text/plain');
      expect(healthBlock!.body).toContain('Cache-Control "no-store" always;');
      expect(healthBlock!.body).toMatch(/return\s+200\s+"ok\\n";/);
    }

    // Relative trailing-slash redirect for /mathmate -> /mathmate/
    const redirectBlock = locations.find((b) => b.header === '= /mathmate');
    expect(redirectBlock).toBeDefined();
    expect(redirectBlock!.body).toMatch(/return\s+301\s+\/mathmate\/;/);

    // Root SPA fallback
    const rootSpaBlock = locations.find((b) => b.header === '/');
    expect(rootSpaBlock).toBeDefined();
    expect(rootSpaBlock!.body).toMatch(/try_files\s+\$uri\s+\$uri\/\s+\/index\.html;/);

    // Subpath SPA fallback via alias + named location
    const subpathSpaBlock = locations.find((b) => b.header === '^~ /mathmate/');
    expect(subpathSpaBlock).toBeDefined();
    expect(subpathSpaBlock!.body).toContain('alias /usr/share/nginx/html/;');
    expect(subpathSpaBlock!.body).toMatch(/try_files\s+\$uri\s+\$uri\/\s+@spa_fallback;/);

    const namedFallbackBlock = locations.find((b) => b.header === '@spa_fallback');
    expect(namedFallbackBlock).toBeDefined();
    expect(namedFallbackBlock!.body).toContain('root /usr/share/nginx/html;');
    expect(namedFallbackBlock!.body).toMatch(/rewrite\s+\^\s+\/index\.html\s+break;/);
    expect(namedFallbackBlock!.body).toContain('Cache-Control "no-cache"');

    // Manifest MIME type on both root and subpath
    for (const manifestHeader of ['= /manifest.webmanifest', '= /mathmate/manifest.webmanifest']) {
      const manifestBlock = locations.find((b) => b.header === manifestHeader);
      expect(manifestBlock).toBeDefined();
      expect(manifestBlock!.body).toContain('application/manifest+json');
    }
    const subpathManifestBlock = locations.find((b) => b.header === '= /mathmate/manifest.webmanifest');
    expect(subpathManifestBlock!.body).toContain('alias /usr/share/nginx/html/manifest.webmanifest;');

    // Parity with every rule in public/_headers for both / and /mathmate/
    for (const [routePath, cacheControl] of cfRules.entries()) {
      if (routePath === '/assets/*') {
        const rootAssetsBlock = locations.find((b) => b.header === '^~ /assets/');
        expect(rootAssetsBlock).toBeDefined();
        expect(rootAssetsBlock!.body).toContain(`Cache-Control "${cacheControl}";`);
        expect(rootAssetsBlock!.body).not.toMatch(/Cache-Control[^;]*always/);
        expect(rootAssetsBlock!.body).toMatch(/try_files\s+\$uri\s+=404;/);

        const subpathAssetsBlock = locations.find((b) => b.header === '^~ /mathmate/assets/');
        expect(subpathAssetsBlock).toBeDefined();
        expect(subpathAssetsBlock!.body).toContain('alias /usr/share/nginx/html/assets/;');
        expect(subpathAssetsBlock!.body).toContain(`Cache-Control "${cacheControl}";`);
        expect(subpathAssetsBlock!.body).not.toMatch(/Cache-Control[^;]*always/);
        expect(subpathAssetsBlock!.body).toMatch(/try_files\s+\$uri\s+=404;/);
      } else {
        const rootRouteBlock = locations.find((b) => b.header === `= ${routePath}`);
        expect(rootRouteBlock).toBeDefined();
        expect(rootRouteBlock!.body).toContain(`Cache-Control "${cacheControl}"`);

        const subpathRouteBlock = locations.find((b) => b.header === `= /mathmate${routePath}`);
        expect(subpathRouteBlock).toBeDefined();
        expect(subpathRouteBlock!.body).toContain(`alias /usr/share/nginx/html${routePath};`);
        expect(subpathRouteBlock!.body).toContain(`Cache-Control "${cacheControl}"`);
      }
    }

    // Security headers must be present at server level and repeated in every location using add_header
    expect(nginxConf).toContain('add_header X-Content-Type-Options "nosniff" always;');
    expect(nginxConf).toContain('add_header Referrer-Policy "strict-origin-when-cross-origin" always;');
    for (const block of locations) {
      if (block.body.includes('add_header')) {
        expect(block.body).toContain('add_header X-Content-Type-Options "nosniff" always;');
        expect(block.body).toContain(
          'add_header Referrer-Policy "strict-origin-when-cross-origin" always;',
        );
      }
    }
  });
});
