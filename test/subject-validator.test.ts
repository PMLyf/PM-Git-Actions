import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  containsPlanningId,
  validateCommitSubjects,
  validateSubject,
} from "../src/core/subject-validator.ts";

describe("subject-validator", () => {
  it("accepts valid bracketed PR titles and commit subjects", () => {
    assert.deepEqual(validateSubject("[feat][home] scaffold home screen", "PR title"), []);
    assert.deepEqual(
      validateCommitSubjects([
        "[ci][governance] enforce trunk branch naming",
        "[test][quality] add complexity unit tests",
        "Merge pull request #12 from PMLyf/task",
        "Revert \"[feat][home] scaffold home screen\"",
      ]),
      [],
    );
  });

  it("rejects conventional commits and missing scopes", () => {
    const conventional = validateSubject("feat(home): scaffold home", "PR title");
    assert.equal(conventional.length, 1);
    assert.match(conventional[0] ?? "", /Expected '\[category\]\[scope\]/);

    const missingScope = validateSubject("[feat] missing scope", "commit subject");
    assert.equal(missingScope.length, 1);
  });

  it("rejects planning IDs in titles and commits", () => {
    assert.equal(containsPlanningId("[feat][auth] add check [task:#42]"), true);
    assert.equal(containsPlanningId("[docs][ci] update readme [no-task]"), true);
    assert.equal(containsPlanningId("[fix][auth] resolve SF5 token leak"), true);
    assert.equal(containsPlanningId("[fix][ci] apply HD-7 policy"), true);

    const failures = validateSubject("[fix][auth] resolve SF5 token leak", "PR title");
    assert.equal(failures.length, 1);
    assert.match(failures[0] ?? "", /Planning ID violation/);
  });
});
