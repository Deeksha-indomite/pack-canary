// Pack Canary. Run at the Git root. Compares committed policies, never the worktree.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';

const probes = [
  '.env', '.env.local', '.env.production', '.env.staging',
  'credentials.json', 'service-account.json', 'private.pem', 'id_rsa',
];
const policyNames = ['package.json', '.gitignore', '.npmignore'];

// Do not pass project npm settings, Node options or credentials to child processes.
function runner(home) {
  const env = {
    PATH: process.env.PATH, HOME: home, LANG: 'C',
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull, GIT_TERMINAL_PROMPT: '0',
    npm_config_cache: join(home, 'cache'), npm_config_update_notifier: 'false',
  };
  return (tool, args, { cwd, input, ok = [0] } = {}) => {
    const result = spawnSync(tool, args, {
      cwd, env, input, encoding: 'utf8', timeout: 20_000, maxBuffer: 2 ** 20,
    });
    // Raw stderr or parsed values could contain repository data. Only log our own text.
    if (result.error || !ok.includes(result.status)) {
      const reason = result.error?.code ?? result.signal ?? ('exit ' + result.status);
      throw new Error(tool + ' ' + args[0] + ' failed (' + reason + '). Check the tools and Git revisions.');
    }
    return result.stdout;
  };
}

function readPolicy(run, ref) {
  const sha = run('git', ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
  const entries = run('git', ['ls-tree', '-z', sha, '--', ...policyNames]);
  const policy = new Map();
  const list = entries.split('\0').filter(Boolean);
  if (!list.some(entry => entry.endsWith('\tpackage.json'))) return null;
  for (const entry of list) {
    const [info, name] = entry.split('\t');
    const [mode, , oid] = info.split(' ');
    if (!['100644', '100755'].includes(mode)) {
      throw new Error('Expected a regular file at ' + name + '.');
    }
    policy.set(name, run('git', ['cat-file', 'blob', oid]));
  }
  let pkg;
  try {
    pkg = JSON.parse(policy.get('package.json').replace(/^\uFEFF/, ''));
  } catch {
    throw new Error('Invalid JSON in a root package.json. Check both revisions.');
  }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw new Error('Invalid package.json object.');
  if (pkg.private === true || !pkg.name || !pkg.version) return null;
  if (pkg.files !== undefined && (!Array.isArray(pkg.files) || pkg.files.some(f => typeof f !== 'string'))) {
    throw new Error('Expected an array of strings in package.json files.');
  }
  // Retain only the packaging allowlist. Never copy scripts, dependencies or .npmrc.
  return { policy, files: pkg.files };
}

function rehearse(run, snapshot, cwd) {
  mkdirSync(cwd);
  const manifest = { name: 'pack-canary-rehearsal', version: '0.0.0', files: snapshot.files };
  writeFileSync(join(cwd, 'package.json'), JSON.stringify(manifest));
  for (const name of ['.gitignore', '.npmignore']) {
    if (snapshot.policy.has(name)) writeFileSync(join(cwd, name), snapshot.policy.get(name));
  }
  for (const name of probes) writeFileSync(join(cwd, name), 'Synthetic Pack Canary test file\n');

  run('git', ['init', '--quiet'], { cwd });
  const ignored = new Set(run('git', ['check-ignore', '--no-index', '--stdin'], {
    cwd, input: probes.join('\n') + '\n', ok: [0, 1],
  }).split('\n'));
  const output = run('npm', [
    'pack', '--dry-run', '--ignore-scripts', '--offline', '--json', '--loglevel=error', '--workspaces=false',
  ], { cwd });
  let files;
  try {
    // npm 11 returns an array. npm 12 keys each result by package name.
    const packages = JSON.parse(output);
    files = (Array.isArray(packages) ? packages[0] : packages[manifest.name])?.files;
  } catch { /* handled below */ }
  if (!Array.isArray(files) || !files.some(f => f?.path === 'package.json')) {
    throw new Error('Unexpected npm pack output. Check the npm version.');
  }
  return { ignored, packed: new Set(files.map(f => f.path)) };
}

function location(before, after) {
  const file = JSON.stringify(before.files) !== JSON.stringify(after.files)
    ? 'package.json' : '.npmignore';
  if (!after.policy.has(file)) return { file: 'package.json', line: 1 };
  const oldLines = (before.policy.get(file) ?? '').split('\n');
  const newLines = after.policy.get(file).split('\n');
  const filesKey = newLines.findIndex(line => /^\s*"files"\s*:/.test(line));
  if (file === 'package.json' && filesKey !== -1) return { file, line: filesKey + 1 };
  const changed = newLines.findIndex((line, i) => line !== oldLines[i]);
  const lastLine = Math.max(1, newLines.length - Number(newLines.at(-1) === ''));
  return { file, line: changed === -1 ? lastLine : Math.min(changed + 1, lastLine) };
}

function check(home) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--base' || !args[1])) {
    throw new Error('Usage: node src/check.mjs [--base <commit>]');
  }
  const run = runner(home);
  const after = readPolicy(run, 'HEAD');
  if (!after) return skip('No eligible npm package at the repository root.');
  const base = args[1] || process.env.CHAINGUARD_BASE_REVISION;
  if (!base) return skip('No PR base. To compare locally, use --base <commit>.');
  const before = readPolicy(run, base);
  if (!before) return skip('No comparable npm package in the base commit.');

  const oldState = rehearse(run, before, join(home, 'base'));
  const newState = rehearse(run, after, join(home, 'head'));
  const hidden = probes.filter(p => newState.ignored.has(p));
  const added = hidden.filter(p => !oldState.packed.has(p) && newState.packed.has(p));
  const existing = hidden.filter(p => oldState.packed.has(p) && newState.packed.has(p));
  if (!added.length) {
    console.log('PASS | No newly packed Git-ignored canaries. Checked ' + probes.length +
      ' names, ' + hidden.length + ' ignored by Git, ' + existing.length + ' already packed.');
    return 0;
  }
  const { file, line } = location(before, after);
  const advice = after.files !== undefined
    ? 'Narrow the package.json files list to the build outputs you intend to ship.'
    : 'Append these exclusions to .npmignore: ' + added.map(p => '/' + p).join(' ') + ' (one per line).';
  const summary = 'npm would now pack ' + added.join(', ') + ' if present, despite Git ignoring them.';
  console.log('FAIL | ' + summary);
  console.log('::error file=' + file + ',line=' + line + ',title=Pack Canary::' + summary + ' ' + advice);
  console.log('::sandbox-summary::');
  console.log('### Pack Canary · simulated release\n');
  console.log('| Synthetic file | Git on PR | Base tarball | PR tarball |');
  console.log('| --- | --- | --- | --- |');
  for (const p of added) console.log('| `' + p + '` | ignored | excluded | **included** |');
  if (!before.policy.has('.npmignore') && after.policy.has('.npmignore') && after.files === undefined) {
    console.log('\nAdding a root `.npmignore` turns off npm’s fallback to the root `.gitignore`.');
  }
  console.log('\n' + advice + '\n\nDry run with synthetic files only. This predicts what could ship. It does not detect a real secret.');
  console.log('::end-sandbox-summary::');
  return 1;
}

function skip(message) {
  console.log('SKIP | ' + message);
  return 0;
}

let home;
try {
  home = mkdtempSync(join(tmpdir(), 'pack-canary-'));
  process.exitCode = check(home);
} catch (error) {
  console.error('ERROR | ' + error.message);
  process.exitCode = 2;
} finally {
  if (home) rmSync(home, { recursive: true, force: true });
}
