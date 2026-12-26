# Releasing

One package, `basalt-ui-draw`, tags `<package>@<version>`. A merge is not a release: a version goes out by
`make release PKG=basalt-ui-draw`, and nothing else dispatches a release workflow.

## A release

`make release-dry PKG=basalt-ui-draw` previews what `origin/master` would release: the last tag, the next
version, the commits that ask for it and the notes. It changes no file.

`make release PKG=basalt-ui-draw` shows the same preview, asks you to type the version, dispatches
`release.yml`, follows `publish.yml` and polls npm for up to an hour. It needs `gh` signed in with write access,
`npm` and `jq`, and a finished green `check` run on the head of master; without one it refuses before it dispatches
the release. Publishing an existing tag again (below) needs none.

Both targets run basalt-config's `basalt-release`, after a frozen install. The codes are its own; `make` shows a failing recipe as `Error N` and exits 2 itself.

| Exit | Meaning |
|-|-|
| 0 | npm serves the version, or nothing is due |
| 1 | refused or failed; the line above says why |
| 2 | no `PKG` or an unknown flag |
| 3 | published, and npm still serves the previous version: wait, do not release again |

## Version

From the conventional commits that touch `packages/<dir>` (test files and its `test/` and `tests/` aside) since the package's last tag: `!` or
`BREAKING CHANGE:` is a major, `feat` a minor, `fix`, `perf`, a revert and a moved `toolPins` entry a patch. While the
major is 0 a breaking commit bumps the minor. The tree holds `0.0.0`: the tag is the version, written into the manifest by `scripts/release-pack.sh`.

## Notes

The notes are the package's changie fragments and its lead `.changes/unreleased/<package>.lead.md` that were added
(the lead: added or rewritten) since its last tag. Nothing is consumed or committed back, so there is no
`CHANGELOG.md`: the GitHub releases are the changelog. A first, minor or major release needs a lead, a patch takes
none, and no release goes out without a fragment (`bunx changie new --projects <package>`).

A lead may open with `# <title>`, a few words a user would repeat. That line is kept out of the lead text and added
to the version heading (`## 1.2.0 - 2026-12-02 — <title>`), and the GitHub release is named `v<version> — <title>`.
A lead without one, and a release without a lead, keep the bare heading and the name `v<version>`.

## README

The README's docker line runs the released version. Once the publish run has succeeded (npm serves the version, or is still propagating it: exit 3), `make release`
commits `docs: the README runs <version>` to master (`scripts/publish-readme.sh`, a push from your machine, so `check`
runs on it), and `release-pack.sh` stamps the README copy that goes into the tarball. If the push fails, `make release` says so:
run `bash scripts/publish-readme.sh <version>` again.

## Container image

`release.yml` also dispatches `image.yml` on the tag, which pushes `ghcr.io/jkrumm/basalt-ui-draw:<version>` and
`:latest` for `linux/amd64` and `linux/arm64`. `make release` does not wait for it: `gh run list --workflow image.yml`.
A red or missing run is dispatched again on the tag, `gh workflow run image.yml --ref <package>@<version>`;
`make release` never dispatches it.

Once, after the first push: a package a workflow creates starts private. On GitHub, set the package
`basalt-ui-draw` to public (Package settings, Change visibility), then pull it without a login.

## Publishing

`release.yml` runs on master, computes the version again, requires it to be the one you typed, tags the commit,
writes the GitHub release and dispatches `publish.yml` on the tag. `publish.yml` has two jobs: `pack` installs,
builds and packs with `scripts/release-pack.sh` (the repo's README, LICENSE and NOTICE go into the tarball), and `publish`,
which alone holds `id-token: write`, publishes that tarball with provenance through npm trusted publishing. No npm
token exists in the repo or its secrets.

The package on npm names its trusted publisher: this repository, workflow file
`publish.yml`, no environment, `npm publish` allowed. npm matches the file name, so renaming `publish.yml` stops
publishing until the publisher is replaced.

## A new package name

npm sets a trusted publisher only on a package that exists. Once per package, a person with the npm account runs, on
a machine with a browser and npm 11.15 or later:

```sh
bash scripts/npm-bootstrap.sh <package>
```

It signs in with a throwaway config, publishes an empty `0.0.0` placeholder, sets the trusted publisher and signs
out. Release within two days, or npm drops the unused publisher.

## When it fails

- `release.yml` red before its `tag and GitHub release` step: nothing was tagged. Fix the cause and run
  `make release` again.
- `publish.yml` red, or `release.yml` red at its `publish from the tag` step: the tag and the GitHub release exist,
  npm lacks the version. While master has no newer releasing commit, `make release` publishes that tag again.
- `release.yml` red at its `container image from the tag` step, or `image.yml` red: npm is not affected. Dispatch
  the image as above.
- A publish that fails because of the tagged code needs a `fix` commit that touches `packages/<dir>` (with its
  fragment), also when the broken file is `publish.yml` or `scripts/release-pack.sh`: no other change makes a
  version due. The next release carries it as a new version, and the failed tag stays off npm.
