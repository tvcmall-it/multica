# Downstream Fork Maintenance

This document defines the maintenance workflow for a downstream Multica fork.
It keeps the fork synchronized with the official repository while keeping
business changes reviewable and easy to release.

## Ownership and scope

This file is owned by the downstream fork. Keep the official root `AGENTS.md`
unchanged. The official repository maintains that file independently, and
adding fork-specific rules there would create avoidable conflicts during
upstream synchronization.

The workflow assumes the following remotes:

- `upstream` points to the official Multica repository
- `origin` points to the downstream fork

For this repository, the official remote is:

```text
git@github.com:multica-ai/multica.git
```

## Branch responsibilities

| Branch | Responsibility | Policy |
| --- | --- | --- |
| `main` | Protected mirror of `upstream/main` | Do not add business commits |
| `tvc/main` | Protected business integration and release base | Merge synchronized upstream changes here |
| `feature/*` | One business change | Keep short-lived and merge into `tvc/main` |
| `release/*` | Optional stabilization branch | Use only when multiple release lines must be supported |

Keep upstream synchronization commits separate from business feature commits.
This makes the upstream base, conflict decisions, and release history visible.

## GitHub branch settings

Set `tvc/main` as the default branch for the downstream fork. Protect both
`main` and `tvc/main` with these rules:

- require pull requests before merging
- require one approving review
- dismiss stale approvals after new commits
- require conversation resolution
- prevent force pushes and branch deletion
- enforce the rules for administrators

Keep `main` restricted to official synchronization changes. Use `tvc/main` for
business review and releases. Do not require a linear history because upstream
synchronization uses explicit merge commits.

## Initial setup

Run this once in the fork clone. Add `upstream` only when it is not already
configured.

```bash
git remote add upstream git@github.com:multica-ai/multica.git
git fetch upstream --prune

git config fetch.prune true
git config pull.ff only
git config rerere.enabled true

# Fetch only the official main branch on future upstream fetches.
git config --unset-all remote.upstream.fetch
git config --add remote.upstream.fetch "+refs/heads/main:refs/remotes/upstream/main"
```

Create the business integration branch from the synchronized `main` branch:

```bash
git switch main
git switch -c tvc/main
git push -u origin tvc/main
```

## Upstream synchronization

Synchronize regularly, such as weekly or after an important official release.
Do not start with uncommitted changes.

First inspect the incoming commits:

```bash
git status --short
git fetch upstream --prune
git log --left-right --cherry-pick --oneline tvc/main...upstream/main
```

Create a short-lived synchronization branch so the protected `main` branch is
updated through review:

```bash
git switch main
git switch -c sync/upstream-main-YYYYMMDD
git merge --ff-only upstream/main
git push -u origin sync/upstream-main-YYYYMMDD
```

Open a pull request from the synchronization branch into `main`. After it is
merged, update the local mirror and integrate it into the business branch:

```bash
git switch main
git pull --ff-only origin main
git switch tvc/main
git merge --no-ff main -m "同步：合并官方 main"
```

Push the result through a pull request from a short-lived branch into
`tvc/main`. Do not bypass either branch's protection rules.

## Business development

Start every business feature from the current `tvc/main` branch:

```bash
git switch tvc/main
git pull --ff-only origin tvc/main
git switch -c feature/tvc-short-description
git push -u origin feature/tvc-short-description
```

Open a pull request from the feature branch into `tvc/main`.

Prefer new modules, adapters, configuration, feature flags, and existing
extension points for business-specific behavior. Submit generally useful fixes
to the official repository when possible. Remove the downstream workaround
after the upstream fix is available in `upstream/main`.

## Conflict handling

Resolve synchronization conflicts in a dedicated synchronization branch, then
record the result and open a pull request into the protected target branch:

```bash
git status
git add <resolved-files>
git commit -m "同步：解决官方合并冲突"
git push -u origin <sync-branch>
```

If the merge needs to be reconsidered, stop it without changing either branch:

```bash
git merge --abort
```

Use merge for shared branches. Rebase is allowed for a private, unshared
feature branch before review. Do not rebase a branch that other developers have
already based work on, and do not force-push shared branches.

Keep these changes separate while resolving conflicts:

- regenerate generated files with the repository's generator
- do not edit an already-applied database migration to resolve a conflict
- add a new forward migration for schema changes
- do not mix broad formatting changes with feature or synchronization changes

## Fork language policy

For downstream-owned changes, write code comments and commit messages in
Chinese. Keep identifiers, commands, API fields, and machine-readable values in
their required original form.

This policy applies to commits created on `tvc/main` and its feature branches.
Do not rewrite comments or historical commit messages that come from
`upstream/main`. Upstream synchronization commits should use Chinese messages
when they are created in the downstream fork.

## Versioning and releases

Keep upstream tags as upstream references. Use a downstream prefix for product
releases, such as `tvc-v1.0.0`, so the two version streams remain unambiguous.

Create the release tag on `tvc/main` and record the upstream base in the tag
message and release notes:

```bash
git switch tvc/main
git tag -a tvc-v1.0.0 -m "TVC Multica 1.0.0, upstream 5fadc62f6"
git push origin tvc-v1.0.0
```

Every release record should identify the downstream product version, the
upstream commit or tag, the database migration range, and the verification
results.

## Verification gates

Run the checks affected by the synchronization or feature. Before a release,
run the complete project gates from the repository root:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm check:ui-tokens
pnpm check:ui-motion
make test
make check
```

Inspect the final state before pushing:

```bash
git diff --check
git status --short --branch
git log --oneline --decorate -10
```

Do not describe a synchronization or release as complete until the branch,
remote tracking state, commit hashes, and required checks have been verified.
