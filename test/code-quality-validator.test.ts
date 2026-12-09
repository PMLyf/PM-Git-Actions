import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { validateAddedDiffAscii } from "../src/core/ascii-validator.ts";
import {
  DEFAULT_CODE_QUALITY_CONFIG,
  validateCodeQuality,
} from "../src/core/code-quality-validator.ts";
import { type FileDiffHunk, parseUnifiedDiff } from "../src/core/diff-parser.ts";

describe("code-quality-validator", () => {
  it("flags high complexity, deep nesting, branch sprawl, untyped any, and missing docs", () => {
    const complexSample = [
      "export function computeRisk(a: any, b: boolean, c: boolean): number {",
      "  if (a && b || c) {",
      "    if (b) {",
      "      if (c) {",
      "        const x = 1; const y = 2;",
      "        return x + y;",
      "      }",
      "    }",
      "  }",
      "  return 0;",
      "}",
    ];
    const diff = parseUnifiedDiff([
      "diff --git a/src/risk.ts b/src/risk.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/risk.ts",
      `@@ -0,0 +1,${complexSample.length} @@`,
      ...complexSample.map((line) => `+${line}`),
    ]);

    const failures = validateCodeQuality(diff, () => complexSample, {
      ...DEFAULT_CODE_QUALITY_CONFIG,
      requireCompanionTests: false,
    });
    assert.ok(failures.some((msg) => msg.includes("Nesting depth")));
    assert.ok(failures.some((msg) => msg.includes("Branch sprawl")));
    assert.ok(failures.some((msg) => msg.includes("Complex boolean")));
    assert.ok(failures.some((msg) => msg.includes("multiple statements")));
    assert.ok(failures.some((msg) => msg.includes("untyped 'any'")));
    assert.ok(failures.some((msg) => msg.includes("missing a leading doc")));
  });

  it("flags planning-ID comments, optional regex ban, and missing companion tests", () => {
    const fileLines = [
      "/** Helper A. */",
      "export function parseA(input: string): boolean {",
      "  // per HD-7 temporary parser",
      "  return new RegExp('abc').test(input);",
      "}",
      "/** Helper B. */",
      "export function parseB(input: string): boolean {",
      "  return input.length > 0;",
      "}",
    ];
    const diff = parseUnifiedDiff([
      "diff --git a/src/parser.ts b/src/parser.ts",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/parser.ts",
      `@@ -0,0 +1,${fileLines.length} @@`,
      ...fileLines.map((line) => `+${line}`),
    ]);

    const failures = validateCodeQuality(diff, () => fileLines, {
      ...DEFAULT_CODE_QUALITY_CONFIG,
      forbidRegex: true,
    });
    assert.ok(failures.some((msg) => msg.includes("Code wording")));
    assert.ok(failures.some((msg) => msg.includes("avoid Regex/RegExp")));
    assert.ok(failures.some((msg) => msg.includes("no companion test file")));
  });

  it("enforces PR product line budget", () => {
    const hunk = new Map<string, FileDiffHunk>();
    const addedLines = Array.from({ length: 505 }, (_, i) => ({
      lineNumber: i + 1,
      text: `const v${i} = ${i};`,
    }));
    hunk.set("src/huge.ts", {
      path: "src/huge.ts",
      isNewFile: true,
      addedLines,
      removedLines: [],
      rawPatch: "",
    });
    const failures = validateCodeQuality(hunk, () => null, {
      ...DEFAULT_CODE_QUALITY_CONFIG,
      requireCompanionTests: false,
    });
    assert.ok(failures.some((msg) => msg.includes("PR size budget exceeded")));
  });

  it("self-dogfood: every production file in this repository passes strict code quality and ASCII checks", () => {
    const root = process.cwd();
    const dirs = ["src/core", "src/cli"];
    const files: string[] = [];
    for (const dir of dirs) {
      for (const entry of readdirSync(join(root, dir))) {
        if (entry.endsWith(".ts")) {
          files.push(`${dir}/${entry}`);
        }
      }
    }

    const hunks = new Map<string, FileDiffHunk>();
    const fileMap = new Map<string, string[]>();
    const asciiFailures: string[] = [];
    for (const relPath of files) {
      const content = readFileSync(join(root, relPath), "utf8");
      const lines = content.split("\n");
      const patch = `@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}`).join("\n")}`;
      asciiFailures.push(...validateAddedDiffAscii(patch, relPath));
      fileMap.set(relPath, lines);
      hunks.set(relPath, {
        path: relPath,
        isNewFile: true,
        addedLines: lines.map((text, idx) => ({ lineNumber: idx + 1, text })),
        removedLines: [],
        rawPatch: patch,
      });
    }

    assert.deepEqual(asciiFailures, [], `ASCII issues in own sources:\n${asciiFailures.join("\n")}`);
    const qualityFailures = validateCodeQuality(
      hunks,
      (relPath) => fileMap.get(relPath) ?? null,
      {
        ...DEFAULT_CODE_QUALITY_CONFIG,
        maxProductLines: 5000,
        forbidRegex: true,
        forbidUntypedAny: true,
        requireDocComments: true,
        requireCompanionTests: false,
      },
    );
    assert.deepEqual(
      qualityFailures,
      [],
      `Self-dogfood code quality violations:\n${qualityFailures.join("\n")}`,
    );
  });
});
