/**
 * Deterministic PR truthfulness and body sanity validator (no Regex).
 *
 * Cross-checks PR descriptions against the real net diff and commit subjects to catch:
 * 1. Missing required PR contract sections (`Summary`, `Changes`, `Validation Plan`).
 * 2. Generic AI summaries that fail to describe substantive commits (stemmed matching).
 * 3. Ghost-fix claims: backticked tokens claimed as removed/replaced that never appear on
 *    any removed (`-`) diff line.
 * 4. Undescribed file edits: changed source/config files absent from the PR description.
 */

import {
  allCharsMatch,
  fileExtensionOf,
  isAsciiDigit,
  isIdentifierChar,
  splitLowerWords,
} from "./char-utils.ts";
import { type FileDiffHunk, commentSyntaxOf, isCommentOnlyPatch } from "./diff-parser.ts";
import { isExemptSubject } from "./subject-validator.ts";

const MAX_COVERED_SOURCE_FILES = 15;
const MAX_VERB_WINDOW = 48;
const MAX_PARTICIPLE_WINDOW = 20;

const REQUIRED_SECTIONS = ["## summary", "## changes", "## validation plan"] as const;

const STEM_SUFFIX_RULES: readonly (readonly [string, number])[] = [
  ["ing", 5],
  ["ed", 4],
  ["es", 4],
  ["s", 4],
];

const STOP_WORDS = new Set([
  "task", "tasks", "with", "from", "into", "after", "before", "this", "that",
  "these", "those", "update", "updates", "updated", "add", "added", "adding",
  "remove", "removed", "removing", "fix", "fixed", "fixing", "build", "test",
  "tests", "docs", "pull", "request", "requests", "change", "changes", "changed",
  "workflow", "workflows", "merge", "merged", "code", "file", "files",
]);

const REMOVAL_VERBS = new Set([
  "remove", "removed", "removing", "replace", "replaced", "replacing",
  "strip", "stripped", "stripping", "drop", "dropped", "dropping",
  "delete", "deleted", "deleting", "eliminate", "eliminated", "eliminating",
]);

const REMOVAL_PARTICIPLES = new Set([
  "removed", "stripped", "dropped", "deleted", "eliminated", "replaced",
]);

const CLAUSE_STOP_WORDS = new Set([
  "with", "to", "into", "using", "via", "by", "from", "in", "across", "instead",
]);

const TRACKED_EXTENSIONS = new Set([
  "kt", "kts", "java", "ts", "tsx", "js", "jsx", "py", "go", "rs",
  "yml", "yaml", "json", "toml", "xml", "gradle", "md",
]);

const GENERIC_FILENAMES = new Set([
  "build.gradle.kts", "settings.gradle.kts", "package.json", "tsconfig.json",
  "index.ts", "main.kt", "readme.md",
]);

const IGNORED_REMOVAL_TOKENS = new Set([
  "true", "false", "null", "pass", "fail", "clean", "draft", "develop", "main", "none",
]);

/** Input payload for running all PR truthfulness and sanity checks. */
export interface TruthfulnessInput {
  body: string;
  commitSubjects: readonly string[];
  hunks: ReadonlyMap<string, FileDiffHunk>;
  maxCoveredFiles?: number;
}

/** Runs structure, commit alignment, ghost-fix removal, and file-coverage checks. */
export function validatePrTruthfulness(input: TruthfulnessInput): string[] {
  const failures: string[] = [];
  const bodyLower = input.body.toLowerCase();
  failures.push(...validatePrStructure(input.body, bodyLower));
  failures.push(...validateCommitAlignment(input.commitSubjects, bodyLower));
  failures.push(...validateRemovedTokenClaims(input.body, input.hunks));
  const maxFiles = input.maxCoveredFiles ?? MAX_COVERED_SOURCE_FILES;
  failures.push(...validateChangedFileCoverage(bodyLower, input.hunks, maxFiles));
  return failures;
}

/** Verifies the PR body is non-empty, NUL-free, and includes all required Markdown headings. */
export function validatePrStructure(body: string, bodyLower: string): string[] {
  if (body.trim().length === 0) {
    return ["PR body is empty. Fill in Summary, Changes, and Validation Plan."];
  }
  const failures: string[] = [];
  if (body.includes("\u0000")) {
    failures.push("PR body contains NUL characters (encoding corruption).");
  }
  failures.push(...findMissingSections(bodyLower));
  return failures;
}

/** Verifies substantive commit subjects share stemmed keywords with the PR body. */
export function validateCommitAlignment(
  commitSubjects: readonly string[],
  bodyLower: string,
): string[] {
  const failures: string[] = [];
  for (const subject of commitSubjects) {
    const failure = checkSingleCommitAlignment(subject, bodyLower);
    if (failure !== null) {
      failures.push(failure);
    }
  }
  return failures;
}

/**
 * Verifies backticked tokens claimed as removed/replaced in `body` appear on `-` diff lines.
 *
 * Catches hallucinated "ghost fixes" where an agent claims to have removed a symbol or
 * config entry that is still untouched in the actual diff.
 */
export function validateRemovedTokenClaims(
  body: string,
  hunks: ReadonlyMap<string, FileDiffHunk>,
): string[] {
  if (hunks.size === 0) {
    return [];
  }
  const claimedTokens = extractClaimedRemovedTokens(body);
  if (claimedTokens.length === 0) {
    return [];
  }
  const removedTexts = collectAllRemovedTexts(hunks);
  return claimedTokens
    .filter((token) => !removedTexts.some((line) => line.includes(token)))
    .map(
      (token) =>
        `PR truthfulness failure: body claims to remove/replace '${token}', ` +
        `but '${token}' does not appear on any removed ('-') line in the net PR diff.`,
    );
}

/** Verifies changed source/config files (up to `maxFiles`) are referenced in the PR body. */
export function validateChangedFileCoverage(
  bodyLower: string,
  hunks: ReadonlyMap<string, FileDiffHunk>,
  maxFiles: number,
): string[] {
  const trackedPaths = [...hunks.keys()].filter(isTrackedCoveragePath);
  if (trackedPaths.length === 0 || trackedPaths.length > maxFiles) {
    return [];
  }
  return trackedPaths
    .filter((filePath) => !expectedMarkersForPath(filePath).some((m) => bodyLower.includes(m)))
    .map((filePath) => `PR truthfulness failure: changed file '${filePath}' is not described in the PR body.`);
}

/** Returns true when at least one non-comment-only file matches a UI path prefix. */
export function hasSubstantiveUiChange(
  hunks: ReadonlyMap<string, FileDiffHunk>,
  uiPrefixes: readonly string[],
): boolean {
  for (const [filePath, hunk] of hunks) {
    const matchesUi = uiPrefixes.some((prefix) => filePath.startsWith(prefix));
    if (matchesUi && !isCommentOnlyPatch(hunk.rawPatch, commentSyntaxOf(filePath))) {
      return true;
    }
  }
  return false;
}

/** Returns failure messages for any required Markdown section absent from `bodyLower`. */
function findMissingSections(bodyLower: string): string[] {
  return REQUIRED_SECTIONS
    .filter((section) => !bodyLower.includes(section))
    .map((section) => `Missing required PR body section: '${section}'.`);
}

/** Checks keyword alignment between one commit headline and the lowercased PR body. */
function checkSingleCommitAlignment(subject: string, bodyLower: string): string | null {
  const headline = (subject.split("\n")[0] ?? "").trim();
  if (headline.length === 0 || isExemptSubject(headline)) {
    return null;
  }
  const tokens = extractSubjectTokens(headline);
  if (tokens.length === 0) {
    return null;
  }
  return formatAlignmentFailureIfInsufficient(headline, tokens, bodyLower);
}

/** Returns an alignment failure when fewer than required tokens match `bodyLower`. */
function formatAlignmentFailureIfInsufficient(
  headline: string,
  tokens: readonly string[],
  bodyLower: string,
): string | null {
  const matched = tokens.filter((token) => tokenMatchesBody(token, bodyLower));
  const required = tokens.length >= 3 ? 2 : 1;
  if (matched.length >= required) {
    return null;
  }
  return (
    `PR body does not describe substantive commit '${headline}'. ` +
    `Expected at least ${required} keyword match(es) from: ${tokens.join(", ")}.`
  );
}

/** Extracts up to 6 meaningful non-stop-word tokens from a bracketed commit headline. */
function extractSubjectTokens(headline: string): string[] {
  const stripped = stripLeadingBrackets(headline);
  const unique = new Set<string>();
  for (const word of splitLowerWords(stripped)) {
    if (isMeaningfulSubjectWord(word)) {
      unique.add(word);
    }
  }
  return [...unique].slice(0, 6);
}

/** Returns true when `word` is long enough, not a stop word, and not purely numeric. */
function isMeaningfulSubjectWord(word: string): boolean {
  if (word.length < 4 || STOP_WORDS.has(word)) {
    return false;
  }
  return !allCharsMatch(word, isAsciiDigit);
}

/** Strips leading `[category][scope]` tokens from a commit headline before tokenization. */
function stripLeadingBrackets(headline: string): string {
  let cursor = 0;
  while (cursor < headline.length && headline.charAt(cursor) === "[") {
    const close = headline.indexOf("]", cursor + 1);
    if (close < 0) {
      break;
    }
    cursor = close + 1;
  }
  return headline.slice(cursor).trim();
}

/** Returns true when `token` or any simple English stem of `token` appears in `bodyLower`. */
function tokenMatchesBody(token: string, bodyLower: string): boolean {
  return wordStemsOf(token).some((stem) => bodyLower.includes(stem));
}

/** Computes simple deterministic word stems for English plural/verb suffixes. */
function wordStemsOf(word: string): string[] {
  const stems = new Set<string>([word]);
  for (const [suffix, minLength] of STEM_SUFFIX_RULES) {
    if (word.length > minLength && word.endsWith(suffix)) {
      stems.add(word.slice(0, -suffix.length));
    }
  }
  return [...stems];
}

/** Extracts unique verifiable code tokens claimed as removed/replaced outside fenced blocks. */
export function extractClaimedRemovedTokens(body: string): string[] {
  const claimed = new Set<string>();
  let inFence = false;
  for (const rawLine of body.split("\n")) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) {
      scanLineForRemovalClaims(trimmed, claimed);
    }
  }
  return [...claimed];
}

/** Scans inline backtick spans on one Markdown line for active or passive removal claims. */
function scanLineForRemovalClaims(line: string, out: Set<string>): void {
  let cursor = 0;
  while (cursor < line.length) {
    const open = line.indexOf("`", cursor);
    if (open < 0) {
      break;
    }
    const close = line.indexOf("`", open + 1);
    if (close < 0) {
      break;
    }
    recordRemovalClaimIfMatched(line, open, close, out);
    cursor = close + 1;
  }
}

/** Records a backticked token when its immediate prose clause claims removal or replacement. */
function recordRemovalClaimIfMatched(line: string, open: number, close: number, out: Set<string>): void {
  const token = line.slice(open + 1, close).trim();
  if (!isVerifiableCodeToken(token)) {
    return;
  }
  const before = line.slice(Math.max(0, open - MAX_VERB_WINDOW), open);
  const after = line.slice(close + 1, Math.min(line.length, close + 1 + MAX_PARTICIPLE_WINDOW));
  if (hasPrecedingRemovalVerb(before) || hasTrailingRemovalParticiple(after)) {
    out.add(token);
  }
}

/** Returns true when `token` looks like a concrete symbol/key worth verifying in the diff. */
function isVerifiableCodeToken(token: string): boolean {
  if (!hasVerifiableTokenBounds(token)) {
    return false;
  }
  return allCharsMatch(token, isTokenIdentifierChar);
}

/** Checks minimum length, absence of spaces/slashes, and ignored keyword list for `token`. */
function hasVerifiableTokenBounds(token: string): boolean {
  if (token.length < 3 || IGNORED_REMOVAL_TOKENS.has(token.toLowerCase())) {
    return false;
  }
  return !hasPathOrSpaceChar(token);
}

/** Returns true when `token` contains a space or path slash. */
function hasPathOrSpaceChar(token: string): boolean {
  return token.includes(" ") || token.includes("/");
}

/** Returns true when `ch` is valid inside a verifiable code symbol token. */
function isTokenIdentifierChar(ch: string): boolean {
  if (isIdentifierChar(ch)) {
    return true;
  }
  return ch === "." || ch === "-";
}

/** Returns true when the prose clause immediately before a token contains an active removal verb. */
function hasPrecedingRemovalVerb(before: string): boolean {
  const clause = sliceAfterClauseBoundary(before);
  const words = splitLowerWords(clause);
  const verbIdx = findLastRemovalVerbIndex(words);
  if (verbIdx < 0) {
    return false;
  }
  const trailing = words.slice(verbIdx + 1);
  return trailing.length <= 4 && !trailing.some((w) => CLAUSE_STOP_WORDS.has(w));
}

/** Returns true when the text immediately after a token begins with a passive removal participle. */
function hasTrailingRemovalParticiple(after: string): boolean {
  const words = splitLowerWords(after).slice(0, 3);
  return words.some((w) => REMOVAL_PARTICIPLES.has(w));
}

/** Slices `text` after the last punctuation clause separator (`.`, `;`, `,`, `:`). */
function sliceAfterClauseBoundary(text: string): string {
  const idx = Math.max(
    text.lastIndexOf("."),
    text.lastIndexOf(";"),
    text.lastIndexOf(","),
    text.lastIndexOf(":"),
  );
  return idx >= 0 ? text.slice(idx + 1) : text;
}

/** Finds the rightmost index of any removal verb in `words`, or `-1`. */
function findLastRemovalVerbIndex(words: readonly string[]): number {
  for (let i = words.length - 1; i >= 0; i--) {
    if (REMOVAL_VERBS.has(words[i] ?? "")) {
      return i;
    }
  }
  return -1;
}

/** Collects all removed (`-`) line strings across every file hunk in the PR diff. */
function collectAllRemovedTexts(hunks: ReadonlyMap<string, FileDiffHunk>): string[] {
  const lines: string[] = [];
  for (const hunk of hunks.values()) {
    for (const entry of hunk.removedLines) {
      lines.push(entry.text);
    }
  }
  return lines;
}

/** Returns true when `filePath` is a source/config file required to be mentioned in the PR body. */
function isTrackedCoveragePath(filePath: string): boolean {
  return TRACKED_EXTENSIONS.has(fileExtensionOf(filePath));
}

/** Computes lowercase path markers that satisfy changed-file coverage in a PR body. */
function expectedMarkersForPath(filePath: string): string[] {
  const lower = filePath.toLowerCase();
  const baseName = lower.slice(lower.lastIndexOf("/") + 1);
  if (GENERIC_FILENAMES.has(baseName)) {
    return [lower];
  }
  const stem = baseName.includes(".") ? baseName.slice(0, baseName.lastIndexOf(".")) : baseName;
  return stem.length >= 4 ? [lower, baseName, stem] : [lower, baseName];
}
