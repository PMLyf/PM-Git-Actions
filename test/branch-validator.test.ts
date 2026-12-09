import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isExemptBranch, validateBranchName } from "../src/core/branch-validator.ts";

describe("branch-validator", () => {
  it("accepts valid Trunk-Based task branches", () => {
    assert.deepEqual(validateBranchName("task/pmlyf/ci-quality-guards"), []);
    assert.deepEqual(validateBranchName("task/alice/auth-oauth-uid-check"), []);
  });

  it("exempts trunk, release, backup, and dependabot branches", () => {
    assert.equal(isExemptBranch("develop"), true);
    assert.equal(isExemptBranch("main"), true);
    assert.equal(isExemptBranch("release/v1.0.0"), true);
    assert.equal(isExemptBranch("dependabot/npm/foo"), true);
    assert.equal(isExemptBranch("backup/task-20261208"), true);
    assert.deepEqual(validateBranchName("release/v1.0.0"), []);
  });

  it("rejects legacy feature/* branches under Trunk-Based Development", () => {
    const failures = validateBranchName("feature/payments-v2", {
      forbidDigits: true,
      expectedOwner: "pmlyf",
    });
    assert.equal(failures.length, 1);
    assert.match(failures[0] ?? "", /forbidden 'feature\/' branch/);
    assert.match(failures[0] ?? "", /task\/pmlyf\//);
  });

  it("rejects AI role names used as branch owners", () => {
    const failures = validateBranchName("task/engineer/ci-quality-guard", {
      forbidDigits: true,
      expectedOwner: "pmlyf",
    });
    assert.equal(failures.length, 1);
    assert.match(failures[0] ?? "", /never a role name/);
  });

  it("rejects digits in strict mode and planning codes even in relaxed digit mode", () => {
    const strictFailures = validateBranchName("task/pmlyf/ci-wave2", { forbidDigits: true });
    assert.equal(strictFailures.length, 1);
    assert.match(strictFailures[0] ?? "", /must not contain numbers\/digits/);

    const codeFailures = validateBranchName("task/pmlyf/sf5-oauth-check", { forbidDigits: false });
    assert.equal(codeFailures.length, 1);
    assert.match(codeFailures[0] ?? "", /verbiage/);

    const trailingFailures = validateBranchName("task/pmlyf/policy-lint-1", { forbidDigits: false });
    assert.equal(trailingFailures.length, 1);
    assert.match(trailingFailures[0] ?? "", /verbiage/);
  });
});
