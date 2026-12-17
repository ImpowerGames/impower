import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";
import { tokenChange } from "./tokenChanges";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

const gitFiles = (pattern: string): string[] =>
  execFileSync("git", ["ls-files", "-z", "--", pattern], {
    cwd: REPO,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\0")
    .filter(Boolean);

const scripts = new Map<string, () => string>(
  gitFiles("*.sd").map((path) => [path, () => readFileSync(join(REPO, path), "utf8")]),
);

for (const area of gitFiles("corpus/cases/*.jsonl")) {
  let name = "";
  for (const line of readFileSync(join(REPO, area), "utf8").split("\n")) {
    if (line === "") {
      continue;
    }
    const entry = JSON.parse(line) as { case?: string; edit?: string; file?: string; text?: string };
    if (entry.case !== undefined) {
      name = entry.case;
    } else if (entry.file?.endsWith(".sd") && entry.text !== undefined) {
      const text = entry.text;
      const where = entry.edit === undefined ? entry.file : `edits/${entry.edit}/${entry.file}`;
      scripts.set(`${area} ${name}/${where}`, () => text);
    }
  }
}

const tracked = [...scripts.keys()];

const TOKEN_CHANGES_UNDER_TICKET: Readonly<Record<string, string>> = {
  "corpus/cases/luau-upstream.jsonl closure/main.sd": "I-3270",
};

const UNSTABLE_FORMATS_UNDER_TICKET: Readonly<Record<string, string>> = {
  "corpus/cases/decide-after-value-parse-2501.jsonl a-concatenation-mood-day-is-diagnosed-bare-asking-for-brackets-d4b52ced/main.sd":
    "I-3329",
  "corpus/cases/decide-after-value-parse-2501.jsonl a-concatenation-mood-day-is-diagnosed-bare-asking-for-brackets-d4b52ced-2/main.sd":
    "I-3329",
  "corpus/cases/leading-dot-continuation.jsonl a-minus-negative-first-condition-line-runs/main.sd":
    "I-3376",
  "corpus/cases/luau-unread-token.jsonl 1318-another-language-s-operators/main.sd":
    "I-3330",
  "corpus/cases/luau-unread-token.jsonl 1318-reports-the-export-and-the-other-language-s-operators-2/main.sd":
    "I-3330",
  "corpus/cases/luau-unread-token.jsonl takes-every-token-it-cannot-read-in-every-pure-luau-body-and-bracket/main.sd":
    "I-3330",
};

const SLOW_FORMATS_UNDER_TICKET: Readonly<Record<string, string>> = {
  "corpus/cases/program-choices.jsonl compiles-and-runs-a-choose-of-5-000-choices/main.sd":
    "I-3331",
};

test("the corpus holds the tracked scripts", () => {
  expect(tracked.length).toBeGreaterThan(0);
  expect(
    [
      ...Object.keys(TOKEN_CHANGES_UNDER_TICKET),
      ...Object.keys(UNSTABLE_FORMATS_UNDER_TICKET),
      ...Object.keys(SLOW_FORMATS_UNDER_TICKET),
    ].filter((path) => !tracked.includes(path)),
  ).toEqual([]);
});

const TIMEOUT_MS = 60_000;

describe("tracked scripts format stably", () => {
  for (const path of tracked) {
    test.skipIf(SLOW_FORMATS_UNDER_TICKET[path] !== undefined)(
      path,
      async () => {
        await new Promise((resolve) => setImmediate(resolve));
        const source = scripts.get(path)!().replace(/\r\n|\r/g, "\n");
        const once = formatSource(source);
        const ticket = TOKEN_CHANGES_UNDER_TICKET[path];
        if (ticket !== undefined) {
          expect(
            tokenChange(source, once),
            `${path} formats without changing its tokens; ${ticket} is fixed, so take it off TOKEN_CHANGES_UNDER_TICKET`,
          ).toBeDefined();
          return;
        }
        expect(tokenChange(source, once)).toBeUndefined();
        const unstable = UNSTABLE_FORMATS_UNDER_TICKET[path];
        if (unstable !== undefined) {
          expect(
            formatSource(once),
            `${path} formats stably; ${unstable} is fixed, so take it off UNSTABLE_FORMATS_UNDER_TICKET`,
          ).not.toBe(once);
          return;
        }
        expect(formatSource(once)).toBe(once);
      },
      TIMEOUT_MS,
    );
  }
});
