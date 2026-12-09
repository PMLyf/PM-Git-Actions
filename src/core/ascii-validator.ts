/**
 * Deterministic printable US-English ASCII and mangled-escape validator.
 *
 * Rejects non-ASCII characters (> 0x7E), disallowed ASCII control characters,
 * raw backslash escape tokens (`\b`, `\u`, `\x`), and mangled double-backslash
 * sequences before words in prose, PR metadata, commits, and added diff lines.
 */

import {
  fileExtensionOf,
  formatCodePoint,
  isAsciiAlnum,
  isAsciiDigit,
  isAsciiLetter,
} from "./char-utils.ts";

const MAX_VIOLATIONS_PER_TARGET = 5;

const BINARY_EXTENSIONS = new Set([
  "png", "jpg", "jpeg", "webp", "gif", "ico", "bmp", "jar", "aar", "zip",
  "gz", "tar", "apk", "aab", "ttf", "otf", "woff", "woff2", "pdf", "so", "class",
]);

const PROSE_DOC_EXTENSIONS = new Set(["md", "txt", "rst"]);
const CODE_COMMENT_EXTENSIONS = new Set([
  "kt", "kts", "java", "gradle", "xml", "ts", "tsx", "js", "jsx", "py", "go", "rs",
]);
const ALLOWED_CONTROL_CODES = new Set([0x09, 0x0a, 0x0d]);
const RAW_ESCAPE_LETTERS = new Set(["b", "u", "x"]);
const COMMENT_PREFIXES = ["//", "/*", "*", "# "] as const;

interface DiffScanState {
  newLineNum: number;
  inFence: boolean;
}

/** Returns true when `filePath` is a binary asset that must not be scanned as text. */
export function isBinaryPath(filePath: string): boolean {
  return BINARY_EXTENSIONS.has(fileExtensionOf(filePath));
}

/** Validates prose text (PR title, PR body, commit subject) against ASCII and escape rules. */
export function validateProseAscii(text: string, contextLabel: string): string[] {
  if (text.length === 0) {
    return [];
  }
  const violations: string[] = [];
  const lines = text.split("\n");
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    inFence = scanProseLine(lines[i] ?? "", `${contextLabel} line ${i + 1}`, inFence, violations);
    if (violations.length > MAX_VIOLATIONS_PER_TARGET) {
      break;
    }
  }
  return capViolations(violations, contextLabel);
}

/** Validates added (`+`) lines of one file's unified diff patch against ASCII and escape rules. */
export function validateAddedDiffAscii(patch: string, filePath: string): string[] {
  if (patch.length === 0 || isBinaryPath(filePath)) {
    return [];
  }
  const ext = fileExtensionOf(filePath);
  const violations: string[] = [];
  let state: DiffScanState = { newLineNum: 0, inFence: false };
  for (const rawLine of patch.split("\n")) {
    state = scanDiffPatchLine(rawLine, filePath, ext, state, violations);
    if (violations.length > MAX_VIOLATIONS_PER_TARGET) {
      break;
    }
  }
  return capViolations(violations, filePath);
}

/** Scans one prose line, tracking Markdown fenced code blocks so code examples stay exempt. */
function scanProseLine(
  rawLine: string,
  label: string,
  inFence: boolean,
  out: string[],
): boolean {
  checkLineCharacters(rawLine, label, out);
  if (isFenceLine(rawLine)) {
    return !inFence;
  }
  if (!inFence) {
    checkProseBackslashes(rawLine, label, out);
  }
  return inFence;
}

/** Processes one unified diff line and updates line counter and Markdown fence state. */
function scanDiffPatchLine(
  rawLine: string,
  filePath: string,
  ext: string,
  state: DiffScanState,
  out: string[],
): DiffScanState {
  if (rawLine.startsWith("@@")) {
    return { newLineNum: parseHunkNewStart(rawLine), inFence: false };
  }
  if (rawLine.startsWith(" ")) {
    return { newLineNum: state.newLineNum + 1, inFence: state.inFence };
  }
  return handleNonContextDiffLine(rawLine, filePath, ext, state, out);
}

/** Handles added (`+`) diff lines while ignoring file headers and removed (`-`) lines. */
function handleNonContextDiffLine(
  rawLine: string,
  filePath: string,
  ext: string,
  state: DiffScanState,
  out: string[],
): DiffScanState {
  if (!isAddedContentLine(rawLine)) {
    return state;
  }
  return inspectAddedDiffLine(rawLine.slice(1), filePath, ext, state, out);
}

/** Returns true when `rawLine` is a real added (`+`) diff line rather than a `+++` header. */
function isAddedContentLine(rawLine: string): boolean {
  return rawLine.startsWith("+") && !rawLine.startsWith("+++");
}

/** Inspects a single added (`+`) diff line for ASCII violations and mangled prose escapes. */
function inspectAddedDiffLine(
  content: string,
  filePath: string,
  ext: string,
  state: DiffScanState,
  out: string[],
): DiffScanState {
  const label = `${filePath}:${state.newLineNum}`;
  checkLineCharacters(content, label, out);
  const nextFence = checkAddedBackslashes(content, label, ext, state.inFence, out);
  return { newLineNum: state.newLineNum + 1, inFence: nextFence };
}

/** Runs prose/comment backslash scanning on an added diff line according to file extension. */
function checkAddedBackslashes(
  content: string,
  label: string,
  ext: string,
  inFence: boolean,
  out: string[],
): boolean {
  if (PROSE_DOC_EXTENSIONS.has(ext)) {
    return scanProseBackslashLine(content, label, inFence, out);
  }
  if (CODE_COMMENT_EXTENSIONS.has(ext) && isCommentLine(content)) {
    checkProseBackslashes(content, label, out);
  }
  return inFence;
}

/** Tracks fence markers and runs backslash scanning on one Markdown/doc diff line. */
function scanProseBackslashLine(
  content: string,
  label: string,
  inFence: boolean,
  out: string[],
): boolean {
  if (isFenceLine(content)) {
    return !inFence;
  }
  if (!inFence) {
    checkProseBackslashes(content, label, out);
  }
  return inFence;
}

/** Checks every code unit in `line` for non-ASCII (> 0x7E) or disallowed control characters. */
function checkLineCharacters(line: string, label: string, out: string[]): void {
  for (let i = 0; i < line.length; i++) {
    const reason = invalidCharReason(line.charCodeAt(i));
    if (reason !== null) {
      out.push(`Character encoding violation (${label} col ${i + 1}): ${reason}`);
      return;
    }
  }
}

/** Returns a diagnostic reason for a disallowed code unit, or `null` when printable ASCII. */
function invalidCharReason(code: number): string | null {
  if (code > 0x7e) {
    return `non-ASCII character ${formatCodePoint(code)}. Use printable US-English ASCII only.`;
  }
  return invalidControlReason(code);
}

/** Returns a diagnostic reason for DEL or disallowed low ASCII control codes. */
function invalidControlReason(code: number): string | null {
  if (code === 0x7f) {
    return "DEL control character U+007F is not allowed.";
  }
  if (code < 0x20 && !ALLOWED_CONTROL_CODES.has(code)) {
    return `control character ${formatCodePoint(code)} is not allowed.`;
  }
  return null;
}

/** Flags mangled double-backslash word escapes (`\\word`) outside inline Markdown backticks. */
function checkProseBackslashes(line: string, label: string, out: string[]): void {
  let inCodeSpan = false;
  for (let i = 0; i < line.length - 1; i++) {
    const ch = line.charAt(i);
    if (ch === "`") {
      inCodeSpan = !inCodeSpan;
      continue;
    }
    if (!inCodeSpan && recordBackslashViolation(line, i, label, out)) {
      return;
    }
  }
}

/** Records a backslash violation at `index` when present and returns true to stop scanning. */
function recordBackslashViolation(line: string, index: number, label: string, out: string[]): boolean {
  if (line.charAt(index) !== "\\") {
    return false;
  }
  const violation = inspectBackslashAt(line, index, label);
  if (violation === null) {
    return false;
  }
  out.push(violation);
  return true;
}

/** Inspects a backslash at `index` in prose for mangled `\\word` or raw escape tokens. */
function inspectBackslashAt(line: string, index: number, label: string): string | null {
  if (isMangledDoubleBackslash(line, index)) {
    return `Character encoding violation (${label} col ${index + 1}): mangled double-backslash sequence before word.`;
  }
  if (isRawEscapeToken(line, index)) {
    return `Character encoding violation (${label} col ${index + 1}): raw escape sequence '\\${line.charAt(index + 1)}' in prose.`;
  }
  return null;
}

/** Returns true when `line` at `index` holds `\\` immediately followed by a word or backtick. */
function isMangledDoubleBackslash(line: string, index: number): boolean {
  if (line.charAt(index + 1) !== "\\") {
    return false;
  }
  if (index + 2 >= line.length) {
    return false;
  }
  return isMangledFollowChar(line.charAt(index + 2));
}

/** Returns true when `ch` is alphanumeric, underscore, or backtick after `\\`. */
function isMangledFollowChar(ch: string): boolean {
  if (isAsciiAlnum(ch)) {
    return true;
  }
  return ch === "_" || ch === "`";
}

/** Returns true when `line` at `index` holds a raw `\b`, `\u`, or `\x` escape outside paths. */
function isRawEscapeToken(line: string, index: number): boolean {
  if (!RAW_ESCAPE_LETTERS.has(line.charAt(index + 1))) {
    return false;
  }
  const prev = index > 0 ? line.charAt(index - 1) : " ";
  return !isAsciiLetter(prev) && prev !== ":";
}

/** Parses the starting new-file line number from a unified diff hunk header (`@@ -a,b +c,d @@`). */
function parseHunkNewStart(header: string): number {
  const plusIndex = header.indexOf("+");
  if (plusIndex < 0) {
    return 1;
  }
  let end = plusIndex + 1;
  while (end < header.length && isAsciiDigit(header.charAt(end))) {
    end++;
  }
  const parsed = Number.parseInt(header.slice(plusIndex + 1, end), 10);
  return Number.isNaN(parsed) ? 1 : parsed;
}

/** Returns true when trimmed `line` opens or closes a Markdown fenced code block. */
function isFenceLine(line: string): boolean {
  const trimmed = line.trimStart();
  return trimmed.startsWith("```") || trimmed.startsWith("~~~");
}

/** Returns true when trimmed `line` starts with a standard single-line or block comment prefix. */
function isCommentLine(line: string): boolean {
  const trimmed = line.trimStart();
  return COMMENT_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/** Truncates verbose violation lists per target so CI logs remain scannable. */
function capViolations(violations: string[], label: string): string[] {
  if (violations.length <= MAX_VIOLATIONS_PER_TARGET) {
    return violations;
  }
  return [
    ...violations.slice(0, MAX_VIOLATIONS_PER_TARGET),
    `Character encoding violation (${label}): additional violations omitted (showing first ${MAX_VIOLATIONS_PER_TARGET}).`,
  ];
}
