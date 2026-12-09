/**
 * CLI entrypoint for the consolidated PR Governance Guard.
 *
 * Runs four second-scale gates in a single GitHub Actions job (keeping billed time
 * to 1 minute): Trunk-Based branch naming, PR title format, commit subjects, and
 * US-English printable ASCII across metadata, commits, and added diff lines.
 */

import { validateAddedDiffAscii, validateProseAscii } from "../core/ascii-validator.ts";
import { validateBranchName } from "../core/branch-validator.ts";
import { parseUnifiedDiff } from "../core/diff-parser.ts";
import {
  DEFAULT_CATEGORIES,
  validateCommitSubjects,
  validateSubject,
} from "../core/subject-validator.ts";
import {
  readBoolEnv,
  readCommitSubjects,
  readCsvEnv,
  readPullRequestContext,
  readUnifiedDiffLines,
  reportGuardResult,
} from "./cli-io.ts";

/** Executes all PR governance checks against the active GitHub Actions pull request event. */
function main(): void {
  const pr = readPullRequestContext();
  if (pr === null) {
    reportGuardResult("PR Governance Guard", ["GITHUB_EVENT_PATH is missing or not a pull_request event."]);
    return;
  }
  const failures = runGovernanceChecks(pr);
  reportGuardResult("PR Governance Guard", failures);
}

/** Runs branch, title, commit, and ASCII encoding validators and collects every failure. */
function runGovernanceChecks(pr: NonNullable<ReturnType<typeof readPullRequestContext>>): string[] {
  const forbidDigits = readBoolEnv("INPUT_FORBID_DIGITS_IN_BRANCH", false);
  const forbidPlanningIds = readBoolEnv("INPUT_FORBID_PLANNING_IDS", true);
  const checkDiffAscii = readBoolEnv("INPUT_CHECK_DIFF_ASCII", true);
  const categories = readCsvEnv("INPUT_CATEGORIES", DEFAULT_CATEGORIES);
  const commits = readCommitSubjects(pr.baseSha, pr.headSha);

  const failures: string[] = [];
  failures.push(...validateBranchName(pr.headRef, { forbidDigits, expectedOwner: pr.authorLogin }));
  failures.push(...validateSubject(pr.title, "PR title", { categories, forbidPlanningIds }));
  failures.push(...validateCommitSubjects(commits, { categories, forbidPlanningIds }));
  failures.push(...collectAsciiFailures(pr, commits, checkDiffAscii));
  return failures;
}

/** Validates printable US-English ASCII across PR title, body, commits, and optional diff hunks. */
function collectAsciiFailures(
  pr: NonNullable<ReturnType<typeof readPullRequestContext>>,
  commits: readonly string[],
  checkDiffAscii: boolean,
): string[] {
  const failures: string[] = [];
  failures.push(...validateProseAscii(pr.title, "PR title"));
  failures.push(...validateProseAscii(pr.body, "PR body"));
  for (const subject of commits) {
    failures.push(...validateProseAscii(subject, `commit '${subject}'`));
  }
  if (checkDiffAscii) {
    const hunks = parseUnifiedDiff(readUnifiedDiffLines(pr.baseSha, pr.headSha));
    for (const [path, hunk] of hunks) {
      failures.push(...validateAddedDiffAscii(hunk.rawPatch, path));
    }
  }
  return failures;
}

main();
