import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isBinaryPath,
  validateAddedDiffAscii,
  validateProseAscii,
} from "../src/core/ascii-validator.ts";

describe("ascii-validator", () => {
  it("accepts clean printable US-English ASCII prose", () => {
    const violations = validateProseAscii("## Summary\n\nAdds clean validation.\n", "PR body");
    assert.deepEqual(violations, []);
  });

  it("rejects non-ASCII smart quotes and emojis in prose", () => {
    const violations = validateProseAscii("Fixes \u201csmart quotes\u201d in PR", "PR title");
    assert.equal(violations.length, 1);
    assert.match(violations[0] ?? "", /U\+201C/);
  });

  it("rejects mangled double-backslash before word outside code spans", () => {
    const violations = validateProseAscii("Updated \\\\validation logic", "PR body");
    assert.equal(violations.length, 1);
    assert.match(violations[0] ?? "", /mangled double-backslash/);
  });

  it("ignores backslashes inside fenced code blocks and inline backticks", () => {
    const text = "Run `\\\\path` safely.\n```\nconst x = '\\\\word';\n```\n";
    assert.deepEqual(validateProseAscii(text, "PR body"), []);
  });

  it("scans only added diff lines and skips binary files", () => {
    const patch = [
      "@@ -1,2 +1,2 @@",
      "-const oldEmoji = '\u2713';",
      "+const clean = 'ok';",
    ].join("\n");
    assert.deepEqual(validateAddedDiffAscii(patch, "src/app.ts"), []);
    assert.equal(isBinaryPath("assets/icon.png"), true);
    assert.deepEqual(validateAddedDiffAscii("+\u00ff", "assets/icon.png"), []);
  });

  it("reports exact new line number on added non-ASCII diff lines", () => {
    const patch = [
      "@@ -10,1 +10,2 @@",
      " const a = 1;",
      "+const arrow = 'a \u2192 b';",
    ].join("\n");
    const violations = validateAddedDiffAscii(patch, "src/example.ts");
    assert.equal(violations.length, 1);
    assert.match(violations[0] ?? "", /src\/example\.ts:11/);
  });
});
