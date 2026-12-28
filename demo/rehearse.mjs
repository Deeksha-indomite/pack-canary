// Run with "node demo/rehearse.mjs" from the project root.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';

// Keep the rehearsal isolated even when launched from a Git hook.
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (key.startsWith('GIT_')) delete env[key];
}
env.GIT_CONFIG_NOSYSTEM = '1';
env.GIT_CONFIG_GLOBAL = devNull;
const repo = mkdtempSync(join(tmpdir(), 'pack-canary-demo-'));

function git(...args) {
  return execFileSync('git', [
    '-c', 'user.name=Local Rehearsal', '-c', 'user.email=demo@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', `core.hooksPath=${devNull}`, ...args,
  ], { cwd: repo, env, encoding: 'utf8' }).trim();
}

function commit(message) {
  git('add', '--', '.');
  git('commit', '--quiet', '-m', message);
}

function check(base, expectedCode, expectedVerdict) {
  // This project bundles a single literal script. Exercise the copied workflow itself.
  const yaml = readFileSync(join(repo, '.chainguard/ci/pack-canary.yaml'), 'utf8');
  const script = yaml.split('    script: |\n')[1].replace(/^      /gm, '');
  const result = spawnSync('sh', ['-e', '-c', script], {
    cwd: repo, encoding: 'utf8', env: { ...env, CHAINGUARD_BASE_REVISION: base },
  });
  if (result.error) throw result.error;
  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);
  // An unrelated command failure or a skipped check would spoil the rehearsal.
  if (result.status !== expectedCode || !(result.stdout + result.stderr).includes(expectedVerdict)) {
    throw new Error(`Expected ${expectedVerdict} with exit ${expectedCode}, got exit ${result.signal ?? result.status}`);
  }
}

try {
  console.log('Local rehearsal in a temporary Git repo. No real secrets, PR or publish.');
  git('init', '--quiet', '--template=', '-b', 'main');
  cpSync(new URL('../.chainguard/', import.meta.url), join(repo, '.chainguard'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), '{"name":"pack-canary-demo","version":"1.0.0"}\n');
  writeFileSync(join(repo, 'index.js'), 'module.exports = (a, b) => a + b;\n');
  mkdirSync(join(repo, 'tests'));
  writeFileSync(join(repo, 'tests/add.js'), "require('node:assert').equal(require('..')(1, 2), 3);\n");
  writeFileSync(join(repo, '.gitignore'), '.env*\n');
  commit('Start with .env files excluded by the Git ignore rule');
  const base = git('rev-parse', 'HEAD');

  // Both pushes compare against main, just like two updates to the same PR.
  git('switch', '--quiet', '-c', 'omit-tests');
  console.log('\n1. Add tests/ to a new .npmignore. npm stops using the .gitignore fallback.');
  writeFileSync(join(repo, '.npmignore'), 'tests/\n');
  commit('Leave tests out of the npm package');
  check(base, 1, 'FAIL');

  console.log('\n2. Keep tests/ and add .env* to .npmignore. The Check stays unchanged.');
  writeFileSync(join(repo, '.npmignore'), 'tests/\n.env*\n');
  commit('Keep local environment files out of the npm package too');
  check(base, 0, 'PASS');
  console.log('\nRehearsal passed. The first change failed and the fix passed.');
} finally {
  rmSync(repo, { recursive: true, force: true });
}
