import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditDistDirectory } from '../../scripts/verify-pwa.mjs';

describe('real-runtime Vite PWA builds & deployment config', () => {
  const repoRoot = process.cwd();
  const viteBin = path.join(repoRoot, 'node_modules', '.bin', 'vite');

  it('builds relative (./) and GitHub Pages (/mathmate/) bundles with full Workbox precache', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mathmate-pwa-build-'));

    try {
      const defaultOut = path.join(tmpRoot, 'default-dist');
      execFileSync(viteBin, ['build', '--outDir', defaultOut, '--emptyOutDir'], {
        cwd: repoRoot,
        env: { ...process.env, VITE_BASE_PATH: '' },
        stdio: 'pipe',
      });

      const defaultAudit = auditDistDirectory(defaultOut, { expectedBase: './' });
      expect(defaultAudit.totalEntries).toBeGreaterThanOrEqual(68);
      expect(defaultAudit.woff2Count).toBeGreaterThanOrEqual(19);
      expect(defaultAudit.mainJsBytes).toBeGreaterThan(1_500_000);
      expect(defaultAudit.manifestStartUrl).toBe('.');
      expect(defaultAudit.manifestScope).toBe('.');

      const subpathOut = path.join(tmpRoot, 'subpath-dist');
      execFileSync(viteBin, ['build', '--outDir', subpathOut, '--emptyOutDir'], {
        cwd: repoRoot,
        env: { ...process.env, VITE_BASE_PATH: '/mathmate/' },
        stdio: 'pipe',
      });

      const subpathAudit = auditDistDirectory(subpathOut, { expectedBase: '/mathmate/' });
      expect(subpathAudit.totalEntries).toBe(defaultAudit.totalEntries);
      expect(subpathAudit.woff2Count).toBe(defaultAudit.woff2Count);
      expect(subpathAudit.manifestStartUrl).toBe('/mathmate/');
      expect(subpathAudit.manifestScope).toBe('/mathmate/');

      const subpathManifest = JSON.parse(
        fs.readFileSync(path.join(subpathOut, 'manifest.webmanifest'), 'utf8'),
      );
      expect(subpathManifest.icons.map((i: { src: string }) => i.src)).toEqual([
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-512x512.png',
      ]);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 30_000);

  it('ships valid GitHub Pages deploy workflow and Cloudflare Pages _headers', () => {
    const deployPath = path.join(repoRoot, '.github', 'workflows', 'deploy.yml');
    expect(fs.existsSync(deployPath)).toBe(true);
    const deployYml = fs.readFileSync(deployPath, 'utf8');
    expect(deployYml).toContain('npm run validate:packs');
    expect(deployYml).toContain('VITE_BASE_PATH: /mathmate/');
    expect(deployYml).toContain('actions/upload-pages-artifact@v3');
    expect(deployYml).toContain('actions/deploy-pages@v4');

    const headersPath = path.join(repoRoot, 'public', '_headers');
    expect(fs.existsSync(headersPath)).toBe(true);
    const headersText = fs.readFileSync(headersPath, 'utf8');
    expect(headersText).toContain('/sw.js');
    expect(headersText).toContain('no-cache');
    expect(headersText).toContain('/assets/*');
    expect(headersText).toContain('immutable');
  });
});
