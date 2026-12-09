/**
 * CLI entrypoint for the Code Quality Diff Guard.
 *
 * Evaluates PR size budgets, touched-function complexity/nesting/length metrics,
 * line hygiene, doc comments, and companion test presence on the PR diff without
 * running a language compiler or heavy build toolchain.
 */

import {
  type CodeQualityConfig,
  DEFAULT_CODE_QUALITY_CONFIG,
  validateCodeQuality,
} from "../core/code-quality-validator.ts";
import { parseUnifiedDiff } from "../core/diff-parser.ts";
import {
  readBoolEnv,
  readIntEnv,
  readPullRequestContext,
  readRepoFileLines,
  readUnifiedDiffLines,
  reportGuardResult,
} from "./cli-io.ts";

/** Executes code quality and change-scope checks against the active pull request diff. */
function main(): void {
  const pr = readPullRequestContext();
  if (pr === null) {
    reportGuardResult("Code Quality Guard", ["GITHUB_EVENT_PATH is missing or not a pull_request event."]);
    return;
  }
  const hunks = parseUnifiedDiff(readUnifiedDiffLines(pr.baseSha, pr.headSha));
  const config = loadConfigFromEnv();
  const failures = validateCodeQuality(hunks, (path) => readRepoFileLines(path), config);
  reportGuardResult("Code Quality Guard", failures);
}

/** Builds `CodeQualityConfig` from action environment inputs with safe defaults. */
function loadConfigFromEnv(): CodeQualityConfig {
  const defaults = DEFAULT_CODE_QUALITY_CONFIG;
  return {
    maxProductLines: readIntEnv("INPUT_MAX_PRODUCT_LINES", defaults.maxProductLines),
    maxDocsLines: readIntEnv("INPUT_MAX_DOCS_LINES", defaults.maxDocsLines),
    maxCognitiveComplexity: readIntEnv("INPUT_MAX_COGNITIVE_COMPLEXITY", defaults.maxCognitiveComplexity),
    maxNestingDepth: readIntEnv("INPUT_MAX_NESTING_DEPTH", defaults.maxNestingDepth),
    maxIfBranches: readIntEnv("INPUT_MAX_IF_BRANCHES", defaults.maxIfBranches),
    maxBooleanOperators: readIntEnv("INPUT_MAX_BOOLEAN_OPERATORS", defaults.maxBooleanOperators),
    maxFunctionLines: readIntEnv("INPUT_MAX_FUNCTION_LINES", defaults.maxFunctionLines),
    maxNewFileLines: readIntEnv("INPUT_MAX_NEW_FILE_LINES", defaults.maxNewFileLines),
    forbidRegex: readBoolEnv("INPUT_FORBID_REGEX", defaults.forbidRegex),
    forbidUntypedAny: readBoolEnv("INPUT_FORBID_UNTYPED_ANY", defaults.forbidUntypedAny),
    requireDocComments: readBoolEnv("INPUT_REQUIRE_DOC_COMMENTS", defaults.requireDocComments),
    requireCompanionTests: readBoolEnv("INPUT_REQUIRE_COMPANION_TESTS", defaults.requireCompanionTests),
  };
}

main();
