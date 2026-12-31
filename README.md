# renovate-config

Shared [Renovate](https://docs.renovatebot.com/config-presets/) preset for the ray-manaloto projects. It is our
own trimmed copy of [risu729/renovate-config](https://github.com/risu729/renovate-config) (MIT), not a chain to it.

## Usage

In the project's `renovate.json5`, extend the preset **pinned to a release tag**:

```json5
{
	$schema: "https://docs.renovatebot.com/renovate-schema.json",
	extends: ["github>ray-manaloto/renovate-config#v1.3.0"],
}
```

The tag is the consumer contract. A consumer only changes behaviour when it moves to a new tag, and a bad release is
rolled back by pointing at the previous one. Renovate itself proposes the move: its default-on `renovate-config` manager updates
`github>ray-manaloto/renovate-config#vX.Y.Z` references. Minor, patch, digest and pin bumps of our own pin
(`ray-manaloto/renovate-config`) need no Dependency Dashboard approval and automerge once the required checks pass; a
major bump still waits for you to tick it. Do not extend the bare `github>ray-manaloto/renovate-config`: that floats on
`main` and skips the review.

This repository's own `.github/renovate.json5` does extend `main`, on purpose, so the preset is exercised before it is
tagged. It also keeps the tag in the examples above (the only place this README names a tag) on the latest release.

Consumer-local rules go next to the `extends` entry. Rules in a consumer win over the preset, so a consumer that
re-enables automerge for a major or a policy repo takes that decision on itself.

## What the preset does

- Extends `config:best-practices` and pins versions.
- **Release age: one hour from this one source**, mirroring mise's global `minimum_release_age = "1h"`. `ray-manaloto/*`
  and `jdx/*` releases (GitHub, GHCR) have no cooldown. Datasources that publish no release timestamp (`deb`,
  `git-refs`, `git-tags`, `github-release-attachments`, and `docker`, which has one only on Docker Hub) and `digest`
  updates are `timestamp-optional`, so they are not stuck behind the gate; every other datasource is
  `timestamp-required`. `pin` and `pinDigest` updates and lock file maintenance carry no age.
- **Approval:** major updates, and any update to the policy repository `ray-manaloto/actions` (digest and pin
  included), need Dependency Dashboard approval and are never automerged.
- **Own pins:** the `ray-manaloto/renovate-config` preset reference and the `ray-manaloto/hk-config` pin (by `v` tag or
  by commit sha) need no approval for minor, patch, digest and pin updates, and automerge once the required checks
  pass. Each repository gets one PR per pin (`renovate-config`, `hk-config`). Majors keep the approval gate.
  A commit-pinned `hk-config` update opens without approval but is never automerged: a commit pin carries no version,
  so the major gate cannot see a breaking change.
- **Automerge:** minor, patch and digest updates automerge once CI is green. `platformAutomerge` is off, so Renovate
  merges the PR itself through the API once checks pass, rather than handing it to GitHub's auto-merge. Make the CI check required on the default
  branch so green means something.
- **PR limits:** 4 per hour and 10 open at a time. Daily zero-touch updates are a handful of PRs, so the hourly cap only
  matters on a first run, where it spreads the backlog over a few hours instead of flooding CI. The concurrent cap is
  deliberately well above that: approval-gated PRs (majors, policy repos) stay open until a human acts, and a low cap
  would let a few of them starve every automerging update.
- Lock file maintenance runs daily (00:00-05:59) and automerges, so tools pinned as `latest` are refreshed in lock
  files. It has no release age of its own, since a synthetic update has no single release to date.
- **Custom managers:** the hk Pkl package imports and the `min_hk_version` floor in any `*.pkl` file (hk-config keeps
  them in `presets.pkl` and `helpers.pkl`, so an hk bump moves the runtime, the package refs and the floor together with
  the `mise.toml` tool pin), the [ray-manaloto/hk-config](https://github.com/ray-manaloto/hk-config) imports (raw-URL by `v` tag in any `*.pkl`
  file, and raw-URL or `hk:/git/` by 40-character commit sha in `hk.pkl`, which follows `main`),
  and `min_version` in `mise.toml`, `.mise.toml`, `mise/config.toml` and `.mise/config.toml` (including
  `mise.<env>.toml` variants). The `jdx/mise-action` `version` input has a single writer, Renovate's native
  github-actions manager; a second JSONata rule on the same field produced duplicate records, so none exists.
- **One mise branch:** the `jdx/mise` releases, the `jdx/mise-action` `version` input, `min_version` and the
  `ghcr.io/jdx/mise` image are one group, so a mise bump is a single PR that moves every pin site together (a CalVer year bump is a major, so it is its own approval-gated PR). Release tags
  carry a `v` prefix that the custom managers strip, so values stay `2026.11.16`, not `v2026.11.16`.
- Groups hk, hk-config and usage updates. Leaves `requires-python` alone (`:pinVersions` would rewrite a range to an
  exact pin) and ignores mise's generated lock sidecars.

## Checks

- `mise run check` validates `default.json` and this repository's own config with
  `renovate-config-validator --strict --no-global`.
- `mise run test` copies `test/fixtures/` (a `mise.toml`, a workflow using `jdx/mise-action`, a
  `FROM ghcr.io/jdx/mise` Dockerfile, an `hk.pkl` and a `pyproject.toml`, all deliberately outdated) next to
  `default.json`, runs `renovate --platform=local --dry-run=lookup` against them with the pinned Renovate, and asserts
  the policy above: one mise branch, majors and policy updates awaiting approval, the age applied per datasource. It
  needs a read-only GitHub token in `GITHUB_COM_TOKEN` or `GITHUB_TOKEN`. Lookup stops before branch processing, so the
  approval, automerge and age decisions are resolved with Renovate's own `packageRules` matcher over the lookup report.

CI runs both on GitHub-hosted runners; the `CI Check` job is the one required check.

Pushes are checked for new one-off scripts and copied code (hk step `script-reuse`). Use an existing tool or shared code
instead; with a good reason, add `Reuse-Justification: <reason>` to the last paragraph of a commit message. Nobody has to
approve it. To check before a push: `hk run pre-push --step script-reuse </dev/null`.

## Releasing

Merge a `feat:`, `fix:` or breaking (`!`) conventional commit to `main`; semantic-release tags `vX.Y.Z` and publishes
the release. A change in merge or approval behaviour is a behaviour change for every consumer, so call it out in the
commit.

## License

[MIT](LICENSE). Derived from risu729/renovate-config.
