<p align="center">
  <img src=".github/pack-canary-queen.svg" alt="Gold chess queen with a canary cutout" width="88">
</p>
<h1 align="center">Pack Canary</h1>
<p align="center"><strong>Would this pull request put a Git-ignored file in your next npm release?</strong></p>
<p align="center">
  <a href="#try-it-locally">Try it locally</a> ·
  <a href="#add-it-to-your-repository">Install one YAML file</a> ·
  <a href="https://github.com/Deeksha-indomite/pack-canary/pull/3">See the practice PR</a>
</p>

A clean checkout has no `.env.production` file. Running `npm pack --dry-run` there can't tell you what would happen if a maintainer published from a laptop that had one.

Pack Canary is a **Chainguard Check** that creates harmless stand-ins and runs Git and npm against the packaging rules from both commits. It flags names that would **start shipping** with the change. The real files stay on the maintainer's machine.

## One missing asterisk

In [practice PR #3](https://github.com/Deeksha-indomite/pack-canary/pull/3), I deliberately added a root `.npmignore` to exclude tests and a local environment file. Can you see what the first version missed?

```diff
 tests/
-.env
+.env*
```

| Commit | What npm would include if present | Required Chainguard check |
| --- | --- | --- |
| [Add `tests/` and `.env`](https://github.com/Deeksha-indomite/pack-canary/commit/ee2f45d5f29e5b67eb2acc7fa7416eaf7715164d) | `.env.local`, `.env.production`, `.env.staging` | [Failed · see the finding](https://github.com/Deeksha-indomite/pack-canary/runs/162046518000) |
| [Change `.env` to `.env*`](https://github.com/Deeksha-indomite/pack-canary/commit/d07d40ee7fe501e20cb0a886efed738371744796) | None of those three | [Passed · same Check](https://github.com/Deeksha-indomite/pack-canary/runs/162048999704) |

**Why it happens.** For this package, npm [falls back to the root `.gitignore`](https://docs.npmjs.com/cli/v11/using-npm/developers/#keeping-files-out-of-your-package) until a root `.npmignore` appears. The new file replaced the fallback. The exact name `.env` missed its variants.

If your package intentionally ships a safe `.env.example`, the wildcard would exclude that too. Add `!.env.example` after `.env*` and inspect the final packing list.

## Try it locally

Use Linux, macOS or WSL with Git, a POSIX shell, Node.js 24 and npm 11 or 12. No dependency install or Chainguard account is needed for this demo.

```sh
git clone https://github.com/Deeksha-indomite/pack-canary.git
cd pack-canary
node demo/rehearse.mjs
```

Expect **FAIL** followed by **PASS**. The [demo](demo/rehearse.mjs) runs the bundled workflow in a temporary Git repository. Its first commit adds only `tests/` to a new `.npmignore`, so all four environment names appear. The fix adds `.env*`. Both runs use the same base. Nothing is published.

## Add it to your repository

1. [Connect the target repository to Chainguard Checks](https://www.chainguard.dev/docs/chainguard/checks/getting-started). Start a branch in an npm project with a non-private root package, a name and a version.
2. Copy **only [pack-canary.yaml](.chainguard/ci/pack-canary.yaml)**. Choose the destination below. Keep the [two configuration layouts](https://www.chainguard.dev/docs/chainguard/checks/configuration#file-layouts) separate.
3. Run `chainctl checks validate .` from the target root, review the new file, commit it and open a pull request. Check the rehearsal log for a **PASS** with the probe count. A **SKIP** also exits successfully.

| Target repository | Destination |
| --- | --- |
| Fresh setup or existing `.chainguard/ci/` directory | `.chainguard/ci/pack-canary.yaml` |
| Existing `.chainguard/ci.yaml` file | `.chainguard/pack-canary.yaml` |

<details>
<summary>Copy from a local checkout using a POSIX shell</summary>

From the Pack Canary folder, change `target` to your other repository's root. This leaves any existing workflow with the same name untouched.

```sh
target=../your-package
if [ -f "$target/.chainguard/ci.yaml" ]; then
  folder="$target/.chainguard"
else
  folder="$target/.chainguard/ci"
fi
git -C "$target" rev-parse --show-toplevel &&
  mkdir -p "$folder" &&
  cp -n .chainguard/ci/pack-canary.yaml "$folder/" &&
  chainctl checks validate "$target"
```

</details>

<details>
<summary>Copy from a local checkout using Windows PowerShell</summary>

From the Pack Canary folder, change the target path. This example uses `chainctl.exe` in your home folder. If the CLI is on your PATH, use `chainctl checks validate $target` for the last command.

```powershell
$target = (Resolve-Path -LiteralPath '..\your-package' -ErrorAction Stop).Path
if (!(Test-Path -LiteralPath "$target\.git")) { throw "Choose a Git repository root." }
$folder = "$target\.chainguard\ci"
if (Test-Path -LiteralPath "$target\.chainguard\ci.yaml") { $folder = "$target\.chainguard" }
New-Item -ItemType Directory -Force -Path $folder -ErrorAction Stop | Out-Null
if (Test-Path -LiteralPath "$folder\pack-canary.yaml") {
  throw "Workflow already exists. Review the existing file before updating."
} else {
  Copy-Item -LiteralPath '.\.chainguard\ci\pack-canary.yaml' -Destination $folder -ErrorAction Stop
}
& "$HOME\chainctl.exe" checks validate $target
```

</details>

**To block merges**, require **Chainguard Checks (presubmit)** from Chainguard on the default branch. The individual `presubmit / pack-canary / rehearsal` result shows the annotation when a finding occurs. For advisory use, set `advisory: true` next to `timeout` under `rehearsal` in your copy.

### What happened in a second project

I tested the unchanged YAML locally in a separate, synthetic unit conversion library. Only the workflow crossed repositories. The library's root `.gitignore` contained `.env*` and `credentials.json`.

| Change compared with the same base | Local result |
| --- | --- |
| Add the workflow alone | PASS · eight names tested |
| Add `tests/` and `docs/` to a new `.npmignore` | FAIL · four environment names and `credentials.json` |
| Keep both rules and append `.env*` and `credentials.json` | PASS · no new exposures |

This exercise ran the embedded script with Git, Node.js 24 and npm 11.19.1. The hosted runs linked above are from Pack Canary's own repository.

## What the Check covers

A finding requires all three conditions. Git ignores the name on the PR, npm excluded it on the base, and npm includes it on the PR. A finding predicts packaging behavior. It says nothing about whether a real secret exists.

The eight root names are `.env`, `.env.local`, `.env.production`, `.env.staging`, `credentials.json`, `service-account.json`, `private.pem` and `id_rsa`.

| Exit | Meaning |
| --- | --- |
| 0 · PASS | No newly included probes. Existing exposures contribute to a count. |
| 0 · SKIP | No base or comparable root package. Private packages and manifests without a name or version are skipped. |
| 1 · FAIL | Read the policy annotation, before-and-after table and suggested exclusion. |
| 2 · ERROR | The comparison failed. Check the Git reference, tool versions and policy files. |

**Isolation.** The workflow requests `git`, `nodejs-24` and `npm`. It requests no network egress, tokens or credentials. It reads the committed root ignore rules and manifest, copies only the ignore rules and the manifest's `files` allowlist into synthetic packages, and runs `npm pack --dry-run --ignore-scripts --offline`. It never reads the contents of the candidate files.

**Limits.** The model covers root policies and the eight names above. Nested packages, build outputs, mandatory `main` or `bin` inclusions and other package managers are outside its scope. Line annotations can be approximate when multiple rules change. Policy files must be regular files under 1 MiB each.

## Maintain the Check

To compare committed revisions from another project's root, run `node ../pack-canary/src/check.mjs --base main` with the appropriate local base. Chainguard provides `CHAINGUARD_BASE_REVISION` and a test merge at HEAD. Uncommitted changes are ignored.

Edit [src/check.mjs](src/check.mjs) and regenerate the [standalone workflow](.chainguard/ci/pack-canary.yaml) from the Pack Canary root.

```sh
node tools/bundle.mjs
node tools/bundle.mjs --check
node --test tests/check.test.mjs
node demo/rehearse.mjs
chainctl checks validate .
```

The bundler includes the MIT notice. The tests use temporary Git repositories. Validation checks configuration only. Hosted execution needs a connected repository.

## Project history

This is a pre-event prototype for [Checkmate 2027](https://www.wemakedevs.org/hackathons/checkmate), built with assistance from OpenAI Codex. The [Checks examples](https://github.com/erikaheidi/checks-examples) informed the packaging, skip behavior and annotations. The detection logic was written for this project. [PR #2](https://github.com/Deeksha-indomite/pack-canary/pull/2) and [PR #3](https://github.com/Deeksha-indomite/pack-canary/pull/3) were deliberate rehearsals before the event. The root package is a training fixture. Please do not publish it.

[MIT license](LICENSE) · [npm pack](https://docs.npmjs.com/cli/v11/commands/npm-pack/) · [Chainguard annotations](https://www.chainguard.dev/docs/chainguard/checks/configuration#report-errors-and-annotations)
