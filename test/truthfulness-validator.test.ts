import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseUnifiedDiff } from "../src/core/diff-parser.ts";
import {
  extractClaimedRemovedTokens,
  hasSubstantiveUiChange,
  validatePrTruthfulness,
} from "../src/core/truthfulness-validator.ts";

describe("truthfulness-validator", () => {
  it("passes when PR body matches commits, diff files, and claimed removals", () => {
    const diff = parseUnifiedDiff([
      "diff --git a/src/auth/token-service.ts b/src/auth/token-service.ts",
      "--- a/src/auth/token-service.ts",
      "+++ b/src/auth/token-service.ts",
      "@@ -1,3 +1,3 @@",
      "-const legacyToken = readOld();",
      "+const signedToken = readSigned();",
    ]);
    const body = [
      "## Summary",
      "Replaces `legacyToken` with signed verification in auth token service.",
      "## Changes",
      "- `src/auth/token-service.ts`: removed `legacyToken` and switched to signed verification.",
      "## Validation Plan",
      "- `npm test` -> passed.",
    ].join("\n");

    const failures = validatePrTruthfulness({
      body,
      commitSubjects: ["[fix][auth] replace legacy token verification"],
      hunks: diff,
    });
    assert.deepEqual(failures, []);
  });

  it("catches ghost-fix claims when a claimed removed token is absent from '-' diff lines", () => {
    const diff = parseUnifiedDiff([
      "diff --git a/src/auth/token-service.ts b/src/auth/token-service.ts",
      "--- a/src/auth/token-service.ts",
      "+++ b/src/auth/token-service.ts",
      "@@ -1,2 +1,3 @@",
      " const legacyToken = readOld();",
      "+const extra = 1;",
    ]);
    const body = [
      "## Summary",
      "Removed `legacyToken` from token service.",
      "## Changes",
      "- `src/auth/token-service.ts`: cleanup.",
      "## Validation Plan",
      "- `npm test`",
    ].join("\n");

    assert.deepEqual(extractClaimedRemovedTokens(body), ["legacyToken"]);
    const failures = validatePrTruthfulness({
      body,
      commitSubjects: ["[fix][auth] clean token service"],
      hunks: diff,
    });
    assert.ok(failures.some((msg) => msg.includes("legacyToken") && msg.includes("removed ('-') line")));
  });

  it("catches undocumented changed source files and missing contract sections", () => {
    const diff = parseUnifiedDiff([
      "diff --git a/src/secret-side-edit.ts b/src/secret-side-edit.ts",
      "--- a/src/secret-side-edit.ts",
      "+++ b/src/secret-side-edit.ts",
      "@@ -1,1 +1,2 @@",
      "+export const sneaky = true;",
    ]);
    const failures = validatePrTruthfulness({
      body: "## Summary\nMinor tweak.",
      commitSubjects: ["[fix][core] adjust billing retries"],
      hunks: diff,
    });
    assert.ok(failures.some((msg) => msg.includes("## changes")));
    assert.ok(failures.some((msg) => msg.includes("## validation plan")));
    assert.ok(failures.some((msg) => msg.includes("src/secret-side-edit.ts")));
    assert.ok(failures.some((msg) => msg.includes("billing")));
  });

  it("ignores comment-only UI patches when detecting substantive UI changes", () => {
    const commentOnlyUi = parseUnifiedDiff([
      "diff --git a/core/ui/Button.kt b/core/ui/Button.kt",
      "--- a/core/ui/Button.kt",
      "+++ b/core/ui/Button.kt",
      "@@ -1,2 +1,3 @@",
      " fun PrimaryButton() {",
      "+  // Explains accessibility contrast requirement.",
      " }",
    ]);
    assert.equal(hasSubstantiveUiChange(commentOnlyUi, ["core/ui/"]), false);
  });
});
