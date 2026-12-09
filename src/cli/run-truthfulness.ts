/**
 * CLI entrypoint for the PR Truthfulness and Description Verification Guard.
 *
 * Cross-checks the PR description against real commit history and unified diff hunks
 * to catch generic summaries, ghost-fix removal claims, and undocumented file edits.
 */

import { parseUnifiedDiff } from "../core/diff-parser.ts";
import { hasSubstantiveUiChange, validatePrTruthfulness } from "../core/truthfulness-validator.ts";
import {
  readCommitSubjects,
  readCsvEnv,
  readIntEnv,
  readPullRequestContext,
  readUnifiedDiffLines,
  reportGuardResult,
} from "./cli-io.ts";

/** Executes PR truthfulness checks against the active GitHub Actions pull request event. */
function main(): void {
  const pr = readPullRequestContext();
  if (pr === null) {
    reportGuardResult("PR Truthfulness Guard", ["GITHUB_EVENT_PATH is missing or not a pull_request event."]);
    return;
  }
  const commits = readCommitSubjects(pr.baseSha, pr.headSha);
  const hunks = parseUnifiedDiff(readUnifiedDiffLines(pr.baseSha, pr.headSha));
  const maxCoveredFiles = readIntEnv("INPUT_MAX_COVERED_FILES", 15);
  const uiPrefixes = readCsvEnv("INPUT_UI_PREFIXES", []);
  const failures = validatePrTruthfulness({
    body: pr.body,
    commitSubjects: commits,
    hunks,
    maxCoveredFiles,
  });
  checkUiDemoRequirement(pr.body, hunks, uiPrefixes, failures);
  reportGuardResult("PR Truthfulness Guard", failures);
}

/** Requires a `## Demo` section when non-comment-only changes touch configured UI path prefixes. */
function checkUiDemoRequirement(
  body: string,
  hunks: ReturnType<typeof parseUnifiedDiff>,
  uiPrefixes: readonly string[],
  failures: string[],
): void {
  if (uiPrefixes.length === 0) {
    return;
  }
  if (hasSubstantiveUiChange(hunks, uiPrefixes) && !body.toLowerCase().includes("## demo")) {
    failures.push("PR touches UI files (non-comment changes) and is missing a '## Demo' section.");
  }
}

main();
