import { execFileSync } from "child_process";
import { readFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { describe, expect, test } from "vitest";
import { formatSource } from "./formatSource";
import { tokenChange } from "./tokenChanges";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

const tracked = execFileSync("git", ["ls-files", "-z", "--", "*.sd"], {
  cwd: REPO,
  encoding: "utf8",
  maxBuffer: 64 * 1024 * 1024,
})
  .split("\0")
  .filter(Boolean);

const TOKEN_CHANGES_UNDER_TICKET: Readonly<Record<string, string>> = {
  "corpus/cases/luau-upstream/closure/main.sd": "I-3270",
  "corpus/cases/luau-upstream/stringinterp/main.sd": "I-3269",
  "corpus/cases/luau-upstream/tables/main.sd": "I-3269",
};

test("the corpus holds the tracked scripts", () => {
  expect(tracked.length).toBeGreaterThan(0);
  expect(
    Object.keys(TOKEN_CHANGES_UNDER_TICKET).filter(
      (path) => !tracked.includes(path),
    ),
  ).toEqual([]);
});

const TIMEOUT_MS = 60_000;

describe("tracked scripts format stably", () => {
  for (const path of tracked) {
    test(
      path,
      async () => {
        await new Promise((resolve) => setImmediate(resolve));
        const source = readFileSync(join(REPO, path), "utf8").replace(
          /\r\n|\r/g,
          "\n",
        );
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
        expect(formatSource(once)).toBe(once);
      },
      TIMEOUT_MS,
    );
  }
});
