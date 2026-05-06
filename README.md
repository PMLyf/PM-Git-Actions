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

1. Copy the three workflow files into your repo under `.github/workflows/`.
2. Copy `.github/PULL_REQUEST_TEMPLATE.md` — this pre-fills new PRs with the required sections.
3. Adjust the customization points described below.

## Customization

### Change the allowed categories

All three workflows share the same category list. Find the line:

```
PATTERN='^\[(feat|fix|build|test|docs|ci|refactor|chore)\]...
```

Edit the `feat|fix|...` alternation to match whatever category vocabulary your team uses.

### Change required PR body sections

In `pr-body-sanity-guard.yml`, find the `requiredSections` array and add, remove, or rename entries:

```js
const requiredSections = [
  '## summary',
  '## changes',
  '## validation plan',
  // add '## rollback plan' here if your team requires it
];
```

Section names are matched case-insensitively, so `## Summary` and `## summary` both pass.

### Skip enforcement for certain branches

In `pr-title-guard.yml` and `commit-message-guard.yml`, add an exemption step before the validation step:

```yaml
- name: Skip for release branches
  if: startsWith(github.head_ref, 'release/')
  run: |
    echo "Release branch detected — skipping format check."
    exit 0
```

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
