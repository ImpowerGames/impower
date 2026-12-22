import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, test } from "vitest";
import {
  renameJsonLines,
  renameMarkdown,
  renameScript,
  renameSparkdown,
} from "../../../../scripts/rename-interface-keywords/renameInterfaceKeywords";

const ROOT = resolve(__dirname, "../../../..");
const SCRIPT = join(ROOT, "scripts/rename-interface-keywords.mjs");
const FIXTURES = join(ROOT, "scripts/rename-interface-keywords/fixtures");

const FILES = ["cases.jsonl", "embedded.ts", "interface.sd", "nested/guide.md"];

const PIECE = ["layout", 'hud {\n  text "Hi"\n}\n'].join(" ");

const scratch: string[] = [];

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function copyOf(name: string): string {
  const target = mkdtempSync(join(tmpdir(), "rename-interface-keywords-test-"));
  scratch.push(target);
  cpSync(join(FIXTURES, name), target, { recursive: true });
  return target;
}

function read(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  const visit = (at: string) => {
    for (const entry of readdirSync(at)) {
      const path = join(at, entry);
      if (statSync(path).isDirectory()) visit(path);
      else files[relative(dir, path).split(sep).join("/")] = readFileSync(path, "utf8");
    }
  };
  visit(dir);
  return files;
}

function run(...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: "utf8" });
}

describe("scripts/rename-interface-keywords.mjs", { timeout: 120_000 }, () => {
  test.each([
    ["piece", "input", "piece"],
    ["surround", "piece", "surround"],
  ])("the %s pass rewrites every kind of source to the expected output", (pass, from, to) => {
    const dir = copyOf(from);
    const before = read(dir);
    const result = run("--pass", pass, dir);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const after = read(dir);
    expect(after).toEqual(read(join(FIXTURES, to)));
    expect(Object.keys(after).sort()).toEqual(FILES);
    for (const file of FILES) expect(after[file], file).not.toBe(before[file]);
  });

  test.each([
    ["piece", "input"],
    ["surround", "piece"],
  ])("--check of the %s pass reports each file and writes nothing", (pass, from) => {
    const dir = copyOf(from);
    const before = read(dir);
    const result = run("--check", "--pass", pass, dir);
    expect(result.status).toBe(1);
    for (const file of FILES) {
      expect(result.stdout).toMatch(new RegExp(`would rename [0-9]+ declarations? in .*${file}`));
    }
    expect(result.stdout).toContain("4 files to rename");
    expect(read(dir)).toEqual(before);
  });

  test("--check passes once nothing is left, and lists the headers it leaves for a person", () => {
    const result = run("--check", "--pass", "piece", copyOf("piece"));
    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("0 files to rename, 3 places left to read, 0 errors");
    for (const place of ["embedded.ts:37", "embedded.ts:39", "nested/guide.md:24"]) {
      expect(result.stdout).toContain(`${place}\n`);
    }
  });

  test.each([
    ["piece", "layout", "view"],
    ["surround", "screen", "layout"],
  ])("the %s pass reads a file whose only keyword follows an escaped line break", (pass, from, to) => {
    const dir = copyOf("piece/nested");
    const text = (keyword: string) => JSON.stringify(`store a = 1\n${keyword} hud {\n  text "Hi"\n}\n`);
    const files = [
      [join(dir, "case.jsonl"), (keyword: string) => `{"text":${text(keyword)}}\n`],
      [join(dir, "one.ts"), (keyword: string) => `export const one = ${text(keyword)};\n`],
    ] as const;
    for (const [file, source] of files) writeFileSync(file, source(from));
    const result = run("--pass", pass, ...files.map(([file]) => file));
    expect(result.stdout).toContain("2 files renamed");
    for (const [file, source] of files) expect(readFileSync(file, "utf8")).toBe(source(to));
  });

  test("a second run of a pass renames nothing", () => {
    const source = (file: string) => readFileSync(join(FIXTURES, "piece", file), "utf8");
    for (const [file, result] of [
      ["interface.sd", renameSparkdown(source("interface.sd"), "piece")],
      ["nested/guide.md", renameMarkdown(source("nested/guide.md"), "piece")],
      ["embedded.ts", renameScript(source("embedded.ts"), ts, "piece")],
      ["cases.jsonl", renameJsonLines(source("cases.jsonl"), "piece")],
    ] as const) {
      expect(result.renamed, file).toBe(0);
      expect(result.text, file).toBe(source(file));
    }
  });

  test("the surround pass refuses a source whose pieces are not renamed yet, and writes nothing", () => {
    const dir = copyOf("input");
    const before = read(dir);
    const result = run("--pass", "surround", dir);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("0 files to rename, 0 places left to read, 4 errors");
    expect(result.stdout).toContain("interface.sd: line 10 declares a piece with `layout`; run the piece pass first");
    expect(read(dir)).toEqual(before);
  });

  test.each([
    ["holds no surround", PIECE, "line 1"],
    ["also holds a surround", `screen dialog {\n  slot\n}\n\n${PIECE}`, "line 5"],
  ])("the surround pass writes no file when a later one declares a piece with `layout` and %s", (_label, piece, line) => {
    const dir = mkdtempSync(join(tmpdir(), "rename-interface-keywords-test-"));
    scratch.push(dir);
    const surround = "screen menu {\n  slot\n}\n";
    writeFileSync(join(dir, "a.sd"), surround);
    writeFileSync(join(dir, "b.sd"), piece);
    const result = run("--pass", "surround", dir);
    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`b.sd: ${line} declares a piece with \`layout\`; run the piece pass first`);
    expect(result.stdout).toContain("1 file to rename, 0 places left to read, 1 error\n");
    expect(read(dir)).toEqual({ "a.sd": surround, "b.sd": piece });
  });

  test.each([
    ["piece", "layout", "view"],
    ["surround", "screen", "layout"],
  ])("the %s pass renames a declaration after a scene and leaves the scene's own lines", (pass, from, to) => {
    const source = (keyword: string) =>
      [
        "scene start",
        `  ${from} the room as it was.`,
        `  ${from} the {room} again.`,
        "  branch later",
        `    ${from} the room as it was.`,
        "  end",
        `  ${from} hud {`,
        '    text "Hi"',
        "  }",
        "end",
        "",
        `${keyword} hud {`,
        '  text "Hi"',
        "}",
        "",
      ].join("\n");
    const dir = mkdtempSync(join(tmpdir(), "rename-interface-keywords-test-"));
    scratch.push(dir);
    const files = [
      [join(dir, "main.sd"), source],
      [join(dir, "main.ts"), (keyword: string) => "export const story = `" + source(keyword) + "`;\n"],
    ] as const;
    for (const [file, text] of files) writeFileSync(file, text(from));
    const result = run("--pass", pass, dir);
    expect(result.stdout).toContain("2 files renamed, 4 places left to read, 0 errors");
    for (const place of ["main.sd:3", "main.sd:7", "main.ts:3", "main.ts:7"]) {
      expect(result.stdout).toContain(`${place}\n`);
    }
    for (const [file, text] of files) expect(readFileSync(file, "utf8")).toBe(text(to));
  });

  test.each([
    ["piece", "layout"],
    ["surround", "screen"],
  ] as const)("the %s pass leaves lines of text in a sample with no scene", (pass, from) => {
    const lines = `${from} the room as it was.\n${from} the {room} again.\n`;
    for (const result of [
      renameSparkdown(lines, pass),
      renameMarkdown(`\`\`\`sparkdown\n${lines}\`\`\`\n`, pass),
      renameScript(`export const lines = \`${lines}\`;\n`, ts, pass),
    ]) {
      expect(result.renamed).toBe(0);
      expect(result.unread).toHaveLength(1);
    }
  });

  test("the surround pass reads a scene's line that starts with `layout` as text", () => {
    const dir = mkdtempSync(join(tmpdir(), "rename-interface-keywords-test-"));
    scratch.push(dir);
    const source = (keyword: string) =>
      `${keyword} menu {\n  slot\n}\n\nscene start\n  layout the room as it was.\nend\n`;
    writeFileSync(join(dir, "main.sd"), source("screen"));
    const result = run("--pass", "surround", dir);
    expect(result.status, result.stdout).toBe(0);
    expect(read(dir)).toEqual({ "main.sd": source("layout") });
  });

  test("its own fixtures are left alone when a directory above them is given", () => {
    const result = run("--check", "--pass", "piece", join(ROOT, "scripts"));
    expect(result.stdout).not.toContain("rename-interface-keywords/fixtures");
  });

  test("a missing or unknown pass prints the usage", () => {
    for (const args of [[FIXTURES], ["--pass", "both", FIXTURES], ["--pass", "piece"]]) {
      const result = run(...args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("usage: node scripts/rename-interface-keywords.mjs");
    }
  });
});
