/**
 * Pure unified-diff parser (no Regex).
 *
 * Splits `git diff` output into structured per-file hunks with exact old/new
 * 1-based line numbers and re-exports comment-only patch detection helpers.
 */

import { isAsciiDigit } from "./char-utils.ts";
import { isPatchMetadataLine } from "./comment-patch-detector.ts";

export {
  type CommentSyntax,
  commentSyntaxOf,
  isCommentOnlyPatch,
} from "./comment-patch-detector.ts";

/** One added or removed source line paired with its 1-based line number. */
export interface IndexedLine {
  lineNumber: number;
  text: string;
}

/** Parsed diff summary for a single changed file. */
export interface FileDiffHunk {
  path: string;
  isNewFile: boolean;
  addedLines: IndexedLine[];
  removedLines: IndexedLine[];
  rawPatch: string;
}

interface HunkCursor {
  oldLineNum: number;
  newLineNum: number;
}

/** Splits unified `git diff` lines into a map of repo-relative path to parsed `FileDiffHunk`. */
export function parseUnifiedDiff(diffLines: readonly string[]): Map<string, FileDiffHunk> {
  const result = new Map<string, FileDiffHunk>();
  let current: FileDiffHunk | null = null;
  let cursor: HunkCursor = { oldLineNum: 0, newLineNum: 0 };
  for (const line of diffLines) {
    if (line.startsWith("diff --git ")) {
      current = startFileHunk(line, result);
      cursor = { oldLineNum: 0, newLineNum: 0 };
      continue;
    }
    if (current !== null) {
      cursor = appendDiffLine(current, line, cursor);
    }
  }
  return result;
}

/** Creates and registers a new `FileDiffHunk` from a `diff --git a/... b/...` header line. */
function startFileHunk(header: string, out: Map<string, FileDiffHunk>): FileDiffHunk | null {
  const marker = " b/";
  const idx = header.lastIndexOf(marker);
  if (idx < 0) {
    return null;
  }
  const path = header.slice(idx + marker.length).trim();
  if (path.length === 0) {
    return null;
  }
  const hunk: FileDiffHunk = { path, isNewFile: false, addedLines: [], removedLines: [], rawPatch: "" };
  out.set(path, hunk);
  return hunk;
}

/** Appends one diff body line to `hunk` and advances old/new line counters. */
function appendDiffLine(hunk: FileDiffHunk, line: string, cursor: HunkCursor): HunkCursor {
  hunk.rawPatch += `${line}\n`;
  if (line.startsWith("new file mode")) {
    hunk.isNewFile = true;
    return cursor;
  }
  if (line.startsWith("@@")) {
    return parseHunkHeaderLineNumbers(line);
  }
  return recordHunkContentLine(hunk, line, cursor);
}

/** Records `+`, `-`, or context lines while ignoring file header metadata lines. */
function recordHunkContentLine(hunk: FileDiffHunk, line: string, cursor: HunkCursor): HunkCursor {
  if (isPatchMetadataLine(line)) {
    return cursor;
  }
  if (line.startsWith("+")) {
    hunk.addedLines.push({ lineNumber: cursor.newLineNum, text: line.slice(1) });
    return { oldLineNum: cursor.oldLineNum, newLineNum: cursor.newLineNum + 1 };
  }
  return recordRemovedOrContextLine(hunk, line, cursor);
}

/** Records `-` removed lines and advances cursors for unchanged context lines. */
function recordRemovedOrContextLine(hunk: FileDiffHunk, line: string, cursor: HunkCursor): HunkCursor {
  if (line.startsWith("-")) {
    hunk.removedLines.push({ lineNumber: cursor.oldLineNum, text: line.slice(1) });
    return { oldLineNum: cursor.oldLineNum + 1, newLineNum: cursor.newLineNum };
  }
  if (line.startsWith(" ")) {
    return { oldLineNum: cursor.oldLineNum + 1, newLineNum: cursor.newLineNum + 1 };
  }
  return cursor;
}

/** Parses starting old/new line numbers from `@@ -oldStart,count +newStart,count @@`. */
function parseHunkHeaderLineNumbers(header: string): HunkCursor {
  return {
    oldLineNum: readIntAfterMarker(header, "-"),
    newLineNum: readIntAfterMarker(header, "+"),
  };
}

/** Reads the first unsigned integer immediately following `marker` in `text`, defaulting to 1. */
function readIntAfterMarker(text: string, marker: string): number {
  const idx = text.indexOf(marker);
  if (idx < 0) {
    return 1;
  }
  let end = idx + marker.length;
  while (end < text.length && isAsciiDigit(text.charAt(end))) {
    end++;
  }
  const value = Number.parseInt(text.slice(idx + marker.length, end), 10);
  return Number.isNaN(value) ? 1 : value;
}
