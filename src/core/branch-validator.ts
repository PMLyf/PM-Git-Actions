/**
 * Strict Trunk-Based Development branch name validator (zero `feature/**` branches).
 *
 * Enforces `task/<owner>/<scope>-<short-name>` targeting `develop`, rejects AI role
 * names as owners, blocks legacy `feature/*` branches, and catches planning/version
 * codes leaked into branch slugs. Implemented with pure string scanning (no Regex).
 */

import {
  allCharsMatch,
  anyCharMatches,
  isAsciiAlnum,
  isAsciiDigit,
  isLowerAsciiLetter,
} from "./char-utils.ts";

const EXEMPT_EXACT = new Set(["develop", "main", "HEAD"]);
const EXEMPT_PREFIXES = ["release/", "dependabot/", "backup/"];
const DEFAULT_ROLE_OWNERS = new Set([
  "main", "pm", "architect", "engineer", "qa", "devops", "smith", "link", "agent", "bot",
]);
const FORBIDDEN_CODE_PREFIXES = new Set(["sf", "hd", "hdc", "q", "c", "s", "r", "u", "v"]);

/** Configurable policy options for trunk-based branch name validation. */
export interface BranchValidationOptions {
  /** Rejects all digits in `<owner>` and `<scope>-<short-name>` when true (strict mode). */
  forbidDigits: boolean;
  /** Optional lowercased PR author login used in actionable remediation messages. */
  expectedOwner?: string;
}

/** Default policy matching strict Trunk-Based Development without planning-ID digits. */
export const DEFAULT_BRANCH_OPTIONS: BranchValidationOptions = {
  forbidDigits: true,
};

/** Returns true when `branchName` is a trunk, promotion, backup, or dependency branch. */
export function isExemptBranch(branchName: string): boolean {
  if (EXEMPT_EXACT.has(branchName)) {
    return true;
  }
  return EXEMPT_PREFIXES.some((prefix) => branchName.startsWith(prefix));
}

/** Validates `branchName` against Trunk-Based Development naming rules and returns all failures. */
export function validateBranchName(
  branchName: string,
  options: BranchValidationOptions = DEFAULT_BRANCH_OPTIONS,
): string[] {
  if (branchName.trim().length === 0 || isExemptBranch(branchName)) {
    return [];
  }
  if (branchName.startsWith("feature/")) {
    return [formatFeatureBranchFailure(branchName, options.expectedOwner)];
  }
  return validateNonExemptBranch(branchName, options);
}

/** Splits a non-exempt branch name and verifies `task/<owner>/<slug>` segments. */
function validateNonExemptBranch(branchName: string, options: BranchValidationOptions): string[] {
  const segments = branchName.split("/");
  if (segments.length !== 3 || segments[0] !== "task") {
    return [formatShapeFailure(branchName, options.expectedOwner)];
  }
  return validateTaskSegments(branchName, segments[1] ?? "", segments[2] ?? "", options);
}

/** Validates the `<owner>` and `<scope>-<short-name>` segments of a task branch. */
function validateTaskSegments(
  branchName: string,
  owner: string,
  slug: string,
  options: BranchValidationOptions,
): string[] {
  const failures: string[] = [];
  validateOwnerSegment(branchName, owner, options, failures);
  validateSlugSegment(branchName, slug, options, failures);
  return failures;
}

/** Rejects AI role names and invalid characters in the `<owner>` segment. */
function validateOwnerSegment(
  branchName: string,
  owner: string,
  options: BranchValidationOptions,
  failures: string[],
): void {
  if (DEFAULT_ROLE_OWNERS.has(owner)) {
    const hint = options.expectedOwner ? ` Use '${options.expectedOwner}'.` : "";
    failures.push(
      `Invalid branch owner '${owner}' in '${branchName}': owner must be a human GitHub login, never a role name.${hint}`,
    );
    return;
  }
  if (!isValidOwner(owner, options.forbidDigits)) {
    const allowed = options.forbidDigits ? " only (no digits)" : ", digits, or hyphens";
    failures.push(`Invalid branch owner '${owner}' in '${branchName}': use lowercase ASCII letters${allowed}.`);
  }
}

/** Rejects digits, malformed hyphenation, or forbidden planning codes in `<slug>`. */
function validateSlugSegment(
  branchName: string,
  slug: string,
  options: BranchValidationOptions,
  failures: string[],
): void {
  if (options.forbidDigits && anyCharMatches(slug, isAsciiDigit)) {
    failures.push(`Invalid branch name '${branchName}': task branch names must not contain numbers/digits.`);
    return;
  }
  validateSlugFormatAndVerbiage(branchName, slug, options.forbidDigits, failures);
}

/** Checks `<scope>-<short-name>` character bounds and planning-code verbiage. */
function validateSlugFormatAndVerbiage(
  branchName: string,
  slug: string,
  forbidDigits: boolean,
  failures: string[],
): void {
  if (!isValidSlugShape(slug, forbidDigits)) {
    failures.push(
      `Invalid branch slug '${slug}' in '${branchName}': expected '<scope>-<short-name>' with lowercase ASCII and single hyphens.`,
    );
    return;
  }
  if (containsForbiddenVerbiage(slug)) {
    failures.push(
      `Invalid branch verbiage in '${branchName}': remove planning, version, or split codes from '${slug}'.`,
    );
  }
}

/** Returns true when `owner` uses allowed lowercase characters for the active digit policy. */
function isValidOwner(owner: string, forbidDigits: boolean): boolean {
  if (forbidDigits) {
    return allCharsMatch(owner, isLowerAsciiLetter);
  }
  return isRelaxedOwner(owner);
}

/** Validates an owner login when digits and hyphens are permitted. */
function isRelaxedOwner(owner: string): boolean {
  if (owner.length === 0 || !isLowerOrDigit(owner.charAt(0))) {
    return false;
  }
  return allCharsMatch(owner, isRelaxedOwnerChar);
}

/** Returns true when `ch` is lowercase letter, digit, or hyphen. */
function isRelaxedOwnerChar(ch: string): boolean {
  return isLowerOrDigit(ch) || ch === "-";
}

/** Returns true when `slug` has `<scope>-<short-name>` bounds and valid characters. */
function isValidSlugShape(slug: string, forbidDigits: boolean): boolean {
  if (!hasCleanHyphens(slug)) {
    return false;
  }
  if (!hasValidSlugEnds(slug)) {
    return false;
  }
  return allCharsMatch(slug, (ch) => isAllowedSlugChar(ch, forbidDigits));
}

/** Returns true when `slug` contains at least one hyphen and no doubled `--`. */
function hasCleanHyphens(slug: string): boolean {
  return slug.includes("-") && !slug.includes("--");
}

/** Returns true when `slug` starts with a lowercase letter and ends with a letter or digit. */
function hasValidSlugEnds(slug: string): boolean {
  return isLowerAsciiLetter(slug.charAt(0)) && isLowerOrDigit(slug.charAt(slug.length - 1));
}

/** Returns true when `ch` is permitted inside a task branch slug. */
function isAllowedSlugChar(ch: string, forbidDigits: boolean): boolean {
  if (ch === "-") {
    return true;
  }
  return forbidDigits ? isLowerAsciiLetter(ch) : isLowerOrDigit(ch);
}

/** Returns true when `ch` is a lowercase ASCII letter or decimal digit. */
function isLowerOrDigit(ch: string): boolean {
  return isLowerAsciiLetter(ch) || isAsciiDigit(ch);
}

/** Detects finding/decision codes (`sf5`, `hd1`), version tags (`v19`), or split suffixes (`-1`, `recsplit`). */
function containsForbiddenVerbiage(slug: string): boolean {
  const parts = slug.split("-");
  const lastPart = parts[parts.length - 1] ?? "";
  if (allCharsMatch(lastPart, isAsciiDigit)) {
    return true;
  }
  return parts.some(isForbiddenSlugToken);
}

/** Returns true when one hyphen-separated `token` looks like a planning, version, or split code. */
function isForbiddenSlugToken(token: string): boolean {
  if (token.startsWith("recsplit")) {
    return true;
  }
  const splitIdx = firstDigitIndex(token);
  if (splitIdx <= 0) {
    return false;
  }
  const prefix = token.slice(0, splitIdx);
  const suffix = token.slice(splitIdx);
  return FORBIDDEN_CODE_PREFIXES.has(prefix) && allCharsMatch(suffix, isAsciiAlnum);
}

/** Returns the index of the first ASCII digit in `value`, or `-1` when none exists. */
function firstDigitIndex(value: string): number {
  for (let i = 0; i < value.length; i++) {
    if (isAsciiDigit(value.charAt(i))) {
      return i;
    }
  }
  return -1;
}

/** Formats the policy message rejecting legacy `feature/*` branches under Trunk-Based Development. */
function formatFeatureBranchFailure(branchName: string, expectedOwner?: string): string {
  const owner = expectedOwner ?? "<owner>";
  return (
    `Trunk-Based Development violation: '${branchName}' uses a forbidden 'feature/' branch. ` +
    `Use 'task/${owner}/<scope>-<short-name>' targeting 'develop' directly.`
  );
}

/** Formats the policy message for a branch that does not match `task/<owner>/<scope>-<short-name>`. */
function formatShapeFailure(branchName: string, expectedOwner?: string): string {
  const owner = expectedOwner ?? "<owner>";
  return (
    `Invalid branch name '${branchName}': expected 'task/${owner}/<scope>-<short-name>' ` +
    `(exempt: develop, main, release/*, dependabot/*, backup/*).`
  );
}
