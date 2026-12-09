import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  commentSyntaxOf,
  isCommentOnlyPatch,
  parseUnifiedDiff,
} from "../src/core/diff-parser.ts";

describe("diff-parser", () => {
  it("parses unified diffs into indexed added and removed lines", () => {
    const diff = [
      "diff --git a/src/sample.ts b/src/sample.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/sample.ts",
      "@@ -0,0 +1,2 @@",
      "+export function add(a: number, b: number): number {",
      "+  return a + b;",
      "+}",
    ];
    const hunks = parseUnifiedDiff(diff);
    const sample = hunks.get("src/sample.ts");
    assert.ok(sample);
    assert.equal(sample.isNewFile, true);
    assert.equal(sample.addedLines.length, 3);
    assert.equal(sample.addedLines[0]?.lineNumber, 1);
    assert.equal(sample.addedLines[2]?.lineNumber, 3);
  });

  it("detects comment-only slash and xml patches accurately", () => {
    const slashCommentPatch = [
      "@@ -1,3 +1,4 @@",
      " export function greet(): string {",
      "+  // Explains why the greeting is static.",
      "   return 'hello';",
      " }",
    ].join("\n");
    assert.equal(isCommentOnlyPatch(slashCommentPatch, commentSyntaxOf("src/greet.ts")), true);

    const xmlCommentPatch = [
      "@@ -1,2 +1,3 @@",
      " <resources>",
      "+  <!-- Clarify brand string ownership -->",
      " </resources>",
    ].join("\n");
    assert.equal(isCommentOnlyPatch(xmlCommentPatch, commentSyntaxOf("res/values/strings.xml")), true);
  });

  it("classifies code edits and lone block markers as non-comment changes", () => {
    const codePatch = [
      "@@ -1,2 +1,3 @@",
      " export function greet(): string {",
      "+  // Comment plus code edit",
      "+  return 'updated';",
      " }",
    ].join("\n");
    assert.equal(isCommentOnlyPatch(codePatch, "slash"), false);

    const unclosedBlockPatch = [
      "@@ -1,2 +1,3 @@",
      "+/* unclosed opener",
      " const x = 1;",
    ].join("\n");
    assert.equal(isCommentOnlyPatch(unclosedBlockPatch, "slash"), false);
  });
});
