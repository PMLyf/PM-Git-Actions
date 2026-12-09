/**
 * Validates commit subjects and PR titles against bracketed formatting and anti-planning-ID rules.
 *
 * Enforces `[category][scope] short description` so commit history and PR queues stay scannable
 * while keeping transient planning tags (`[task:#N]`, `[no-task]`, `HD-1`, `SF5`) out of permanent
 * Git history. Uses pure string scanning (no Regex).
 */

import {
  allCharsMatch,
  isAsciiDigit,
  isLowerAsciiLetter,
  splitLowerWords,
} from "./char-utils.ts";

/** Default allowed categories aligned with Trunk-Based Development repositories. */
export const DEFAULT_CATEGORIES = [
  "feat", "fix", "build", "test", "docs", "ci", "refactor", "perf", "revert", "release",
] as const;

const PLANNING_CODE_PREFIXES = new Set(["hd", "sf", "hdc"]);
const SCOPE_PUNCTUATION = new Set([":", "_", "-"]);

/** Parsed bracket token and the index immediately after its closing `]`. */
interface BracketSpan {
  token: string;
  nextIndex: number;
}

/** Configurable policy options for PR title and commit subject validation. */
export interface SubjectValidationOptions {
  /** Allowed bracketed categories. */
  categories: readonly string[];
  /** Rejects `[task:#N]`, `[no-task]`, and `HD-N`/`SF-N` planning IDs in subjects when true. */
  forbidPlanningIds: boolean;
}

/** Default strict subject policy. */
export const DEFAULT_SUBJECT_OPTIONS: SubjectValidationOptions = {
  categories: DEFAULT_CATEGORIES,
  forbidPlanningIds: true,
};

/** Returns true for auto-generated Git merge and revert subjects exempt from format checks. */
export function isExemptSubject(subject: string): boolean {
  return subject.startsWith("Merge ") || subject.startsWith("Revert ");
}

/** Validates one PR title or commit subject and returns actionable failure messages. */
export function validateSubject(
  subject: string,
  label: string,
  options: SubjectValidationOptions = DEFAULT_SUBJECT_OPTIONS,
): string[] {
  const trimmed = subject.trim();
  if (trimmed.length === 0) {
    return [`${label} is empty. Expected format: [category][scope] short description.`];
  }
  if (isExemptSubject(trimmed)) {
    return [];
  }
  return collectSubjectFailures(trimmed, label, options);
}

/** Validates all commit subjects in a PR, skipping exempt merge/revert subjects. */
export function validateCommitSubjects(
  subjects: readonly string[],
  options: SubjectValidationOptions = DEFAULT_SUBJECT_OPTIONS,
): string[] {
  const failures: string[] = [];
  for (const subject of subjects) {
    failures.push(...validateSubject(subject, "commit subject", options));
  }
  return failures;
}

/** Returns true when `subject` matches `[category][scope] <non-empty description>`. */
export function matchesBracketedSubject(
  subject: string,
  categories: readonly string[],
): boolean {
  const categorySpan = readValidCategorySpan(subject, categories);
  if (categorySpan === null) {
    return false;
  }
  const scopeSpan = readValidScopeSpan(subject, categorySpan.nextIndex);
  if (scopeSpan === null) {
    return false;
  }
  return hasDescriptionAfterScope(subject, scopeSpan.nextIndex);
}

/** Returns true when `text` contains legacy `[task:#N]`, `[no-task]`, or `HD-N`/`SFN` planning tags. */
export function containsPlanningId(text: string): boolean {
  const lower = text.toLowerCase();
  if (lower.includes("[no-task]") || containsTaskBracketTag(lower)) {
    return true;
  }
  return hasPlanningCodeWords(splitLowerWords(lower));
}

/** Collects bracket-format and planning-ID failures for a non-exempt subject. */
function collectSubjectFailures(
  trimmed: string,
  label: string,
  options: SubjectValidationOptions,
): string[] {
  const failures: string[] = [];
  if (!matchesBracketedSubject(trimmed, options.categories)) {
    failures.push(
      `Invalid ${label}: '${trimmed}'. Expected '[category][scope] short description' ` +
      `(categories: ${options.categories.join(", ")}).`,
    );
  }
  if (options.forbidPlanningIds && containsPlanningId(trimmed)) {
    failures.push(
      `Planning ID violation in ${label}: '${trimmed}'. Keep task/roadmap/finding IDs in the PR body, not titles or commits.`,
    );
  }
  return failures;
}

/** Reads the leading `[category]` span and confirms the token is in `categories`. */
function readValidCategorySpan(subject: string, categories: readonly string[]): BracketSpan | null {
  const span = readBracketToken(subject, 0);
  if (span === null || !categories.includes(span.token)) {
    return null;
  }
  return span;
}

/** Reads the `[scope]` span starting at `startIndex` and validates its characters. */
function readValidScopeSpan(subject: string, startIndex: number): BracketSpan | null {
  const span = readBracketToken(subject, startIndex);
  if (span === null || !isValidScopeToken(span.token)) {
    return null;
  }
  return span;
}

/** Reads `[token]` starting at `startIndex`, returning the inner token and index after `]`. */
function readBracketToken(text: string, startIndex: number): BracketSpan | null {
  if (startIndex >= text.length || text.charAt(startIndex) !== "[") {
    return null;
  }
  const closeIdx = text.indexOf("]", startIndex + 1);
  if (closeIdx <= startIndex + 1) {
    return null;
  }
  return { token: text.slice(startIndex + 1, closeIdx), nextIndex: closeIdx + 1 };
}

/** Returns true when `scope` starts with a lowercase letter and uses valid scope chars. */
function isValidScopeToken(scope: string): boolean {
  if (scope.length === 0 || !isLowerAsciiLetter(scope.charAt(0))) {
    return false;
  }
  return allCharsMatch(scope, isAllowedScopeChar);
}

/** Returns true for lowercase letters, digits, colons, underscores, and hyphens. */
function isAllowedScopeChar(ch: string): boolean {
  if (SCOPE_PUNCTUATION.has(ch)) {
    return true;
  }
  return isLowerAsciiLetter(ch) || isAsciiDigit(ch);
}

/** Returns true when `subject` has a single space and non-blank text right after `[scope]`. */
function hasDescriptionAfterScope(subject: string, afterScopeIndex: number): boolean {
  if (afterScopeIndex + 1 >= subject.length) {
    return false;
  }
  return subject.charAt(afterScopeIndex) === " " && subject.slice(afterScopeIndex + 1).trim().length > 0;
}

/** Detects `[task:#123]` legacy tags in lowercased `text`. */
function containsTaskBracketTag(lower: string): boolean {
  let cursor = 0;
  while (cursor < lower.length) {
    const idx = lower.indexOf("[task:#", cursor);
    if (idx < 0) {
      return false;
    }
    if (hasDigitsBeforeBracketClose(lower, idx + "[task:#".length)) {
      return true;
    }
    cursor = idx + "[task:#".length;
  }
  return false;
}

/** Returns true when digits immediately follow `[task:#` up to a closing `]`. */
function hasDigitsBeforeBracketClose(lower: string, digitsStart: number): boolean {
  const closeIdx = lower.indexOf("]", digitsStart);
  if (closeIdx <= digitsStart) {
    return false;
  }
  return allCharsMatch(lower.slice(digitsStart, closeIdx), isAsciiDigit);
}

/** Checks word list for glued (`sf5`, `hd7`) or separated (`hd 7`, `hd-7`) planning codes. */
function hasPlanningCodeWords(words: readonly string[]): boolean {
  for (let i = 0; i < words.length; i++) {
    const word = words[i] ?? "";
    if (isPlanningCodeWord(word)) {
      return true;
    }
    const next = words[i + 1] ?? "";
    if (PLANNING_CODE_PREFIXES.has(word) && allCharsMatch(next, isAsciiDigit)) {
      return true;
    }
  }
  return false;
}

/** Detects planning tokens like `sf5`, `hd7`, or `hdc1` inside word tokens. */
function isPlanningCodeWord(word: string): boolean {
  for (const prefix of PLANNING_CODE_PREFIXES) {
    if (word.startsWith(prefix) && allCharsMatch(word.slice(prefix.length), isAsciiDigit)) {
      return true;
    }
  }
  return false;
}
