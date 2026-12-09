/**
 * Shared I/O helpers for GitHub Actions CLI entrypoints.
 *
 * Reads the pull_request event JSON, runs safe argument-array `git` queries
 * (never shell-interpolated strings), parses boolean/integer env inputs, and
 * emits GitHub Actions `::error::` annotations and step summary tables.
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { resolve, sep } from "node:path";

/** Subset of the GitHub `pull_request` event payload used by all guards. */
export interface PullRequestContext {
  number: number;
  title: string;
  body: string;
  isDraft: boolean;
  headRef: string;
  headSha: string;
  baseRef: string;
  baseSha: string;
  authorLogin: string;
}

/** Reads and parses `GITHUB_EVENT_PATH` into a typed `PullRequestContext`, or `null` if absent. */
export function readPullRequestContext(): PullRequestContext | null {
  const eventPath = process.env["GITHUB_EVENT_PATH"] ?? "";
  if (eventPath.length === 0 || !existsSync(eventPath)) {
    return null;
  }
  const parsed: unknown = JSON.parse(readFileSync(eventPath, "utf8"));
  return extractPrContext(parsed);
}

/** Reads commit subjects between `baseSha` and `headSha` using `git log` without a shell. */
export function readCommitSubjects(baseSha: string, headSha: string, cwd = process.cwd()): string[] {
  if (baseSha.length === 0 || headSha.length === 0) {
    return [];
  }
  const output = execFileSync("git", ["log", `${baseSha}..${headSha}`, "--format=%s"], {
    cwd,
    encoding: "utf8",
  });
  return output.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
}

/** Reads the net PR unified diff from merge-base(`baseSha`, `headSha`) to `headSha` without a shell. */
export function readUnifiedDiffLines(baseSha: string, headSha: string, cwd = process.cwd()): string[] {
  if (baseSha.length === 0 || headSha.length === 0) {
    return [];
  }
  const output = execFileSync("git", ["diff", "--unified=3", `${baseSha}...${headSha}`], {
    cwd,
    encoding: "utf8",
    maxBuffer: 25 * 1024 * 1024,
  });
  return splitCleanLines(output);
}

/** Reads a repository-relative text file into lines, returning `null` when missing or outside `cwd`. */
export function readRepoFileLines(repoRelativePath: string, cwd = process.cwd()): string[] | null {
  const root = resolve(cwd);
  const fullPath = resolve(root, repoRelativePath);
  const rootPrefix = root.endsWith(sep) ? root : `${root}${sep}`;
  if (!fullPath.startsWith(rootPrefix) || !existsSync(fullPath)) {
    return null;
  }
  return splitCleanLines(readFileSync(fullPath, "utf8"));
}

/** Splits text on LF while stripping any trailing CR so Windows CRLF files never corrupt metrics. */
function splitCleanLines(text: string): string[] {
  return text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

/** Parses a boolean environment variable (`"true"` / `"false"`), falling back to `fallback`. */
export function readBoolEnv(name: string, fallback: boolean): boolean {
  const raw = (process.env[name] ?? "").trim().toLowerCase();
  if (raw === "true") {
    return true;
  }
  if (raw === "false") {
    return false;
  }
  return fallback;
}

/** Parses a positive integer environment variable, falling back to `fallback`. */
export function readIntEnv(name: string, fallback: number): number {
  const raw = (process.env[name] ?? "").trim();
  if (raw.length === 0) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Parses a comma-separated list environment variable, falling back to `fallback` when empty. */
export function readCsvEnv(name: string, fallback: readonly string[]): string[] {
  const raw = (process.env[name] ?? "").trim();
  if (raw.length === 0) {
    return [...fallback];
  }
  return raw.split(",").map((item) => item.trim()).filter((item) => item.length > 0);
}

/** Reports pass or failure annotations, writes a Markdown step summary, and sets exit code. */
export function reportGuardResult(guardName: string, failures: readonly string[]): void {
  if (failures.length === 0) {
    console.log(`[PASS] ${guardName}`);
    writeSummary(`### ${guardName}: PASS\n\nAll checks passed.\n`);
    return;
  }
  for (const failure of failures) {
    console.error(`::error title=${guardName}::${failure}`);
  }
  const bulletLines = failures.map((item) => `- ${item}`).join("\n");
  writeSummary(`### ${guardName}: FAIL (${failures.length} issue(s))\n\n${bulletLines}\n`);
  process.exitCode = 1;
}

/** Appends Markdown content to `GITHUB_STEP_SUMMARY` when running inside GitHub Actions. */
function writeSummary(markdown: string): void {
  const summaryPath = process.env["GITHUB_STEP_SUMMARY"] ?? "";
  if (summaryPath.length > 0) {
    appendFileSync(summaryPath, `${markdown}\n`, "utf8");
  }
}

/** Narrowly validates and extracts PR fields from untyped JSON without using `any`. */
function extractPrContext(parsed: unknown): PullRequestContext | null {
  const root = asRecord(parsed);
  const pr = asRecord(root?.["pull_request"]);
  if (pr === null) {
    return null;
  }
  const head = asRecord(pr["head"]);
  const base = asRecord(pr["base"]);
  const user = asRecord(pr["user"]);
  return {
    number: asNumber(pr["number"]),
    title: asString(pr["title"]),
    body: asString(pr["body"]),
    isDraft: pr["draft"] === true,
    headRef: asString(head?.["ref"]),
    headSha: asString(head?.["sha"]),
    baseRef: asString(base?.["ref"]),
    baseSha: asString(base?.["sha"]),
    authorLogin: asString(user?.["login"]).toLowerCase(),
  };
}

/** Safely narrows an unknown JSON value to a plain object record. */
function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  if (Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

/** Safely extracts a string field from an unknown JSON property. */
function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Safely extracts a finite number field from an unknown JSON property. */
function asNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
