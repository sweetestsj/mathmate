import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const repoRoot = process.cwd();
const deployScriptPath = path.join(repoRoot, 'scripts/mac-auto-deploy.sh');
const installScriptPath = path.join(repoRoot, 'scripts/install-mac-autodeploy.sh');

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeExecutable(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, { encoding: 'utf8', mode: 0o755 });
  fs.chmodSync(filePath, 0o755);
}

function createBareGitFixture(): {
  bareDir: string;
  cloneDir: string;
  pusherDir: string;
  initialSha: string;
} {
  const root = makeTempDir('mathmate-git-');
  const bareDir = path.join(root, 'origin.git');
  const seedDir = path.join(root, 'seed');
  const cloneDir = path.join(root, 'clone');
  const pusherDir = path.join(root, 'pusher');

  execFileSync('git', ['init', '--bare', '-b', 'main', bareDir], { stdio: 'pipe' });
  execFileSync('git', ['init', '-b', 'main', seedDir], { stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: seedDir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: seedDir, stdio: 'pipe' });
  fs.writeFileSync(path.join(seedDir, 'README.md'), 'v1\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: seedDir, stdio: 'pipe' });
  execFileSync('git', ['commit', '-m', 'initial'], { cwd: seedDir, stdio: 'pipe' });
  execFileSync('git', ['remote', 'add', 'origin', bareDir], { cwd: seedDir, stdio: 'pipe' });
  execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: seedDir, stdio: 'pipe' });
  const initialSha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: seedDir,
    encoding: 'utf8',
  }).trim();

  execFileSync('git', ['clone', '--branch', 'main', bareDir, cloneDir], { stdio: 'pipe' });
  execFileSync('git', ['clone', '--branch', 'main', bareDir, pusherDir], { stdio: 'pipe' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: pusherDir, stdio: 'pipe' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], {
    cwd: pusherDir,
    stdio: 'pipe',
  });

  return { bareDir, cloneDir, pusherDir, initialSha };
}

function pushCommit(pusherDir: string, content: string, message: string): string {
  fs.writeFileSync(path.join(pusherDir, 'README.md'), content, 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: pusherDir, stdio: 'pipe' });
  execFileSync('git', ['commit', '-m', message], { cwd: pusherDir, stdio: 'pipe' });
  execFileSync('git', ['push', 'origin', 'main'], { cwd: pusherDir, stdio: 'pipe' });
  return execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: pusherDir,
    encoding: 'utf8',
  }).trim();
}

function parsePlistWithPython(plistPath: string): Record<string, unknown> {
  const output = execFileSync(
    'python3',
    [
      '-c',
      'import json, plistlib, sys; print(json.dumps(plistlib.load(open(sys.argv[1], "rb"))))',
      plistPath,
    ],
    { encoding: 'utf8' },
  );
  return JSON.parse(output) as Record<string, unknown>;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('macOS LaunchAgent auto-deploy scripts', () => {
  it('both scripts exist, are executable, use strict bash mode, and pass bash -n', () => {
    for (const scriptPath of [deployScriptPath, installScriptPath]) {
      expect(fs.existsSync(scriptPath)).toBe(true);
      const stat = fs.statSync(scriptPath);
      expect(stat.mode & 0o111).toBe(0o111);

      const content = fs.readFileSync(scriptPath, 'utf8');
      expect(content.startsWith('#!/usr/bin/env bash\n')).toBe(true);
      expect(content).toContain('set -euo pipefail');

      const syntax = spawnSync('bash', ['-n', scriptPath], { encoding: 'utf8' });
      expect(syntax.status).toBe(0);
      expect(syntax.stderr).toBe('');
    }

    const deployContent = fs.readFileSync(deployScriptPath, 'utf8');
    expect(deployContent).toContain(
      'export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:${PATH:-}"',
    );
  });

  it('mac-auto-deploy.sh exits 0 gracefully with UTC log when repo or .git is missing', () => {
    const tmp = makeTempDir('mathmate-missing-');
    const lockDir = path.join(tmp, 'autodeploy.lock');
    const missingDir = path.join(tmp, 'does-not-exist');

    const missingResult = spawnSync('bash', [deployScriptPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        MATHMATE_DIR: missingDir,
        MATHMATE_LOCK_DIR: lockDir,
      },
    });
    expect(missingResult.status).toBe(0);
    expect(missingResult.stdout).toMatch(
      /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\] Repository not found/,
    );
    expect(fs.existsSync(lockDir)).toBe(false);

    const noGitDir = path.join(tmp, 'plain-dir');
    fs.mkdirSync(noGitDir);
    const noGitResult = spawnSync('bash', [deployScriptPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        MATHMATE_DIR: noGitDir,
        MATHMATE_LOCK_DIR: lockDir,
      },
    });
    expect(noGitResult.status).toBe(0);
    expect(noGitResult.stdout).toMatch(
      /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\] Repository not found/,
    );
    expect(fs.existsSync(lockDir)).toBe(false);
  });

  it('mac-auto-deploy.sh exits 0 gracefully when docker info fails (e.g. Colima starting)', () => {
    const { cloneDir } = createBareGitFixture();
    const tmp = makeTempDir('mathmate-docker-down-');
    const mockBin = path.join(tmp, 'bin');
    const lockDir = path.join(tmp, 'autodeploy.lock');
    const callsLog = path.join(tmp, 'docker-calls.log');

    writeExecutable(
      path.join(mockBin, 'docker'),
      `#!/usr/bin/env bash
echo "$*" >> "${callsLog}"
if [[ "\${1:-}" == "info" ]]; then
  exit 1
fi
exit 99
`,
    );

    const result = spawnSync('bash', [deployScriptPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${mockBin}:${process.env.PATH ?? ''}`,
        MATHMATE_DIR: cloneDir,
        MATHMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(
      /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\] Docker daemon is not ready yet/,
    );
    expect(fs.readFileSync(callsLog, 'utf8').trim()).toBe('info');
    expect(fs.existsSync(lockDir)).toBe(false);
  });

  it('mac-auto-deploy.sh exits 0 quietly without rebuilding when HEAD == origin/main', () => {
    const { cloneDir } = createBareGitFixture();
    const tmp = makeTempDir('mathmate-unchanged-');
    const mockBin = path.join(tmp, 'bin');
    const lockDir = path.join(tmp, 'autodeploy.lock');
    const callsLog = path.join(tmp, 'docker-calls.log');

    writeExecutable(
      path.join(mockBin, 'docker'),
      `#!/usr/bin/env bash
echo "$*" >> "${callsLog}"
if [[ "\${1:-}" == "info" ]]; then
  exit 0
fi
exit 99
`,
    );

    const result = spawnSync('bash', [deployScriptPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${mockBin}:${process.env.PATH ?? ''}`,
        MATHMATE_DIR: cloneDir,
        MATHMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toBe('');
    expect(fs.readFileSync(callsLog, 'utf8').trim()).toBe('info');
    expect(fs.existsSync(lockDir)).toBe(false);
  });

  it('mac-auto-deploy.sh pulls and invokes docker compose up -d --build --force-recreate when origin/main advances', () => {
    const { cloneDir, pusherDir, initialSha } = createBareGitFixture();
    const newSha = pushCommit(pusherDir, 'v2\n', 'advance main');

    const tmp = makeTempDir('mathmate-advance-');
    const mockBin = path.join(tmp, 'bin');
    const lockDir = path.join(tmp, 'autodeploy.lock');
    const callsLog = path.join(tmp, 'docker-calls.log');

    writeExecutable(
      path.join(mockBin, 'docker'),
      `#!/usr/bin/env bash
printf '%s|%s\\n' "$(pwd)" "$*" >> "${callsLog}"
exit 0
`,
    );

    const result = spawnSync('bash', [deployScriptPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${mockBin}:${process.env.PATH ?? ''}`,
        MATHMATE_DIR: cloneDir,
        MATHMATE_LOCK_DIR: lockDir,
      },
    });

    expect(result.status).toBe(0);
    expect(result.stderr).not.toMatch(/fatal:|error:/i);
    expect(result.stdout).toContain(`${initialSha} -> ${newSha}`);
    expect(result.stdout).toContain(`Deploy complete: now at ${newSha}.`);
    expect(result.stdout).toMatch(/^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\]/m);

    const updatedHead = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: cloneDir,
      encoding: 'utf8',
    }).trim();
    expect(updatedHead).toBe(newSha);
    expect(fs.readFileSync(path.join(cloneDir, 'README.md'), 'utf8')).toBe('v2\n');

    const calls = fs.readFileSync(callsLog, 'utf8').trim().split('\n');
    expect(calls).toHaveLength(2);
    expect(calls[0]?.endsWith('|info')).toBe(true);
    expect(calls[1]).toBe(`${cloneDir}|compose up -d --build --force-recreate`);
    expect(fs.existsSync(lockDir)).toBe(false);
  });

  it('mac-auto-deploy.sh skips when locked by a live PID and recovers stale dead-PID locks', () => {
    const { cloneDir, pusherDir } = createBareGitFixture();
    const newSha = pushCommit(pusherDir, 'v2-lock-recovery\n', 'update');

    const tmp = makeTempDir('mathmate-lock-');
    const mockBin = path.join(tmp, 'bin');
    const lockDir = path.join(tmp, 'autodeploy.lock');
    const callsLog = path.join(tmp, 'docker-calls.log');

    writeExecutable(
      path.join(mockBin, 'docker'),
      `#!/usr/bin/env bash
echo "$*" >> "${callsLog}"
exit 0
`,
    );

    // 1. Live PID (current test process) blocks concurrent deploy cleanly
    fs.mkdirSync(lockDir);
    fs.writeFileSync(path.join(lockDir, 'pid'), `${process.pid}\n`, 'utf8');

    const skipped = spawnSync('bash', [deployScriptPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${mockBin}:${process.env.PATH ?? ''}`,
        MATHMATE_DIR: cloneDir,
        MATHMATE_LOCK_DIR: lockDir,
      },
    });
    expect(skipped.status).toBe(0);
    expect(skipped.stdout).toContain('already active');
    expect(fs.existsSync(callsLog)).toBe(false);
    expect(fs.existsSync(lockDir)).toBe(true);

    // 2. Dead PID (spawn and wait for a short-lived subshell) is recovered cleanly
    const deadPid = execFileSync('bash', ['-c', 'echo $$'], { encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(lockDir, 'pid'), `${deadPid}\n`, 'utf8');

    const recovered = spawnSync('bash', [deployScriptPath], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${mockBin}:${process.env.PATH ?? ''}`,
        MATHMATE_DIR: cloneDir,
        MATHMATE_LOCK_DIR: lockDir,
      },
    });
    expect(recovered.status).toBe(0);
    expect(recovered.stdout).toContain(`Removing stale lock held by dead PID ${deadPid}.`);
    expect(recovered.stdout).toContain(`Deploy complete: now at ${newSha}.`);
    expect(fs.readFileSync(callsLog, 'utf8').trim().split('\n')).toEqual([
      'info',
      'compose up -d --build --force-recreate',
    ]);
    expect(fs.existsSync(lockDir)).toBe(false);
  });

  it('install-mac-autodeploy.sh writes valid XML plist (with XML escaping), repairs +x, reloads launchctl idempotently, supports --dry-run and --uninstall', () => {
    const tmp = makeTempDir('mathmate-install-');
    const fakeHome = path.join(tmp, 'home');
    // Include XML special characters to guard against Bash 5.2 patsub_replacement bugs
    const repoDir = path.join(tmp, "repo & <test> 'math'");
    const scriptCopy = path.join(repoDir, 'scripts/mac-auto-deploy.sh');
    fs.mkdirSync(path.dirname(scriptCopy), { recursive: true });
    fs.copyFileSync(deployScriptPath, scriptCopy);
    fs.chmodSync(scriptCopy, 0o644); // Verify installer restores +x

    const mockBin = path.join(tmp, 'bin');
    const launchctlLog = path.join(tmp, 'launchctl.log');
    const uid = String(process.getuid?.() ?? 0);

    writeExecutable(
      path.join(mockBin, 'launchctl'),
      `#!/usr/bin/env bash
echo "$*" >> "${launchctlLog}"
# Force fallback bootout path when called with two args on bootout
if [[ "\${MOCK_BOOTOUT_FAIL_FIRST:-0}" == "1" && "\${1:-}" == "bootout" && "$#" -eq 3 ]]; then
  exit 3
fi
exit 0
`,
    );

    const launchAgentsDir = path.join(fakeHome, 'Library/LaunchAgents');
    const logsDir = path.join(fakeHome, 'Library/Logs');
    const plistPath = path.join(launchAgentsDir, 'com.mathmate.autodeploy.plist');
    const expectedLogPath = path.join(logsDir, 'mathmate-autodeploy.log');

    const baseEnv = {
      ...process.env,
      HOME: fakeHome,
      PATH: `${mockBin}:${process.env.PATH ?? ''}`,
      MATHMATE_DIR: repoDir,
    };

    // --dry-run makes zero filesystem or launchctl changes
    const dryRun = spawnSync('bash', [installScriptPath, '--dry-run'], {
      encoding: 'utf8',
      env: baseEnv,
    });
    expect(dryRun.status).toBe(0);
    expect(dryRun.stdout).toContain('[dry-run]');
    expect(dryRun.stdout).toContain('com.mathmate.autodeploy');
    expect(dryRun.stdout).toContain('&amp; &lt;test&gt; &apos;math&apos;');
    expect(fs.existsSync(plistPath)).toBe(false);
    expect(fs.existsSync(launchctlLog)).toBe(false);
    expect(fs.statSync(scriptCopy).mode & 0o111).toBe(0);

    // Install with first bootout failing to verify gui/<uid>/<label> fallback
    const install = spawnSync('bash', [installScriptPath], {
      encoding: 'utf8',
      env: { ...baseEnv, MOCK_BOOTOUT_FAIL_FIRST: '1' },
    });
    expect(install.status).toBe(0);
    expect(fs.existsSync(launchAgentsDir)).toBe(true);
    expect(fs.existsSync(logsDir)).toBe(true);
    expect(fs.existsSync(plistPath)).toBe(true);
    expect(fs.statSync(scriptCopy).mode & 0o111).toBe(0o111);

    const rawPlist = fs.readFileSync(plistPath, 'utf8');
    expect(rawPlist).toContain('<string>com.mathmate.autodeploy</string>');
    expect(rawPlist).toContain('<key>RunAtLoad</key>\n  <true/>');
    expect(rawPlist).toContain('<key>StartInterval</key>\n  <integer>60</integer>');
    expect(rawPlist).toContain('mathmate-autodeploy.log');
    expect(rawPlist).toContain('&amp; &lt;test&gt; &apos;math&apos;');

    const parsed = parsePlistWithPython(plistPath);
    expect(parsed.Label).toBe('com.mathmate.autodeploy');
    expect(parsed.ProgramArguments).toEqual(['/bin/bash', scriptCopy]);
    expect(parsed.WorkingDirectory).toBe(repoDir);
    expect(parsed.EnvironmentVariables).toEqual({ MATHMATE_DIR: repoDir });
    expect(parsed.RunAtLoad).toBe(true);
    expect(parsed.StartInterval).toBe(60);
    expect(parsed.StandardOutPath).toBe(expectedLogPath);
    expect(parsed.StandardErrorPath).toBe(expectedLogPath);

    const firstCalls = fs.readFileSync(launchctlLog, 'utf8').trim().split('\n');
    expect(firstCalls).toEqual([
      `bootout gui/${uid} ${plistPath}`,
      `bootout gui/${uid}/com.mathmate.autodeploy`,
      `bootstrap gui/${uid} ${plistPath}`,
    ]);

    // Re-install is idempotent (clean bootout + bootstrap)
    fs.writeFileSync(launchctlLog, '', 'utf8');
    const reinstall = spawnSync('bash', [installScriptPath], {
      encoding: 'utf8',
      env: baseEnv,
    });
    expect(reinstall.status).toBe(0);
    expect(fs.readFileSync(launchctlLog, 'utf8').trim().split('\n')).toEqual([
      `bootout gui/${uid} ${plistPath}`,
      `bootstrap gui/${uid} ${plistPath}`,
    ]);

    // --uninstall cleanly boots out and deletes plist
    fs.writeFileSync(launchctlLog, '', 'utf8');
    const uninstall = spawnSync('bash', [installScriptPath, '--uninstall'], {
      encoding: 'utf8',
      env: baseEnv,
    });
    expect(uninstall.status).toBe(0);
    expect(uninstall.stdout).toContain('Uninstalled com.mathmate.autodeploy');
    expect(fs.existsSync(plistPath)).toBe(false);
    expect(fs.readFileSync(launchctlLog, 'utf8').trim().split('\n')).toEqual([
      `bootout gui/${uid}/com.mathmate.autodeploy`,
    ]);

    // Unknown flag fails closed
    const badFlag = spawnSync('bash', [installScriptPath, '--bogus'], {
      encoding: 'utf8',
      env: baseEnv,
    });
    expect(badFlag.status).not.toBe(0);
    expect(badFlag.stderr).toContain('unknown option');
  });
});
