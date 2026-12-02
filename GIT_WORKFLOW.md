# Git workflow

This repository uses a lightweight Git Flow branch model:

- `main` contains stable, interview-ready commits.
- `develop` is the integration branch for the next version.
- `feature/<name>` branches start from `develop` and merge back into `develop`.
- `release/<version>` branches start from `develop`; release fixes merge into both `develop` and `main`.
- `hotfix/<name>` branches start from `main`; urgent fixes merge into both `main` and `develop`.

## Start a feature

```bash
git switch develop
git pull --ff-only origin develop
git switch -c feature/short-description
# Make one focused change at a time.
git add <files>
git commit -m "feat: describe the change"
git push -u origin feature/short-description
```

Open a pull request from the feature branch into `develop`. After review, merge it and remove the feature branch.

## Prepare a release

```bash
git switch develop
git pull --ff-only origin develop
git switch -c release/1.1.0
# Update version or release notes and make any release-only fixes.
git commit -am "chore: prepare release 1.1.0"
```

Review the release, then merge it into `main` and `develop`, and tag the `main` merge:

```bash
git switch main
git merge --no-ff release/1.1.0
git tag -a v1.1.0 -m "Release 1.1.0"
git push origin main --tags
git switch develop
git merge --no-ff release/1.1.0
git push origin develop
```

## Fix production

```bash
git switch main
git pull --ff-only origin main
git switch -c hotfix/short-description
# Make and commit the focused fix.
git add <files>
git commit -m "fix: describe the production fix"
```

Review the hotfix, merge it into `main` and `develop`, then tag and push the release as above.

## Commit history

Use clear, small commits with conventional prefixes such as `feat:`, `fix:`, `test:`, `docs:` and `chore:`. Commit related source and tests together, and write the subject as an action. Keep your configured Git author identity accurate; do not rewrite author metadata to impersonate someone else.
