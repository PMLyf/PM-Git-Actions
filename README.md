# PM Git Actions

Public examples of pull-request governance workflows for teams that want stronger PR hygiene.

## What this repo shares

Only three workflow concepts are included:

1. PR title guard
2. PR body summary sanity guard
3. Commit message format guard

These are designed to be copied into another repository and customized.

## Included workflows

- `.github/workflows/pr-title-guard.yml`
- `.github/workflows/pr-body-sanity-guard.yml`
- `.github/workflows/commit-message-guard.yml`

## Quick use

Copy the files into your repository under `.github/workflows/`.

Then customize:

- allowed PR title format in `pr-title-guard.yml`
- required PR body sections in `pr-body-sanity-guard.yml`
- allowed commit message pattern in `commit-message-guard.yml`

## Default policy in this repo

- PR title must match `[category][scope] description` or `[category] description`
- PR body must include sections:
  - `## Summary`
  - `## Changes`
  - `## Validation Plan`
- PR body is checked for basic alignment with commit subjects and changed paths
- Every commit subject in PR must match bracketed format (merge/revert exempt)

## License

MIT
