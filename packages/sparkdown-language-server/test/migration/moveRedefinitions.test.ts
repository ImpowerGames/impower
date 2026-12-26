import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, test } from "vitest";
import {
  moveMarkdown,
  moveScript,
  moveSparkdown,
  redefinitionsIn,
} from "../../../../scripts/move-redefinitions/moveRedefinitions";

const ROOT = resolve(__dirname, "../../../..");
const SCRIPT = join(ROOT, "scripts/move-redefinitions.mjs");
const FIXTURES = join(ROOT, "scripts/move-redefinitions/fixtures");
const FILES = ["cases.jsonl", "embedded.ts", "interface.sd", "nested/guide.md"];

const TAUGHT = ["docs", "packages/sparkdown/docs", ".agents/skills"];
const SHIPPED = ["impower-dev/src/modules/spark-editor/components/settings/scriptSamples.ts"];

const scratch: string[] = [];

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function copyOf(name: string): string {
  const target = mkdtempSync(join(tmpdir(), "move-redefinitions-test-"));
  scratch.push(target);
  cpSync(join(FIXTURES, name), target, { recursive: true });
  return target;
}

function filesIn(at: string): string[] {
  return readdirSync(at).flatMap((entry) => {
    const path = join(at, entry);
    return statSync(path).isDirectory() ? filesIn(path) : [path];
  });
}

const read = (dir: string): Record<string, string> =>
  Object.fromEntries(filesIn(dir).map((path) => [relative(dir, path).split(sep).join("/"), readFileSync(path, "utf8")]));

const run = (...args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8" });

describe("scripts/move-redefinitions.mjs", { timeout: 120_000 }, () => {
  test("writes the word before every redefinition in each kind of source", () => {
    const dir = copyOf("input");
    const result = run(dir);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(read(dir)).toEqual(read(join(FIXTURES, "expected")));
  });

  test("--check reports each file and writes nothing", () => {
    const dir = copyOf("input");
    const before = read(dir);
    const result = run("--check", dir);
    expect(result.status).toBe(1);
    for (const file of FILES) expect(result.stdout).toMatch(new RegExp(`would move [0-9]+ declarations? in .*${file}`));
    expect(result.stdout).toContain("4 files to move");
    expect(read(dir)).toEqual(before);
  });

  test("--check passes once nothing is left, and lists the headers it leaves for a person", () => {
    const result = run("--check", copyOf("expected"));
    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("0 files to move, 5 places left to read, 0 errors");
    for (const place of ["embedded.ts:19", "embedded.ts:28", "interface.sd:9", "interface.sd:26", "interface.sd:37"]) {
      expect(result.stdout).toContain(`${place}\n`);
    }
  });

  test("moves the repeats of one style, and leaves a kind without a name for a person", () => {
    const styles = (word: string) => [1, 2, 3].map((n) => `${n > 1 ? word : "define"} style.gadget {\n  width = ${n}\n}\n`).join("");
    expect(moveSparkdown(styles("define"))).toEqual({ text: styles("override"), moved: 2, unread: [] });
    const framing = "define framing {\n  zoom = 2\n}\n";
    expect(moveSparkdown(framing)).toEqual({ text: framing, moved: 0, unread: [1] });
  });

  test("a target that is not there is refused", () => {
    expect(run().status).toBe(2);
    expect(run(join(FIXTURES, "missing")).status).toBe(2);
  });
});

describe("the text the project teaches and ships", { timeout: 300_000 }, () => {
  const examples = [...TAUGHT.flatMap((dir) => filesIn(join(ROOT, dir))), ...SHIPPED.map((file) => join(ROOT, file))].filter(
    (file) => /\.(sd|md)$/.test(file) || /scriptSamples\.ts$/.test(file),
  );

  test("is found, and a redefinition in it would be seen", () => {
    for (const ending of ["pico-showcase.sd", "text-boxes/main.sd", "AnimationTheme.md", "line-timing/project/main.sd", "scriptSamples.ts"]) {
      expect(examples.some((file) => file.split(sep).join("/").endsWith(ending)), ending).toBe(true);
    }
    expect(redefinitionsIn("layout main {\n}\n").edits).toHaveLength(1);
  });

  test("redefines nothing without `override` or `replace`", () => {
    const left = examples.flatMap((file) => {
      const source = readFileSync(file, "utf8");
      const move = file.endsWith(".md") ? moveMarkdown : file.endsWith(".sd") ? moveSparkdown : (text: string) => moveScript(text, ts);
      const { moved, unread } = move(source);
      return moved + unread.length > 0 ? [`${relative(ROOT, file)}: ${moved} to move, ${unread.join(", ")} to read`] : [];
    });
    expect(left).toEqual([]);
  });
});
