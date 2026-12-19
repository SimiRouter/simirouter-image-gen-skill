import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, rmSync, existsSync, realpathSync, readFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

function fixture(t, script) {
  const root = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'simirouter-launcher-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = path.join(root, 'skill space', 'scripts');
  const cwd = path.join(root, 'work space');
  const cache = path.join(root, 'cache');
  mkdirSync(scripts, { recursive: true });
  mkdirSync(cwd);
  const launcher = path.join(scripts, script);
  copyFileSync(new URL('../scripts/' + script, import.meta.url), launcher);
  writeFileSync(path.join(scripts, 'image-gen.mjs'), `
    console.log(JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));
    process.exitCode = 17;
  `);
  return { root, scripts, cwd, cache, launcher };
}

const args = ['--prompt', 'mountains and rain', '--style', '[a] b', '--out', 'a trailing\\', '--font', '', '--size', 'a"b'];

function verify(result, cwd) {
  assert.ifError(result.error);
  assert.equal(result.status, 17, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), { cwd, args });
}

test('PowerShell launcher runs the bundled executable without Node on PATH and preserves arguments and exit code', {
  skip: process.platform !== 'win32',
}, t => {
  const { scripts, cwd, cache, launcher } = fixture(t, 'run.ps1');
  const system32 = path.join(process.env.SystemRoot, 'System32');
  const powershell = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const runtime = path.resolve(scripts, '..', 'runtime');
  mkdirSync(runtime);
  copyFileSync(process.execPath, path.join(runtime, 'node.exe'));
  const env = { ...process.env, Path: system32, SIMIROUTER_RUNTIME_CACHE: cache, SIMIROUTER_OFFLINE: '1' };
  delete env.PATH;
  const quoted = [launcher, ...args].map(value => "'" + value.replaceAll("'", "''") + "'").join(' ');
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '& ' + quoted + '; exit $LASTEXITCODE'], { cwd, env, encoding: 'utf8', timeout: 45000 });
  verify(result, cwd);
});

test('PowerShell launcher refuses runtime download in offline mode and reuses a cached Node', {
  skip: process.platform !== 'win32',
}, t => {
  const { cwd, cache, launcher } = fixture(t, 'run.ps1');
  const system32 = path.join(process.env.SystemRoot, 'System32');
  const powershell = path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const env = { ...process.env, Path: system32, SIMIROUTER_RUNTIME_CACHE: cache, SIMIROUTER_OFFLINE: '1' };
  delete env.PATH;
  const run = () => spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', launcher], { cwd, env, encoding: 'utf8', timeout: 45000 });
  const missing = run();
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /downloads disabled/);
  assert.equal(existsSync(cache), false);
  const release = /\$version = '([^']+)'/.exec(String(readLauncher('run.ps1')))[1];
  const directory = path.join(cache, 'node-v' + release + '-win-' + process.arch);
  mkdirSync(directory, { recursive: true });
  copyFileSync(process.execPath, path.join(directory, 'node.exe'));
  const cached = run();
  assert.equal(cached.status, 17, cached.stderr);
  assert.deepEqual(JSON.parse(cached.stdout.trim()), { cwd, args: [] });
});

function readLauncher(name) {
  return readFileSync(new URL('../scripts/' + name, import.meta.url), 'utf8');
}

test('POSIX launcher preserves arguments, working directory and exit code with a bundled runtime', {
  skip: process.platform === 'win32',
}, t => {
  const { scripts, cwd, cache, launcher } = fixture(t, 'run.sh');
  const runtime = path.resolve(scripts, '..', 'runtime');
  mkdirSync(runtime);
  copyFileSync(process.execPath, path.join(runtime, 'node'));
  chmodSync(path.join(runtime, 'node'), 0o755);
  const result = spawnSync('/bin/sh', [launcher, ...args], {
    cwd, env: { ...process.env, PATH: '/usr/bin:/bin', SIMIROUTER_RUNTIME_CACHE: cache, SIMIROUTER_OFFLINE: '1' },
    encoding: 'utf8', timeout: 45000,
  });
  verify(result, cwd);
});