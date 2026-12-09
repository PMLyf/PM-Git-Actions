/**
 * Language-agnostic brace-block function extractor and Sonar-style complexity analyzer (no Regex).
 *
 * Supports Kotlin, Java, TypeScript, JavaScript, Go, and Rust function declarations so
 * cognitive complexity, nesting depth, branch count, and length budgets work in any repo
 * without spinning up a compiler or heavy build toolchain in CI.
 */

import { isAsciiWhitespace, isIdentifierChar } from "./char-utils.ts";

/** Extracted source span of one brace-delimited function in a file. */
export interface FunctionSpan {
  name: string;
  startLine: number;
  endLine: number;
  isPublicOrExported: boolean;
  isExemptFromLength: boolean;
}

/** Aggregated per-function complexity and branching metrics. */
export interface FunctionMetrics {
  cognitiveComplexity: number;
  maxNestingDepth: number;
  ifCount: number;
  booleanOperatorCount: number;
  lineCount: number;
}

interface QuoteState {
  quote: string;
  escaped: boolean;
}

const CONTROL_KEYWORDS = ["if", "when", "switch", "for", "while", "catch"] as const;
const FUNCTION_PREFIXES = ["fun ", "function ", "func ", "fn "] as const;
const COMMENT_PREFIXES = ["//", "/*", "*", "*/"] as const;
const PUBLIC_PREFIXES = ["export ", "pub ", "fun "] as const;
const QUOTE_CHARS = new Set(['"', "'", "`"]);

/** Strips string literals and `//` line comments from `raw` so scanners inspect code only. */
export function stripStringsAndLineComment(raw: string): string {
  let out = "";
  let state: QuoteState = { quote: "", escaped: false };
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charAt(i);
    if (state.quote.length > 0) {
      state = advanceQuotedState(ch, state);
      continue;
    }
    if (isLineCommentStart(raw, i)) {
      break;
    }
    const step = consumeUnquotedChar(ch, state);
    state = step.state;
    out += step.emitted;
  }
  return out;
}

/** Returns true when trimmed `code` is purely a comment line or block-comment delimiter. */
export function isCommentSyntaxLine(code: string): boolean {
  return COMMENT_PREFIXES.some((prefix) => code.startsWith(prefix));
}

/** Extracts top-level and member brace-delimited functions from `sourceLines` (1-based line numbers). */
export function extractFunctions(sourceLines: readonly string[]): FunctionSpan[] {
  const spans: FunctionSpan[] = [];
  let lineIndex = 0;
  while (lineIndex < sourceLines.length) {
    const span = tryParseFunctionAt(sourceLines, lineIndex);
    if (span !== null) {
      spans.push(span);
      lineIndex = span.endLine;
      continue;
    }
    lineIndex++;
  }
  return spans;
}

/** Computes cognitive complexity, peak nesting depth, `if` count, boolean ops, and line count. */
export function analyzeFunctionMetrics(bodyLines: readonly string[]): FunctionMetrics {
  let complexity = 0;
  let maxNesting = 0;
  let ifCount = 0;
  let boolOps = 0;
  let braceNesting = 0;
  for (const raw of bodyLines) {
    const code = stripStringsAndLineComment(raw).trim();
    if (code.length === 0 || isCommentSyntaxLine(code)) {
      continue;
    }
    const blockNesting = computeBlockNesting(braceNesting, code);
    complexity += computeLineComplexity(code, blockNesting);
    ifCount += countKeywordOccurrences(code, "if");
    boolOps += countBooleanOperators(code);
    braceNesting = updateBraceNesting(braceNesting, code);
    maxNesting = Math.max(maxNesting, effectiveControlNesting(code, blockNesting));
  }
  return {
    cognitiveComplexity: complexity,
    maxNestingDepth: maxNesting,
    ifCount,
    booleanOperatorCount: boolOps,
    lineCount: bodyLines.length,
  };
}

/** Counts standalone occurrences of `keyword` bounded by non-identifier characters in `code`. */
export function countKeywordOccurrences(code: string, keyword: string): number {
  let count = 0;
  let cursor = 0;
  while (cursor <= code.length - keyword.length) {
    const idx = code.indexOf(keyword, cursor);
    if (idx < 0) {
      break;
    }
    if (isKeywordBoundary(code, idx, keyword.length)) {
      count++;
    }
    cursor = idx + keyword.length;
  }
  return count;
}

/** Counts logical `&&` and `||` operators in stripped `code`. */
export function countBooleanOperators(code: string): number {
  let count = 0;
  for (let i = 0; i < code.length - 1; i++) {
    const pair = code.slice(i, i + 2);
    if (pair === "&&" || pair === "||") {
      count++;
      i++;
    }
  }
  return count;
}

/** Returns true when `raw` starts a `//` line comment at index `i`. */
function isLineCommentStart(raw: string, i: number): boolean {
  return raw.charAt(i) === "/" && raw.charAt(i + 1) === "/";
}

/** Opens a quote state or emits an unquoted source character. */
function consumeUnquotedChar(
  ch: string,
  state: QuoteState,
): { state: QuoteState; emitted: string } {
  if (QUOTE_CHARS.has(ch)) {
    return { state: { quote: ch, escaped: false }, emitted: "" };
  }
  return { state, emitted: ch };
}

/** Advances string-literal quote and escape tracking by one character. */
function advanceQuotedState(ch: string, state: QuoteState): QuoteState {
  if (state.escaped) {
    return { quote: state.quote, escaped: false };
  }
  if (ch === "\\") {
    return { quote: state.quote, escaped: true };
  }
  return ch === state.quote ? { quote: "", escaped: false } : state;
}

/** Attempts to parse a brace-delimited function starting at 0-based `startIndex`. */
function tryParseFunctionAt(
  sourceLines: readonly string[],
  startIndex: number,
): FunctionSpan | null {
  const code = stripStringsAndLineComment(sourceLines[startIndex] ?? "").trim();
  const fnName = extractFunctionName(code);
  if (fnName === null) {
    return null;
  }
  return buildFunctionSpan(sourceLines, startIndex, code, fnName);
}

/** Locates matching opening and closing braces to build a complete `FunctionSpan`. */
function buildFunctionSpan(
  sourceLines: readonly string[],
  startIndex: number,
  code: string,
  fnName: string,
): FunctionSpan | null {
  const openBraceLine = findSignatureOpenBraceLine(sourceLines, startIndex);
  if (openBraceLine < 0) {
    return null;
  }
  const endIndex = findMatchingCloseBraceLine(sourceLines, openBraceLine);
  if (endIndex < openBraceLine) {
    return null;
  }
  return {
    name: fnName,
    startLine: startIndex + 1,
    endLine: endIndex + 1,
    isPublicOrExported: isPublicSignature(code),
    isExemptFromLength: hasComposableAnnotationAbove(sourceLines, startIndex),
  };
}

/** Extracts the function identifier from a declaration line containing `fun`/`function`/`func`/`fn`. */
function extractFunctionName(code: string): string | null {
  if (code.length === 0 || isCommentSyntaxLine(code)) {
    return null;
  }
  for (const prefix of FUNCTION_PREFIXES) {
    const idx = findKeywordPrefixIndex(code, prefix);
    if (idx >= 0) {
      return readIdentifierAfter(code, idx + prefix.length);
    }
  }
  return null;
}

/** Finds a function keyword prefix at line start or right after whitespace. */
function findKeywordPrefixIndex(code: string, prefix: string): number {
  let cursor = 0;
  while (cursor < code.length) {
    const idx = code.indexOf(prefix, cursor);
    if (idx < 0) {
      return -1;
    }
    if (idx === 0 || isAsciiWhitespace(code.charAt(idx - 1))) {
      return idx;
    }
    cursor = idx + prefix.length;
  }
  return -1;
}

/** Reads the identifier name immediately following a function keyword (skipping generics). */
function readIdentifierAfter(code: string, startIndex: number): string | null {
  let idx = skipSpacesAndGenerics(code, startIndex);
  let name = "";
  while (idx < code.length && isIdentifierChar(code.charAt(idx))) {
    name += code.charAt(idx);
    idx++;
  }
  return name.length > 0 ? name : null;
}

/** Skips spaces and leading generic `<T>` parameter lists before a function name. */
function skipSpacesAndGenerics(code: string, startIndex: number): number {
  const idx = skipAsciiSpaces(code, startIndex);
  if (code.charAt(idx) !== "<") {
    return idx;
  }
  const closeAngle = code.indexOf(">", idx + 1);
  return closeAngle < 0 ? idx : skipAsciiSpaces(code, closeAngle + 1);
}

/** Advances `index` past any contiguous ASCII whitespace in `code`. */
function skipAsciiSpaces(code: string, index: number): number {
  let cursor = index;
  while (cursor < code.length && isAsciiWhitespace(code.charAt(cursor))) {
    cursor++;
  }
  return cursor;
}

/** Searches up to 8 lines ahead for the opening `{` of a multi-line function signature. */
function findSignatureOpenBraceLine(sourceLines: readonly string[], startIndex: number): number {
  const limit = Math.min(sourceLines.length, startIndex + 8);
  for (let i = startIndex; i < limit; i++) {
    const code = stripStringsAndLineComment(sourceLines[i] ?? "");
    if (code.includes("{")) {
      return i;
    }
    if (code.includes("=") && !code.includes("=>")) {
      return -1;
    }
  }
  return -1;
}

/** Finds the 0-based line index where the opening brace at `openLine` closes back to depth 0. */
function findMatchingCloseBraceLine(sourceLines: readonly string[], openLine: number): number {
  let depth = 0;
  for (let i = openLine; i < sourceLines.length; i++) {
    const code = stripStringsAndLineComment(sourceLines[i] ?? "");
    depth += countChar(code, "{") - countChar(code, "}");
    if (depth <= 0) {
      return i;
    }
  }
  return -1;
}

/** Returns true when a function declaration is exported (TS/JS) or public (Kotlin/Rust/Go). */
function isPublicSignature(code: string): boolean {
  if (code.startsWith("private ") || code.startsWith("protected ")) {
    return false;
  }
  return PUBLIC_PREFIXES.some((prefix) => code.startsWith(prefix));
}

/** Returns true when the lines immediately above `startIndex` carry `@Composable`. */
function hasComposableAnnotationAbove(sourceLines: readonly string[], startIndex: number): boolean {
  const from = Math.max(0, startIndex - 3);
  for (let i = from; i < startIndex; i++) {
    if ((sourceLines[i] ?? "").trim().startsWith("@Composable")) {
      return true;
    }
  }
  return false;
}

/** Adjusts brace depth for closing braces that precede control tokens on the same line. */
function computeBlockNesting(braceNesting: number, code: string): number {
  return Math.max(0, braceNesting - countLeadingCloseBraces(code));
}

/** Computes Sonar-style cognitive complexity contribution for one stripped code line. */
function computeLineComplexity(code: string, blockNesting: number): number {
  const nestingPenalty = Math.max(0, blockNesting - 1);
  let score = countBooleanOperators(code);
  for (const keyword of CONTROL_KEYWORDS) {
    const hits = countKeywordOccurrences(code, keyword);
    score += hits * (1 + nestingPenalty);
  }
  return score;
}

/** Returns the effective control-flow nesting depth when `code` introduces a control keyword. */
function effectiveControlNesting(code: string, blockNesting: number): number {
  const hasControl = CONTROL_KEYWORDS.some((kw) => countKeywordOccurrences(code, kw) > 0);
  return hasControl ? blockNesting : 0;
}

/** Updates running brace depth from net `{` minus `}` characters on `code`. */
function updateBraceNesting(braceNesting: number, code: string): number {
  return Math.max(0, braceNesting + countChar(code, "{") - countChar(code, "}"));
}

/** Counts leading `}` characters at the start of trimmed `code`. */
function countLeadingCloseBraces(code: string): number {
  let count = 0;
  while (count < code.length && code.charAt(count) === "}") {
    count++;
  }
  return count;
}

/** Counts occurrences of single character `target` in `text`. */
function countChar(text: string, target: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charAt(i) === target) {
      count++;
    }
  }
  return count;
}

/** Verifies `code` around `[idx, idx + len)` has non-identifier boundaries on both sides. */
function isKeywordBoundary(code: string, idx: number, len: number): boolean {
  if (!hasOpenBoundary(code, idx)) {
    return false;
  }
  return hasCloseBoundary(code, idx + len);
}

/** Returns true when the character before `idx` is absent or not an identifier char. */
function hasOpenBoundary(code: string, idx: number): boolean {
  return idx === 0 || !isIdentifierChar(code.charAt(idx - 1));
}

/** Returns true when the character at `afterIdx` is absent or not an identifier char. */
function hasCloseBoundary(code: string, afterIdx: number): boolean {
  return afterIdx >= code.length || !isIdentifierChar(code.charAt(afterIdx));
}
