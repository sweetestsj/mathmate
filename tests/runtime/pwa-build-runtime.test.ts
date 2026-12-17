import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditDistDirectory } from '../../scripts/verify-pwa.mjs';

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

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
    const hasRepoMetadata =
      fs.existsSync(path.join(repoRoot, '.git')) ||
      fs.existsSync(path.join(repoRoot, '.github')) ||
      process.env.GITHUB_ACTIONS === 'true';

    if (hasRepoMetadata) {
      expect(fs.existsSync(deployPath)).toBe(true);
      const deployYml = fs.readFileSync(deployPath, 'utf8');
      expect(deployYml).toContain('npm run validate:packs');
      expect(deployYml).toContain('VITE_BASE_PATH: /mathmate/');
      expect(deployYml).toContain('actions/upload-pages-artifact@v3');
      expect(deployYml).toContain('actions/deploy-pages@v4');
    } else {
      // Inside a .dockerignore-filtered container build, .git and .github are intentionally omitted.
      const dockerignorePath = path.join(repoRoot, '.dockerignore');
      expect(fs.existsSync(dockerignorePath)).toBe(true);
      expect(fs.readFileSync(dockerignorePath, 'utf8')).toMatch(/^\.github$/m);
    }

    const headersPath = path.join(repoRoot, 'public', '_headers');
    expect(fs.existsSync(headersPath)).toBe(true);
    const headersText = fs.readFileSync(headersPath, 'utf8');
    expect(headersText).toContain('/sw.js');
    expect(headersText).toContain('no-cache');
    expect(headersText).toContain('/assets/*');
    expect(headersText).toContain('immutable');
  });

  it('cleans up active child processes, HTTP servers, and temp dirs on SIGTERM and SIGINT', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'mathmate-signal-test-'));

    try {
      const distOut = path.join(tmpRoot, 'dist-root');
      execFileSync(viteBin, ['build', '--outDir', distOut, '--emptyOutDir'], {
        cwd: repoRoot,
        env: { ...process.env, VITE_BASE_PATH: '' },
        stdio: 'pipe',
      });

      const verifyScript = path.join(repoRoot, 'scripts', 'verify-pwa.mjs');
      const stubBrowserScript = path.join(tmpRoot, 'stub-browser.py');

      for (const { signal, expectedCode } of [
        { signal: 'SIGTERM' as const, expectedCode: 143 },
        { signal: 'SIGINT' as const, expectedCode: 130 },
      ]) {
        const sandboxTmp = path.join(tmpRoot, `tmp-${signal}`);
        fs.mkdirSync(sandboxTmp, { recursive: true });
        const markerFile = path.join(tmpRoot, `marker-${signal}.json`);

        fs.writeFileSync(
          stubBrowserScript,
          `import argparse, json, os, signal, sys, time
parser = argparse.ArgumentParser()
parser.add_argument('--root-url', required=True)
parser.add_argument('--subpath-url', required=True)
args = parser.parse_args()
def on_term(signum, _frame):
    with open(${JSON.stringify(markerFile)}, 'w', encoding='utf-8') as f:
        json.dump({'pid': os.getpid(), 'rootUrl': args.root_url, 'subpathUrl': args.subpath_url, 'signal': signum}, f)
    sys.exit(128 + signum)
signal.signal(signal.SIGTERM, on_term)
signal.signal(signal.SIGINT, on_term)
with open(${JSON.stringify(markerFile)}, 'w', encoding='utf-8') as f:
    json.dump({'pid': os.getpid(), 'rootUrl': args.root_url, 'subpathUrl': args.subpath_url, 'signal': None}, f)
print('STUB_READY', flush=True)
while True:
    time.sleep(0.05)
`,
          'utf8',
        );

        const proc = spawn(
          process.execPath,
          [
            verifyScript,
            '--skip-build',
            '--dist-dir',
            distOut,
            '--browser-script',
            stubBrowserScript,
          ],
          {
            cwd: repoRoot,
            env: { ...process.env, TMPDIR: sandboxTmp },
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        );

        await new Promise<void>((resolve, reject) => {
          let stdoutBuf = '';
          let stderrBuf = '';
          const timer = setTimeout(() => {
            reject(new Error(`Timed out waiting for STUB_READY (${signal}); stdout=${stdoutBuf} stderr=${stderrBuf}`));
          }, 15_000);
          proc.stdout.on('data', (chunk: Buffer) => {
            stdoutBuf += chunk.toString('utf8');
            if (stdoutBuf.includes('STUB_READY')) {
              clearTimeout(timer);
              resolve();
            }
          });
          proc.stderr.on('data', (chunk: Buffer) => {
            stderrBuf += chunk.toString('utf8');
          });
          proc.once('exit', (code) => {
            clearTimeout(timer);
            reject(new Error(`verify-pwa exited early (${code}) before STUB_READY; stderr=${stderrBuf}`));
          });
        });

        const readyState = JSON.parse(fs.readFileSync(markerFile, 'utf8')) as {
          pid: number;
          rootUrl: string;
          subpathUrl: string;
          signal: number | null;
        };
        expect(isProcessAlive(readyState.pid)).toBe(true);
        expect(
          fs.readdirSync(sandboxTmp).some((name) => name.startsWith('mathmate-ghpages-dist-')),
        ).toBe(true);

        const onlineResp = await fetch(readyState.rootUrl);
        expect(onlineResp.status).toBe(200);

        proc.kill(signal);

        const exitCode = await new Promise<number | null>((resolve) => {
          proc.once('exit', (code) => resolve(code));
        });
        expect(exitCode).toBe(expectedCode);

        // Child process terminated cleanly and received SIGTERM
        expect(isProcessAlive(readyState.pid)).toBe(false);
        const afterSignal = JSON.parse(fs.readFileSync(markerFile, 'utf8')) as {
          signal: number | null;
        };
        expect(afterSignal.signal).toBe(15);

        // Temp subpath directory cleaned up completely
        expect(
          fs.readdirSync(sandboxTmp).filter((name) => name.startsWith('mathmate-ghpages-dist-')),
        ).toEqual([]);

        // Ephemeral HTTP servers closed cleanly
        await expect(fetch(readyState.rootUrl)).rejects.toThrow();
        await expect(fetch(readyState.subpathUrl)).rejects.toThrow();
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 30_000);
});
