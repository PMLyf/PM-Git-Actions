/**
 * Per-line source hygiene rules enforced on added diff lines (no Regex).
 *
 * Checks semicolon-packed multi-statement lines, planning-ID chatter in comments,
 * optional `Regex`/`RegExp`/`Pattern.compile` bans, and untyped TypeScript `: any`.
 */

import { fileExtensionOf, isAsciiWhitespace, isIdentifierChar } from "./char-utils.ts";
import { type IndexedLine } from "./diff-parser.ts";
import { isCommentSyntaxLine, stripStringsAndLineComment } from "./complexity-metrics.ts";
import { containsPlanningId } from "./subject-validator.ts";

/** Subset of code quality flags governing per-line hygiene checks. */
export interface LineHygieneFlags {
  forbidRegex: boolean;
  forbidUntypedAny: boolean;
}

const REGEX_CALL_MARKERS = ["Regex(", ".toRegex(", "Pattern.compile(", "new RegExp("] as const;

/** Validates per-line rules on all added lines of `path` and appends findings to `failures`. */
export function validateAddedLineHygiene(
  path: string,
  addedLines: readonly IndexedLine[],
  isTest: boolean,
  flags: LineHygieneFlags,
  failures: string[],
): void {
  for (const entry of addedLines) {
    checkSingleAddedLine(path, entry, isTest, flags, failures);
  }
}

/** Checks one added source line for comment planning-ID chatter and code hygiene issues. */
function checkSingleAddedLine(
  path: string,
  entry: IndexedLine,
  isTest: boolean,
  flags: LineHygieneFlags,
  failures: string[],
): void {
  if (!isTest && hasPlanningIdInComment(entry.text)) {
    failures.push(
      `Code wording (${path}:${entry.lineNumber}): avoid planning/task IDs in comments; explain why the code exists in plain words.`,
    );
  }
  checkStrippedCodeLine(path, entry, isTest, flags, failures);
}

/** Strips comments/strings from `entry` and runs statement and language hygiene checks. */
function checkStrippedCodeLine(
  path: string,
  entry: IndexedLine,
  isTest: boolean,
  flags: LineHygieneFlags,
  failures: string[],
): void {
  const code = stripStringsAndLineComment(entry.text).trim();
  if (code.length === 0 || isCommentSyntaxLine(code)) {
    return;
  }
  checkCodeLineViolations(path, entry.lineNumber, code, isTest, flags, failures);
}

/** Checks stripped code on one added line for semicolon packing, `Regex`, and untyped `any`. */
function checkCodeLineViolations(
  path: string,
  lineNumber: number,
  code: string,
  isTest: boolean,
  flags: LineHygieneFlags,
  failures: string[],
): void {
  if (hasSemicolonPackedStatements(code)) {
    failures.push(`Code quality (${path}:${lineNumber}): do not pack multiple statements onto one line with ';'.`);
  }
  if (isTest) {
    return;
  }
  checkProductionHygiene(path, lineNumber, code, flags, failures);
}

/** Checks production-only regex and TypeScript untyped `any` rules on one stripped line. */
function checkProductionHygiene(
  path: string,
  lineNumber: number,
  code: string,
  flags: LineHygieneFlags,
  failures: string[],
): void {
  if (flags.forbidRegex && containsForbiddenRegex(code)) {
    failures.push(`Language hygiene (${path}:${lineNumber}): avoid Regex/RegExp; use linear string/char scanning.`);
  }
  if (shouldFlagUntypedAny(path, code, flags)) {
    failures.push(`Language hygiene (${path}:${lineNumber}): avoid untyped 'any' in TypeScript; use explicit types or 'unknown'.`);
  }
}

/** Returns true when untyped `any` enforcement is enabled for a TypeScript file and matched. */
function shouldFlagUntypedAny(path: string, code: string, flags: LineHygieneFlags): boolean {
  if (!flags.forbidUntypedAny || !isTypeScriptPath(path)) {
    return false;
  }
  return containsUntypedAny(code);
}

/** Returns true when `code` packs two executable statements onto one line separated by `;`. */
function hasSemicolonPackedStatements(code: string): boolean {
  if (isForLoopOrInlineTypeLine(code)) {
    return false;
  }
  const semiIdx = code.indexOf(";");
  if (semiIdx < 0) {
    return false;
  }
  return code.slice(semiIdx + 1).trim().length > 0;
}

/** Exempts `for (a; b; c)` headers and TypeScript inline object type annotations (`{ a: T; b: U }`). */
function isForLoopOrInlineTypeLine(code: string): boolean {
  if (code.startsWith("for (") || code.startsWith("for(")) {
    return true;
  }
  return isInlineTypeBraceSemicolon(code);
}

/** Returns true when the semicolon sits inside a TypeScript inline object type literal `{ ... }`. */
function isInlineTypeBraceSemicolon(code: string): boolean {
  const semiIdx = code.indexOf(";");
  const openBrace = code.lastIndexOf("{", semiIdx);
  const closeBrace = code.indexOf("}", semiIdx);
  if (openBrace < 0 || closeBrace < 0) {
    return false;
  }
  return code.slice(openBrace, closeBrace).includes(":");
}

/** Returns true when `code` invokes forbidden `Regex`/`RegExp`/`Pattern.compile` APIs. */
function containsForbiddenRegex(code: string): boolean {
  return REGEX_CALL_MARKERS.some((marker) => hasBoundedMarker(code, marker));
}

/** Verifies `marker` appears in `code` without a preceding identifier character (avoids `isRegex(`). */
function hasBoundedMarker(code: string, marker: string): boolean {
  let cursor = 0;
  while (cursor < code.length) {
    const idx = code.indexOf(marker, cursor);
    if (idx < 0) {
      return false;
    }
    if (isStandaloneMarkerMatch(code, marker, idx)) {
      return true;
    }
    cursor = idx + marker.length;
  }
  return false;
}

/** Returns true when `marker` at `idx` starts with a dot or follows a non-identifier boundary. */
function isStandaloneMarkerMatch(code: string, marker: string, idx: number): boolean {
  if (marker.startsWith(".") || idx === 0) {
    return true;
  }
  return !isIdentifierChar(code.charAt(idx - 1));
}

/** Returns true when TypeScript `code` contains an explicit `: any` or `as any` type annotation. */
function containsUntypedAny(code: string): boolean {
  return hasTokenVariant(code, ": any") || hasTokenVariant(code, "as any");
}

/** Checks that `token` appears followed by a delimiter rather than a longer word like `anyway`. */
function hasTokenVariant(code: string, token: string): boolean {
  const idx = code.indexOf(token);
  if (idx < 0) {
    return false;
  }
  const afterIdx = idx + token.length;
  if (afterIdx >= code.length) {
    return true;
  }
  const next = code.charAt(afterIdx);
  return isAsciiWhitespace(next) || ",;)>[]|&".includes(next);
}

/** Returns true when a comment on `rawLine` contains forbidden planning/task ID chatter. */
function hasPlanningIdInComment(rawLine: string): boolean {
  const commentIdx = rawLine.indexOf("//");
  if (commentIdx < 0) {
    return false;
  }
  return containsPlanningId(rawLine.slice(commentIdx + 2));
}

/** Returns true when `path` is a `.ts` or `.tsx` file. */
function isTypeScriptPath(path: string): boolean {
  const ext = fileExtensionOf(path);
  return ext === "ts" || ext === "tsx";
}
