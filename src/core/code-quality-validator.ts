/**
 * Deterministic code quality and change-scope gate for PR diffs (no Regex, zero build required).
 *
 * Guides contributors and coding agents toward focused, readable, well-tested changes:
 * 1. PR size budgets capping product and docs additions to encourage small stacked PRs.
 * 2. Function complexity budgets: cognitive complexity (<= 8), nesting depth (<= 2),
 *    branch count (<= 2 ifs), boolean operators (<= 1 &&/||), length (<= 40 lines),
 *    and new production file size (<= 450 lines).
 * 3. Line hygiene via `line-hygiene.ts` (single-statement lines, clean comments, strict types).
 * 4. Leading documentation comments on added public/exported functions.
 * 5. Companion unit test files for new non-trivial logic modules.
 */

import { fileExtensionOf } from "./char-utils.ts";
import {
  type FunctionMetrics,
  type FunctionSpan,
  analyzeFunctionMetrics,
  extractFunctions,
} from "./complexity-metrics.ts";
import { type FileDiffHunk } from "./diff-parser.ts";
import { validateAddedLineHygiene } from "./line-hygiene.ts";

/** Configurable code quality thresholds and opt-in language hygiene flags. */
export interface CodeQualityConfig {
  maxProductLines: number;
  maxDocsLines: number;
  maxCognitiveComplexity: number;
  maxNestingDepth: number;
  maxIfBranches: number;
  maxBooleanOperators: number;
  maxFunctionLines: number;
  maxNewFileLines: number;
  forbidRegex: boolean;
  forbidUntypedAny: boolean;
  requireDocComments: boolean;
  requireCompanionTests: boolean;
}

/** Default engineering quality thresholds for focused, maintainable pull requests. */
export const DEFAULT_CODE_QUALITY_CONFIG: CodeQualityConfig = {
  maxProductLines: 500,
  maxDocsLines: 800,
  maxCognitiveComplexity: 8,
  maxNestingDepth: 2,
  maxIfBranches: 2,
  maxBooleanOperators: 1,
  maxFunctionLines: 40,
  maxNewFileLines: 450,
  forbidRegex: false,
  forbidUntypedAny: true,
  requireDocComments: true,
  requireCompanionTests: true,
};

/** Callback to read current file lines from disk for full touched-function inspection. */
export type FileReader = (repoRelativePath: string) => readonly string[] | null;

interface LineCategoryCounts {
  totalAdded: number;
  productAdded: number;
  isDocsOnly: boolean;
}

const SOURCE_EXTENSIONS = new Set(["kt", "kts", "java", "ts", "tsx", "js", "jsx", "go", "rs"]);
const DOCS_EXTENSIONS = new Set(["md", "txt", "rst"]);
const EXEMPT_DOC_FUNCTIONS = new Set(["main", "toString", "equals", "hashCode"]);
const TEST_PATH_MARKERS = ["/test/", "/tests/"] as const;
const TEST_FILE_SUFFIXES = ["test.kt", ".test.ts", ".spec.ts"] as const;
const EXEMPT_TEST_SUFFIXES = [
  "Screen", "Theme", "Preview", "Route", "Routes", "Module", "Activity",
  "Application", "Constants", "Types", "Model", "Models", "Plugin", "Task",
];

/** Runs PR size, line hygiene, function complexity, doc comment, and companion test gates. */
export function validateCodeQuality(
  hunks: ReadonlyMap<string, FileDiffHunk>,
  readFile: FileReader,
  config: CodeQualityConfig = DEFAULT_CODE_QUALITY_CONFIG,
): string[] {
  const failures: string[] = [];
  failures.push(...validatePrSizeBudget(hunks, config));
  for (const [path, hunk] of hunks) {
    validateSingleHunk(path, hunk, readFile, config, failures);
  }
  if (config.requireCompanionTests) {
    failures.push(...validateCompanionTests(hunks, readFile));
  }
  return failures;
}

/** Verifies total added product or docs lines stay within the PR scope budget. */
export function validatePrSizeBudget(
  hunks: ReadonlyMap<string, FileDiffHunk>,
  config: CodeQualityConfig,
): string[] {
  const counts = countAddedLinesByCategory(hunks);
  if (counts.isDocsOnly) {
    return checkDocsLineBudget(counts.totalAdded, config.maxDocsLines);
  }
  return checkProductLineBudget(counts.productAdded, config.maxProductLines);
}

/** Returns a size failure when a docs-only PR exceeds `maxDocsLines`. */
function checkDocsLineBudget(totalAdded: number, maxDocsLines: number): string[] {
  if (totalAdded <= maxDocsLines) {
    return [];
  }
  return [
    `PR size budget exceeded: docs-only PR adds ${totalAdded} lines (max ${maxDocsLines}). Split into smaller stacked PRs.`,
  ];
}

/** Returns a size failure when a product PR exceeds `maxProductLines`. */
function checkProductLineBudget(productAdded: number, maxProductLines: number): string[] {
  if (productAdded <= maxProductLines) {
    return [];
  }
  return [
    `PR size budget exceeded: PR adds ${productAdded} product lines (max ${maxProductLines}). Split by layer into stacked PRs.`,
  ];
}

/** Validates line hygiene, new-file size, and touched functions for one file hunk. */
function validateSingleHunk(
  path: string,
  hunk: FileDiffHunk,
  readFile: FileReader,
  config: CodeQualityConfig,
  failures: string[],
): void {
  if (!SOURCE_EXTENSIONS.has(fileExtensionOf(path))) {
    return;
  }
  const isTest = isTestFilePath(path);
  validateAddedLineHygiene(path, hunk.addedLines, isTest, config, failures);
  if (isTest) {
    return;
  }
  checkOversizedNewFile(path, hunk, config.maxNewFileLines, failures);
  validateTouchedFunctions(path, hunk, readFile, config, failures);
}

/** Flags newly created production files exceeding `maxNewFileLines`. */
function checkOversizedNewFile(
  path: string,
  hunk: FileDiffHunk,
  maxNewFileLines: number,
  failures: string[],
): void {
  if (hunk.isNewFile && hunk.addedLines.length > maxNewFileLines) {
    failures.push(
      `File size (${path}): new production file has ${hunk.addedLines.length} lines (max ${maxNewFileLines}). Split into focused modules.`,
    );
  }
}

/** Validates complexity, nesting, branch count, length, and doc comments on touched functions. */
function validateTouchedFunctions(
  path: string,
  hunk: FileDiffHunk,
  readFile: FileReader,
  config: CodeQualityConfig,
  failures: string[],
): void {
  const sourceLines = readFile(path);
  if (sourceLines === null || sourceLines.length === 0) {
    return;
  }
  const touched = new Set(hunk.addedLines.map((line) => line.lineNumber));
  for (const fn of extractFunctions(sourceLines)) {
    if (functionIntersectsLines(fn, touched)) {
      checkSingleFunction(path, sourceLines, fn, config, failures);
    }
  }
}

/** Evaluates complexity, length, and documentation comment rules for one touched function. */
function checkSingleFunction(
  path: string,
  sourceLines: readonly string[],
  fn: FunctionSpan,
  config: CodeQualityConfig,
  failures: string[],
): void {
  const bodyLines = sourceLines.slice(fn.startLine - 1, fn.endLine);
  const metrics = analyzeFunctionMetrics(bodyLines);
  const loc = `${path}:${fn.startLine}`;
  reportComplexityAndNesting(loc, fn.name, metrics, config, failures);
  reportBranchAndBooleanIssues(loc, fn.name, metrics, config, failures);
  reportLengthAndDocIssues(loc, sourceLines, fn, metrics.lineCount, config, failures);
}

/** Reports Sonar cognitive complexity and nesting-depth violations for one function. */
function reportComplexityAndNesting(
  loc: string,
  name: string,
  metrics: FunctionMetrics,
  config: CodeQualityConfig,
  failures: string[],
): void {
  if (metrics.cognitiveComplexity > config.maxCognitiveComplexity) {
    failures.push(
      `Cognitive complexity (${loc}): '${name}' score is ${metrics.cognitiveComplexity} (max ${config.maxCognitiveComplexity}). Extract helpers.`,
    );
  }
  if (metrics.maxNestingDepth > config.maxNestingDepth) {
    failures.push(
      `Nesting depth (${loc}): '${name}' nests ${metrics.maxNestingDepth} levels deep (max ${config.maxNestingDepth}). Flatten with early returns.`,
    );
  }
}

/** Reports branch sprawl (`if` count) and chained boolean operator violations. */
function reportBranchAndBooleanIssues(
  loc: string,
  name: string,
  metrics: FunctionMetrics,
  config: CodeQualityConfig,
  failures: string[],
): void {
  if (metrics.ifCount > config.maxIfBranches) {
    failures.push(
      `Branch sprawl (${loc}): '${name}' has ${metrics.ifCount} 'if' branches (max ${config.maxIfBranches}). Decompose into focused helpers.`,
    );
  }
  if (metrics.booleanOperatorCount > config.maxBooleanOperators) {
    failures.push(
      `Complex boolean (${loc}): '${name}' has ${metrics.booleanOperatorCount} boolean operators (max ${config.maxBooleanOperators}). Extract named predicates.`,
    );
  }
}

/** Reports oversized functions and missing leading doc comments on public functions. */
function reportLengthAndDocIssues(
  loc: string,
  sourceLines: readonly string[],
  fn: FunctionSpan,
  lineCount: number,
  config: CodeQualityConfig,
  failures: string[],
): void {
  if (!fn.isExemptFromLength && lineCount > config.maxFunctionLines) {
    failures.push(
      `Function length (${loc}): '${fn.name}' is ${lineCount} lines (max ${config.maxFunctionLines}). Split into smaller single-purpose functions.`,
    );
  }
  if (isMissingRequiredDoc(sourceLines, fn, config)) {
    failures.push(
      `Method docs (${loc}): public function '${fn.name}' is missing a leading doc/explanation comment.`,
    );
  }
}

/** Returns true when doc-comment enforcement applies to `fn` and no comment precedes it. */
function isMissingRequiredDoc(
  sourceLines: readonly string[],
  fn: FunctionSpan,
  config: CodeQualityConfig,
): boolean {
  if (!config.requireDocComments || !needsDocComment(fn)) {
    return false;
  }
  return !hasLeadingDocComment(sourceLines, fn.startLine - 1);
}

/** Verifies newly added logic files with 2+ functions include a companion test file in the PR. */
function validateCompanionTests(
  hunks: ReadonlyMap<string, FileDiffHunk>,
  readFile: FileReader,
): string[] {
  const testPaths = [...hunks.keys()].filter(isTestFilePath);
  const failures: string[] = [];
  for (const [path, hunk] of hunks) {
    if (!shouldRequireCompanionTest(path, hunk, readFile)) {
      continue;
    }
    const baseStem = fileStemOf(path).toLowerCase();
    if (!testPaths.some((tp) => tp.toLowerCase().includes(baseStem))) {
      failures.push(
        `Unit test coverage (${path}): new logic file adds testable functions with no companion test file in this PR.`,
      );
    }
  }
  return failures;
}

/** Returns true when `path` is a new non-test logic file with at least 2 extracted functions. */
function shouldRequireCompanionTest(
  path: string,
  hunk: FileDiffHunk,
  readFile: FileReader,
): boolean {
  if (!isCandidateLogicFile(path, hunk)) {
    return false;
  }
  const lines = readFile(path);
  return lines !== null && extractFunctions(lines).length >= 2;
}

/** Returns true when `path` is a new non-exempt production source file. */
function isCandidateLogicFile(path: string, hunk: FileDiffHunk): boolean {
  if (!hunk.isNewFile || isTestFilePath(path)) {
    return false;
  }
  if (!SOURCE_EXTENSIONS.has(fileExtensionOf(path))) {
    return false;
  }
  const stem = fileStemOf(path);
  return !EXEMPT_TEST_SUFFIXES.some((suffix) => stem.endsWith(suffix));
}

/** Tallies added lines across docs vs product files for PR size budget enforcement. */
function countAddedLinesByCategory(hunks: ReadonlyMap<string, FileDiffHunk>): LineCategoryCounts {
  let totalAdded = 0;
  let productAdded = 0;
  let isDocsOnly = hunks.size > 0;
  for (const [path, hunk] of hunks) {
    const added = hunk.addedLines.length;
    totalAdded += added;
    if (!DOCS_EXTENSIONS.has(fileExtensionOf(path))) {
      isDocsOnly = false;
      productAdded += added;
    }
  }
  return { totalAdded, productAdded, isDocsOnly };
}

/** Returns true when any line in `touched` falls within `[fn.startLine, fn.endLine]`. */
function functionIntersectsLines(fn: FunctionSpan, touched: ReadonlySet<number>): boolean {
  for (let line = fn.startLine; line <= fn.endLine; line++) {
    if (touched.has(line)) {
      return true;
    }
  }
  return false;
}

/** Returns true when `fn` is public/exported and not an exempt standard method name. */
function needsDocComment(fn: FunctionSpan): boolean {
  return fn.isPublicOrExported && !EXEMPT_DOC_FUNCTIONS.has(fn.name);
}

/** Returns true when the 1-3 lines immediately above `fnStartIndex` hold a doc or inline comment. */
function hasLeadingDocComment(sourceLines: readonly string[], fnStartIndex: number): boolean {
  const minIdx = Math.max(0, fnStartIndex - 3);
  for (let i = fnStartIndex - 1; i >= minIdx; i--) {
    const trimmed = (sourceLines[i] ?? "").trim();
    if (isDocCommentLine(trimmed)) {
      return true;
    }
    if (isBlockingCodeLine(trimmed)) {
      return false;
    }
  }
  return false;
}

/** Returns true when `trimmed` belongs to a doc or inline comment block. */
function isDocCommentLine(trimmed: string): boolean {
  if (trimmed.endsWith("*/")) {
    return true;
  }
  return trimmed.startsWith("//") || trimmed.startsWith("*");
}

/** Returns true when `trimmed` is non-empty code rather than an annotation above a function. */
function isBlockingCodeLine(trimmed: string): boolean {
  return trimmed.length > 0 && !trimmed.startsWith("@");
}

/** Returns true when `path` is a test source file across Kotlin, Java, TS, Go, or Rust conventions. */
function isTestFilePath(path: string): boolean {
  const lower = path.toLowerCase();
  if (lower.startsWith("test/") || TEST_PATH_MARKERS.some((m) => lower.includes(m))) {
    return true;
  }
  return TEST_FILE_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/** Returns the filename without directory or extension for matching companion tests. */
function fileStemOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}
