import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const check = fileURLToPath(new URL('../src/check.mjs', import.meta.url));
const manifest = { name: 'canary-test-fixture', version: '1.0.0' };
const ignored = '.env*\ncredentials.json\n';

// Each fixture is an independent repo. The checker lives outside it, as it
// would when testing an unfamiliar package from a separate checkout.
function repository(t, initial = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'pack-canary-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = {
    PATH: process.env.PATH,
    HOME: cwd,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: devNull,
  };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  git('init', '--quiet', '--initial-branch=main');
  git('config', 'user.name', 'Canary Test');
  git('config', 'user.email', 'canary@example.invalid');

  function commit(files) {
    for (const [path, value] of Object.entries(files)) {
      if (value === null) continue;
      const content = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
      writeFileSync(join(cwd, path), content);
      git('add', '--', path);
    }
    git('commit', '--quiet', '-m', 'Update fixture');
    return git('rev-parse', 'HEAD');
  }
  const base = commit({ 'package.json': manifest, '.gitignore': ignored, ...initial });

  function run(expected, ...args) {
    const result = spawnSync(process.execPath, [check, ...args], {
      cwd,
      env: args.length ? env : { ...env, CHAINGUARD_BASE_REVISION: base },
      encoding: 'utf8',
      timeout: 30_000,
    });
    if (result.error) throw result.error;
    const output = result.stdout + result.stderr;
    assert.equal(result.status, expected, output);
    return output;
  }
  return { cwd, commit, run };
}

test('a new .npmignore makes previously excluded filenames ship', t => {
  const repo = repository(t);
  repo.commit({ '.npmignore': 'tests/\n' });
  const output = repo.run(1);
  assert.match(output, /FAIL/);
  assert.match(output, /::error file=\.npmignore,line=1\b/);
  assert.match(output, /\.env\.production/);
  assert.match(output, /credentials\.json/);
});

test('the same base passes after the packaging policy is fixed', t => {
  const repo = repository(t);
  repo.commit({ '.npmignore': 'tests/\n' });
  repo.commit({ '.npmignore': 'tests/\n' + ignored });
  assert.match(repo.run(0), /^PASS/);
});

test('an explicit files allowlist keeps probes out despite an empty .npmignore', t => {
  const repo = repository(t, { 'package.json': { ...manifest, files: ['dist/'] } });
  repo.commit({ '.npmignore': '' });
  assert.match(repo.run(0, '--base', 'HEAD^'), /^PASS/);
});

test('removing the files allowlist points to package.json', t => {
  const repo = repository(t, {
    'package.json': { ...manifest, files: ['dist/'] },
    '.npmignore': 'tests/\n',
  });
  repo.commit({ 'package.json': manifest });
  const output = repo.run(1, '--base', 'HEAD^');
  assert.match(output, /::error file=package\.json,line=[1-9]\d*\b/);
  assert.match(output, /\.env\.local/);
});

test('an unchanged exposure does not block an unrelated policy change', t => {
  const repo = repository(t, { '.npmignore': 'tests/\n' });
  repo.commit({ '.npmignore': 'tests/\ndocs/\n' });
  assert.match(repo.run(0), /^PASS/);
});

test('a PR with both new and pre-existing exposures only flags the new one', t => {
  const repo = repository(t, { '.npmignore': '.env.production\n' });
  repo.commit({ '.npmignore': 'tests/\n' });
  const output = repo.run(1);
  assert.match(output, /\.env\.production/);
  assert.doesNotMatch(output, /^::error .*credentials\.json/m);
});

test('newly included paths outside the Git ignore policy do not trigger a finding', t => {
  const repo = repository(t, { '.gitignore': 'build/\n', '.npmignore': ignored });
  repo.commit({ '.npmignore': 'tests/\n' });
  assert.match(repo.run(0), /^PASS/);
});

for (const [kind, pkg] of [['missing', null], ['private', { ...manifest, private: true }]]) {
  test(`a ${kind} root package is skipped`, t => {
    const repo = repository(t, { 'package.json': pkg });
    repo.commit({ '.npmignore': 'tests/\n' });
    assert.match(repo.run(0), /^SKIP/);
  });
}

test('a bad base revision is an operational error, never a clean result', t => {
  const repo = repository(t);
  repo.commit({ '.npmignore': 'tests/\n' });
  assert.match(repo.run(2, '--base', 'does-not-exist'), /ERROR/);
});

test('only committed policy counts, with no package hooks or local env contents in logs', t => {
  const repo = repository(t, {
    'package.json': { ...manifest, scripts: { prepack: 'node -e "process.exit(87)"' } },
  });
  repo.commit({ '.npmignore': '' });
  const local = join(repo.cwd, '.env.local');
  const dummy = 'CANARY_TEST=synthetic-test-value-only';
  writeFileSync(local, dummy);
  writeFileSync(join(repo.cwd, '.npmignore'), ignored);
  const output = repo.run(1);
  assert.match(output, /\.env\.local/);
  assert.doesNotMatch(output, /synthetic-test-value-only/);
  assert.equal(readFileSync(local, 'utf8'), dummy);
});

test('taking the old exclusion out of an existing .npmignore identifies the change', t => {
  const repo = repository(t, { '.npmignore': 'tests/\n.env.production\ndocs/\n' });
  repo.commit({ '.npmignore': 'tests/\ndocs/\n' });
  assert.match(repo.run(1), /::error file=\.npmignore,line=2\b.*\.env\.production/);
});

test('a malformed manifest produces an error without echoing its contents', t => {
  const repo = repository(t);
  repo.commit({ 'package.json': '{"name": "do-not-echo", ' });
  const log = repo.run(2);
  assert.match(log, /ERROR.*Invalid JSON/);
  assert.doesNotMatch(log, /do-not-echo/);
});

test('an allowlist that newly includes a canary identifies the files key', t => {
  const repo = repository(t, { 'package.json': { ...manifest, files: ['dist'] } });
  repo.commit({ 'package.json': { ...manifest, version: '1.1.0', files: ['dist', '.env.local'] } });
  const output = repo.run(1);
  assert.match(output, /::error file=package.json,line=4\b.*\.env\.local/);
});
