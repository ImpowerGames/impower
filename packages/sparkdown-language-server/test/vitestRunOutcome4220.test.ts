import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VITEST = join(dirname(createRequire(import.meta.url).resolve("vitest/package.json")), "vitest.mjs");
const SET_BY_VITEST = /^(VITEST|TEST$|NODE_ENV$|MODE$|DEV$|PROD$|SSR$|BASE_URL$)/;

function runFixture(name: string) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !SET_BY_VITEST.test(key)));
  const run = spawnSync(
    process.execPath,
    [VITEST, "run", "--config", "test/fixtures/runner4220/vitest.config.ts", name],
    { cwd: PACKAGE, encoding: "utf8", env: { ...env, NO_COLOR: "1" }, windowsHide: true },
  );
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe("how a run of this package ends (I-4220)", { timeout: 300_000 }, () => {
  test("passes when every test passes and nothing else fails", () => {
    const { status, output } = runFixture("passes");
    expect(output).toMatch(/Tests\s+1 passed \(1\)/);
    expect(status).toBe(0);
  });

  test("fails when a test leaves a rejection behind, although every test passes", () => {
    const { status, output } = runFixture("leavesRejection");
    expect(output).toMatch(/Tests\s+1 passed \(1\)/);
    expect(output).toMatch(/Errors\s+1 error/);
    expect(output).toContain("left behind on purpose");
    expect(status).toBe(1);
  });
});
