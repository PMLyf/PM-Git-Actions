/**
 * Pure character and token scanning helpers used across all quality validators.
 *
 * Uses deterministic ASCII code-point checks instead of regular expressions so
 * every validator stays linear-time, easy to audit, and immune to backtracking.
 */

const WHITESPACE_CODES = new Set([32, 9, 10, 13]);

/** Returns true when `ch` is an ASCII lowercase letter (`a`-`z`). */
export function isLowerAsciiLetter(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 97 && code <= 122;
}

/** Returns true when `ch` is an ASCII uppercase letter (`A`-`Z`). */
export function isUpperAsciiLetter(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 65 && code <= 90;
}

/** Returns true when `ch` is an ASCII letter (`a`-`z` or `A`-`Z`). */
export function isAsciiLetter(ch: string): boolean {
  return isLowerAsciiLetter(ch) || isUpperAsciiLetter(ch);
}

/** Returns true when `ch` is an ASCII decimal digit (`0`-`9`). */
export function isAsciiDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

/** Returns true when `ch` is an ASCII letter or digit. */
export function isAsciiAlnum(ch: string): boolean {
  return isAsciiLetter(ch) || isAsciiDigit(ch);
}

/** Returns true when `ch` is valid inside a code identifier (`a`-`z`, `A`-`Z`, `0`-`9`, `_`). */
export function isIdentifierChar(ch: string): boolean {
  return isAsciiAlnum(ch) || ch === "_";
}

/** Returns true when `ch` is ASCII whitespace (space, tab, carriage return, or newline). */
export function isAsciiWhitespace(ch: string): boolean {
  return WHITESPACE_CODES.has(ch.charCodeAt(0));
}

/** Returns true when every character in non-empty `value` satisfies `predicate`. */
export function allCharsMatch(value: string, predicate: (ch: string) => boolean): boolean {
  if (value.length === 0) {
    return false;
  }
  for (let i = 0; i < value.length; i++) {
    if (!predicate(value.charAt(i))) {
      return false;
    }
  }
  return true;
}

/** Returns true when at least one character in `value` satisfies `predicate`. */
export function anyCharMatches(value: string, predicate: (ch: string) => boolean): boolean {
  for (let i = 0; i < value.length; i++) {
    if (predicate(value.charAt(i))) {
      return true;
    }
  }
  return false;
}

/** Splits `text` into lowercase alphanumeric words without regular expressions. */
export function splitLowerWords(text: string): string[] {
  const words: string[] = [];
  let current = "";
  for (let i = 0; i < text.length; i++) {
    current = accumulateWordChar(text.charAt(i), current, words);
  }
  flushWord(current, words);
  return words;
}

/** Returns the lowercase file extension of `filePath`, or empty string when absent. */
export function fileExtensionOf(filePath: string): string {
  const slash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  const dot = filePath.lastIndexOf(".");
  if (dot <= slash || dot === filePath.length - 1) {
    return "";
  }
  return filePath.slice(dot + 1).toLowerCase();
}

/** Formats a Unicode code point as `U+XXXX` for actionable diagnostic messages. */
export function formatCodePoint(code: number): string {
  return `U+${code.toString(16).toUpperCase().padStart(4, "0")}`;
}

/** Appends an alphanumeric character to the active word or flushes on a separator. */
function accumulateWordChar(ch: string, current: string, words: string[]): string {
  if (isAsciiAlnum(ch)) {
    return current + ch.toLowerCase();
  }
  flushWord(current, words);
  return "";
}

/** Pushes `word` onto `words` when non-empty. */
function flushWord(word: string, words: string[]): void {
  if (word.length > 0) {
    words.push(word);
  }
}
