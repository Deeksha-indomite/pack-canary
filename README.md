# Pack Canary

**Would this pull request put a Git-ignored file into your next npm release?**

A maintainer adds `tests/` to a new `.npmignore`. The tests disappear from the package, as intended. But npm also stops using the root `.gitignore` as its fallback. A local `.env.production` could now ship. A clean CI checkout has no such file, so an ordinary dry run can miss the change.

Pack Canary creates harmless files in temporary directories, runs the real Git and npm tools against both commits’ packaging rules and reports **newly included** filenames on the pull request. It never needs the real environment files.

| Local rehearsal | Git ignores `.env.production` | npm would include it | Result |
| --- | --- | --- | --- |
| Base with `.env*` in `.gitignore` | Yes | No | Baseline |
| New `.npmignore` containing only `tests/` | Yes | Yes | Fail at line 1 |
| Keep `tests/` and add `.env*` | Yes | No | Pass |

## Try it in a minute

Use macOS, Linux or WSL with Git, Node.js 24, npm 11 or 12, and a POSIX shell. From this folder run

```sh
node demo/rehearse.mjs
```

The demo copies the workflow into a temporary Git repo, makes two commits on a branch, checks both against the same base and cleans up. Look for **FAIL** followed by **PASS**. The initial mistake is deliberately planted. No dependencies to install, account to connect or registry to contact for this demo. This repository's root manifest is a training fixture. Do not publish it.

## Add it to your repo

First [connect your GitHub repository to Chainguard Checks](https://www.chainguard.dev/docs/chainguard/checks/getting-started). Run the commands below from the Pack Canary folder. Set `target` to a separate checkout where you want the Check. Start a branch in the target first. The commands preserve an existing file with the same name.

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

For a fresh setup you can also copy the entire `.chainguard` folder. If `.chainguard/ci.yaml` already exists, put **only** `pack-canary.yaml` next to it. [Chainguard supports two mutually exclusive layouts](https://www.chainguard.dev/docs/chainguard/checks/configuration#file-layouts).

Review and commit the copied YAML, push the branch and open a PR. Look for **Chainguard Checks (presubmit)** and, for a finding, **presubmit / pack-canary / rehearsal**. The Check exits nonzero on new findings. Configure GitHub's required status checks if you want to prevent a merge.

**What to change.** Nothing for the default probes. The YAML is self-contained and requests `git`, `nodejs-24` and `npm`. To run in advisory mode, add `advisory: true` alongside `timeout` under `rehearsal`. A copy installed elsewhere needs no other files from this repository.

**What it can reach.** The Check requests no network egress, service credentials or tokens. It runs npm offline with lifecycle scripts disabled. It copies only the root ignore rules and the `files` list into a synthetic package. It does not copy dependencies, scripts, your npm configuration or the contents of any candidate file.

## What causes a failure?

For each of eight synthetic names, all three conditions must hold.

1. Git's committed root ignore rules on the PR match the name.
2. The base dry run excluded it.
3. The PR dry run includes it.

The names are `.env`, `.env.local`, `.env.production`, `.env.staging`, `credentials.json`, `service-account.json`, `private.pem` and `id_rsa`. No filename is evidence of an actual secret. An intentional pattern change can still warrant review.

| Exit | Meaning |
| --- | --- |
| 0 · PASS | No new exposure among the probes. Existing exposures only contribute to a count. |
| 0 · SKIP | A comparable root npm package or base revision is absent. Private packages and manifests without a name or version are skipped. |
| 1 · FAIL | New exposure. Read the file annotation, before/after table and suggested exclusion. |
| 2 · ERROR | The comparison failed. Check the Git reference, tool versions and policy files. |

**Limits.** This prototype models root `.gitignore`, `.npmignore` and `package.json` → `files`. It does not model nested packages, prepublish builds, mandatory `main` or `bin` inclusions, other package managers, or every possible filename. It compares two committed trees. A clean result covers only those rules and probes. The annotation points to the changed policy, with an approximate line when several rules changed or a line was deleted. Policy files must be regular files under 1 MiB each.

## Reproduce and maintain

With the full project available, run the source from a target repository's root with a local base commit, for example `node ../pack-canary/src/check.mjs --base main`. Inside Chainguard, the base is `CHAINGUARD_BASE_REVISION` and HEAD is its test merge. The working directory's uncommitted changes are ignored.

To change the Check, edit [src/check.mjs](src/check.mjs), then run these commands in the Pack Canary folder.

```sh
node tools/bundle.mjs
node tools/bundle.mjs --check
node --test tests/check.test.mjs
node demo/rehearse.mjs
chainctl checks validate .
```

The bundler embeds the source and MIT notice in [one workflow](.chainguard/ci/pack-canary.yaml). The integration tests use temporary Git repositories. The rehearsal runs the embedded script in the copied YAML. Validation checks configuration only. A hosted run needs a connected GitHub repository.

## Origin and status

Pre-event prototype for Checkmate 2027, prepared with OpenAI Codex. The detection logic was written for this project. The [official Checks examples](https://github.com/erikaheidi/checks-examples) informed the packaging, skip behavior and annotations. The table above comes from a local exercise. A qualifying event PR and the work completed during Checkmate are still pending.

References include [npm’s ignore rules](https://docs.npmjs.com/cli/v11/using-npm/developers/#keeping-files-out-of-your-package), [npm pack](https://docs.npmjs.com/cli/v11/commands/npm-pack/) and [Chainguard annotations](https://www.chainguard.dev/docs/chainguard/checks/configuration#report-errors-and-annotations).

[MIT license](LICENSE)
