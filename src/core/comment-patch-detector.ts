/**
 * Comment-only unified diff classifier (no Regex).
 *
 * Classifies comment-only edits in source or XML files so pure documentation
 * updates do not trigger UI screenshot or demo gates, while lone block delimiters,
 * nested comments, or control characters conservatively classify as code changes.
 */

import { fileExtensionOf, isAsciiWhitespace } from "./char-utils.ts";

/** Comment syntax family supported by comment-only patch detection. */
export type CommentSyntax = "slash" | "xml" | "none";

interface CommentSide {
  inBlock: boolean;
  blockOpenedByChange: boolean;
  inRawString: boolean;
}

interface CommentScanProgress {
  sides: [CommentSide, CommentSide];
  commentLines: number;
  sawCode: boolean;
}

const SLASH_COMMENT_EXTENSIONS = new Set([
  "kt", "kts", "java", "gradle", "ts", "tsx", "js", "jsx", "go", "rs", "cs", "cpp", "c", "h",
]);

const PATCH_METADATA_PREFIXES = [
  "+++", "---", "index ", "new file mode", "deleted file mode",
] as const;

const DIFF_LINE_MARKERS = new Set([" ", "+", "-"]);

/** Returns true for unified diff file metadata lines that are not source changes. */
export function isPatchMetadataLine(line: string): boolean {
  return PATCH_METADATA_PREFIXES.some((prefix) => line.startsWith(prefix));
}

/** Returns the comment syntax family for `filePath`. */
export function commentSyntaxOf(filePath: string): CommentSyntax {
  const ext = fileExtensionOf(filePath);
  if (SLASH_COMMENT_EXTENSIONS.has(ext)) {
    return "slash";
  }
  return ext === "xml" ? "xml" : "none";
}

/** Returns true when `patch` changes only comments in a supported language. */
export function isCommentOnlyPatch(patch: string, syntax: CommentSyntax): boolean {
  if (patch.length === 0 || syntax === "none") {
    return false;
  }
  const progress = scanCommentPatchLines(patch, syntax);
  return isCleanCommentScanResult(progress);
}

/** Scans all lines in `patch` and returns the accumulated comment-scan progress. */
function scanCommentPatchLines(patch: string, syntax: CommentSyntax): CommentScanProgress {
  const progress: CommentScanProgress = {
    sides: [newCommentSide(), newCommentSide()],
    commentLines: 0,
    sawCode: false,
  };
  for (const rawLine of patch.split("\n")) {
    applyCommentPatchLine(rawLine, progress, syntax);
    if (progress.sawCode) {
      return progress;
    }
  }
  return progress;
}

/** Returns true when scan saw zero code, at least one comment line, and no unclosed blocks. */
function isCleanCommentScanResult(progress: CommentScanProgress): boolean {
  if (progress.sawCode || progress.commentLines === 0) {
    return false;
  }
  return !hasOpenChangedBlock(progress.sides);
}

/** Applies one patch line classification onto mutable `progress`. */
function applyCommentPatchLine(
  rawLine: string,
  progress: CommentScanProgress,
  syntax: CommentSyntax,
): void {
  const step = evaluateCommentPatchLine(rawLine, progress.sides, syntax);
  if (step === "code") {
    progress.sawCode = true;
    return;
  }
  updateCommentProgressStep(step, progress);
}

/** Resets hunk sides or increments comment count for non-code patch steps. */
function updateCommentProgressStep(
  step: "skip" | "hunk" | "comment",
  progress: CommentScanProgress,
): void {
  if (step === "hunk") {
    progress.sides = [newCommentSide(), newCommentSide()];
    return;
  }
  if (step === "comment") {
    progress.commentLines++;
  }
}

/** Creates a fresh comment-state tracker for one side (old or new) of a unified hunk. */
function newCommentSide(): CommentSide {
  return { inBlock: false, blockOpenedByChange: false, inRawString: false };
}

/** Returns true when either side still has an unclosed block comment opened by a changed line. */
function hasOpenChangedBlock(sides: [CommentSide, CommentSide]): boolean {
  return sides[0].blockOpenedByChange || sides[1].blockOpenedByChange;
}

/** Evaluates one line in a patch for comment-only classification. */
function evaluateCommentPatchLine(
  line: string,
  sides: [CommentSide, CommentSide],
  syntax: CommentSyntax,
): "skip" | "hunk" | "comment" | "code" {
  if (line.startsWith("@@")) {
    return hasOpenChangedBlock(sides) ? "code" : "hunk";
  }
  if (isPatchMetadataLine(line)) {
    return "skip";
  }
  return evaluatePatchBodyLine(line, sides, syntax);
}

/** Evaluates a non-metadata hunk line (` `, `+`, `-`) for comment-only classification. */
function evaluatePatchBodyLine(
  line: string,
  sides: [CommentSide, CommentSide],
  syntax: CommentSyntax,
): "skip" | "comment" | "code" {
  const marker = line.length === 0 ? " " : line.charAt(0);
  if (!DIFF_LINE_MARKERS.has(marker)) {
    return "skip";
  }
  const body = stripTrailingCarriageReturn(line.slice(1));
  if (hasSuspiciousControlChar(body)) {
    return "code";
  }
  return classifyNonControlLine(marker, body.trim(), sides, syntax);
}

/** Skips blank lines and classifies non-blank patch content lines. */
function classifyNonControlLine(
  marker: string,
  trimmed: string,
  sides: [CommentSide, CommentSide],
  syntax: CommentSyntax,
): "skip" | "comment" | "code" {
  if (trimmed.length === 0) {
    return "skip";
  }
  return classifyCommentContent(marker, trimmed, sides, syntax);
}

/** Classifies a non-empty context or changed diff line against both comment state machines. */
function classifyCommentContent(
  marker: string,
  trimmed: string,
  sides: [CommentSide, CommentSide],
  syntax: CommentSyntax,
): "skip" | "comment" | "code" {
  if (marker === " ") {
    const okOld = scanContextCommentLine(sides[0], trimmed, syntax);
    const okNew = scanContextCommentLine(sides[1], trimmed, syntax);
    return okOld && okNew ? "skip" : "code";
  }
  const targetSide = marker === "-" ? sides[0] : sides[1];
  return isChangedCommentLine(targetSide, trimmed, syntax) ? "comment" : "code";
}

/** Updates comment state for an unchanged context line, returning false on broken blocks. */
function scanContextCommentLine(side: CommentSide, text: string, syntax: CommentSyntax): boolean {
  if (syntax === "xml") {
    return scanXmlContextLine(side, text);
  }
  if (side.inBlock) {
    return closeContextBlockIfEnded(side, text, "*/");
  }
  return updateSlashContextState(side, text);
}

/** Updates XML block-comment state for an unchanged context line. */
function scanXmlContextLine(side: CommentSide, text: string): boolean {
  if (side.inBlock) {
    return closeContextBlockIfEnded(side, text, "-->");
  }
  const openIdx = text.lastIndexOf("<!--");
  if (openIdx >= 0 && text.indexOf("-->", openIdx) < 0) {
    side.inBlock = true;
  }
  return true;
}

/** Closes an existing context block comment when `closeToken` appears; rejects changed-open blocks. */
function closeContextBlockIfEnded(side: CommentSide, text: string, closeToken: string): boolean {
  if (side.blockOpenedByChange) {
    return false;
  }
  if (text.includes(closeToken)) {
    side.inBlock = false;
  }
  return true;
}

/** Tracks opening slash block comments and triple-quoted raw strings in unchanged context lines. */
function updateSlashContextState(side: CommentSide, text: string): boolean {
  if (opensUnclosedSlashBlock(side, text)) {
    side.inBlock = true;
    return true;
  }
  if (togglesRawStringState(side, text)) {
    side.inRawString = !side.inRawString;
  }
  return true;
}

/** Returns true when `text` starts a multi-line `/*` comment outside raw strings. */
function opensUnclosedSlashBlock(side: CommentSide, text: string): boolean {
  if (side.inRawString || !text.startsWith("/*")) {
    return false;
  }
  return text.indexOf("*/", 2) < 0;
}

/** Returns true when `text` toggles triple-quoted raw string state on a non-comment line. */
function togglesRawStringState(side: CommentSide, text: string): boolean {
  if (!hasOddTripleQuotes(text)) {
    return false;
  }
  return side.inRawString || !text.startsWith("//");
}

/** Returns true when a changed line is purely a comment in `syntax`. */
function isChangedCommentLine(side: CommentSide, text: string, syntax: CommentSyntax): boolean {
  if (syntax === "xml") {
    return isChangedXmlCommentLine(side, text);
  }
  return isChangedSlashCommentLine(side, text);
}

/** Returns true when a changed slash-syntax line is purely a comment. */
function isChangedSlashCommentLine(side: CommentSide, text: string): boolean {
  if (side.inRawString) {
    return false;
  }
  if (side.inBlock) {
    return isChangedInsideSlashBlock(side, text);
  }
  return isChangedOutsideSlashBlock(side, text);
}

/** Handles changed XML lines inside or starting an `<!-- ... -->` comment. */
function isChangedXmlCommentLine(side: CommentSide, text: string): boolean {
  if (side.inBlock) {
    return isChangedInsideXmlBlock(side, text);
  }
  if (!text.startsWith("<!--")) {
    return false;
  }
  return openOrFinishXmlComment(side, text);
}

/** Validates a changed line inside an open XML block comment. */
function isChangedInsideXmlBlock(side: CommentSide, text: string): boolean {
  if (!side.blockOpenedByChange || text.includes("<!--")) {
    return false;
  }
  return closeXmlBlockIfPresent(side, text);
}

/** Closes an XML block comment when `-->` appears with no trailing code. */
function closeXmlBlockIfPresent(side: CommentSide, text: string): boolean {
  const closeAt = text.indexOf("-->");
  if (closeAt < 0) {
    return true;
  }
  if (text.slice(closeAt + 3).trim().length > 0) {
    return false;
  }
  side.inBlock = false;
  side.blockOpenedByChange = false;
  return true;
}

/** Handles a line starting with `<!--` that either closes on the same line or opens a block. */
function openOrFinishXmlComment(side: CommentSide, text: string): boolean {
  const closeAt = text.indexOf("-->", 4);
  if (closeAt >= 0) {
    return text.slice(closeAt + 3).trim().length === 0;
  }
  side.inBlock = true;
  side.blockOpenedByChange = true;
  return true;
}

/** Validates a changed line inside an open slash block comment. */
function isChangedInsideSlashBlock(side: CommentSide, text: string): boolean {
  if (text.includes("/*")) {
    return false;
  }
  const closeAt = text.indexOf("*/");
  if (closeAt < 0) {
    return isStarCommentLine(text) || text.startsWith("//");
  }
  return closeSlashBlockIfClean(side, text, closeAt);
}

/** Closes a slash block comment only when opened by a changed line with no trailing code. */
function closeSlashBlockIfClean(side: CommentSide, text: string, closeAt: number): boolean {
  if (!side.blockOpenedByChange) {
    return false;
  }
  if (!hasCleanSlashCloseLine(text, closeAt)) {
    return false;
  }
  side.inBlock = false;
  side.blockOpenedByChange = false;
  return true;
}

/** Verifies nothing follows `*/` and any prefix before `*/` is a valid star comment line. */
function hasCleanSlashCloseLine(text: string, closeAt: number): boolean {
  if (text.slice(closeAt + 2).trim().length > 0) {
    return false;
  }
  return closeAt === 0 || isStarCommentLine(text);
}

/** Validates a changed line outside an open slash block comment. */
function isChangedOutsideSlashBlock(side: CommentSide, text: string): boolean {
  if (text.startsWith("//")) {
    return !text.includes("/*") && !text.includes("*/");
  }
  return openOrFinishSlashBlock(side, text);
}

/** Handles a line starting with `/*` that either closes cleanly or opens a block comment. */
function openOrFinishSlashBlock(side: CommentSide, text: string): boolean {
  if (!text.startsWith("/*") || text.indexOf("/*", 2) >= 0) {
    return false;
  }
  const closeAt = text.indexOf("*/", 2);
  if (closeAt >= 0) {
    return text.slice(closeAt + 2).trim().length === 0;
  }
  side.inBlock = true;
  side.blockOpenedByChange = true;
  return true;
}

/** Returns true when `text` starts with `*` followed by end-of-line or whitespace. */
function isStarCommentLine(text: string): boolean {
  if (!text.startsWith("*")) {
    return false;
  }
  return text.length === 1 || isAsciiWhitespace(text.charAt(1));
}

/** Returns true when `text` contains an odd number of `"""` delimiters. */
function hasOddTripleQuotes(text: string): boolean {
  return (text.split('"""').length - 1) % 2 === 1;
}

/** Removes a single trailing `\r` from CRLF diff lines. */
function stripTrailingCarriageReturn(text: string): string {
  return text.endsWith("\r") ? text.slice(0, -1) : text;
}

/** Returns true when `text` contains control characters other than horizontal tab. */
function hasSuspiciousControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    if (isDisallowedControlCode(text.charCodeAt(i))) {
      return true;
    }
  }
  return false;
}

/** Returns true for ASCII/C1 control codes other than horizontal tab (0x09). */
function isDisallowedControlCode(code: number): boolean {
  if (code === 0x09) {
    return false;
  }
  if (code < 0x20) {
    return true;
  }
  return code >= 0x7f && code <= 0x9f;
}
