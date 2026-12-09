# PM-Git-Actions

Zero-dependency, second-scale GitHub Actions for **Trunk-Based Development**, **PR governance**, and **deterministic code quality enforcement**.

Designed to guide human contributors and coding agents into small, truthful, readable, well-tested pull requests while keeping GitHub Actions billing to roughly **1 minute per ready PR** (zero minutes on drafts, zero `npm install`, zero build blobs).

---

## Core Design Principles

1. **Trunk-Based Development (Zero `feature/*` branches)**: Short-lived `task/<owner>/<scope>-<short-name>` branches merge directly into `develop`; `develop` promotes into `main` via versioned release PRs.
2. **Deterministic, Actionable Quality Standards**: Every check uses pure linear-time scanning (zero `Regex` backtracking, zero flaky LLM heuristics) backed by unit tests, emitting clear remediation guidance for both humans and agents.
3. **Zero Runtime Dependencies**: Runs directly on **Node 24 native TypeScript** (`erasableSyntaxOnly: true`). No `node_modules`, no checked-in minified `dist/*.js` bundles, and no third-party actions.
4. **Least-Privilege & Supply-Chain Hardening**: Every first-party action (`actions/checkout`, `actions/setup-node`, `actions/github-script`) is pinned by full 40-character commit SHA, inputs flow through `env:` (never shell interpolation), every job sets `timeout-minutes`, and `concurrency` cancels superseded pushes.
5. **1-Minute Billing Economics**: Composite actions let you stack all three guards inside a single job instead of paying three separate 1-minute minimums.

---

## Available Guards

| Guard | Composite Action | Reusable Workflow | What It Guards |
|---|---|---|---|
| **PR Governance** | `./actions/pr-governance` | `.github/workflows/pr-governance-guard.yml` | Trunk-based branch naming (rejects legacy `feature/*` and AI role owners like `engineer`, `pm`, `agent`), `[category][scope]` PR titles/commits, clean wording without planning-ID tags (`[task:#N]`, `HD-1`, `SF5`), and printable US-English ASCII across metadata, commits, and diffs. |
| **PR Truthfulness** | `./actions/pr-truthfulness` | `.github/workflows/pr-truthfulness-guard.yml` | Complete PR contracts (`Summary`, `Changes`, `Validation Plan`), commit-to-body summary alignment, verified removal claims (ensuring tokens claimed as removed actually appear on `-` diff lines), per-file change coverage, and `## Demo` sections on substantive UI edits (ignoring comment-only patches). |
| **Code Quality** | `./actions/code-quality` | `.github/workflows/code-quality-guard.yml` | Focused PR scope (`<= 500` product / `<= 800` docs lines), low cognitive complexity (`<= 8`), shallow nesting (`<= 2`), bounded branching (`<= 2` `if`s, `<= 1` `&&`/`||`), concise functions (`<= 40` lines), modular new files (`<= 450` lines), single-statement lines, clean comments, strict TypeScript typing (no `: any`), optional `Regex` ban, public doc comments, and companion unit tests. |
| **Docs Auto-Merge** | -- | `.github/workflows/docs-automerge-guard.yml` | Safe rebase auto-merge and bot approval for pure `.md` PRs without checking out PR code, ignoring fork PRs and requiring human review on `.github/**` or `AGENTS.md`. |

---

## Quick Start (1-Job Composite Adoption, Recommended)

Pin to a verified commit SHA of `PMLyf/PM-Git-Actions`:

```yaml
name: PR Quality Gate

on:
  pull_request:
    types: [opened, edited, synchronize, reopened, ready_for_review]
    branches: [develop, 'task/**']

concurrency:
  group: ${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  quality-gate:
    name: PR governance, truthfulness, and code quality
    if: github.event.pull_request.draft == false
    runs-on: ubuntu-latest
    timeout-minutes: 3
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4
        with:
          fetch-depth: 0

      - uses: PMLyf/PM-Git-Actions/actions/pr-governance@<commit-sha>
        if: ${{ !cancelled() }}

      - uses: PMLyf/PM-Git-Actions/actions/pr-truthfulness@<commit-sha>
        if: ${{ !cancelled() }}

      - uses: PMLyf/PM-Git-Actions/actions/code-quality@<commit-sha>
        if: ${{ !cancelled() }}
```

---

## Reusable Workflow (`workflow_call`) Adoption

Each guard is also exposed as a standalone reusable workflow:

```yaml
jobs:
  code-quality:
    uses: PMLyf/PM-Git-Actions/.github/workflows/code-quality-guard.yml@<commit-sha>
    with:
      actions_ref: '<commit-sha>'
      max_product_lines: 500
      forbid_regex: false
```

---

## Running Tests Locally

Requires **Node 24+**. No `npm install` needed:

```bash
npm test
```

## License

MIT -- see [LICENSE](LICENSE).
