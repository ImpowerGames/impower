import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, test } from "vitest";
import {
  declarationsRead,
  renameJsonLines,
  renameMarkdown,
  renameScript,
  renameSparkdown,
} from "../../../../scripts/rename-interface-keywords/renameInterfaceKeywords";

const ROOT = resolve(__dirname, "../../../..");
const SCRIPT = join(ROOT, "scripts/rename-interface-keywords.mjs");
const FIXTURES = join(ROOT, "scripts/rename-interface-keywords/fixtures");

const FILES = ["cases.jsonl", "embedded.ts", "interface.sd", "nested/guide.md"];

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
  test("the pass rewrites every kind of source to the expected output", () => {
    const dir = copyOf("input");
    const before = read(dir);
    const result = run("--pass", "piece", dir);
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const after = read(dir);
    expect(after).toEqual(read(join(FIXTURES, "piece")));
    expect(Object.keys(after).sort()).toEqual(FILES);
    for (const file of FILES) expect(after[file], file).not.toBe(before[file]);
  });

  test("--check reports each file and writes nothing", () => {
    const dir = copyOf("input");
    const before = read(dir);
    const result = run("--check", "--pass", "piece", dir);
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

  test("the pass reads a file whose only keyword follows an escaped line break", () => {
    const dir = copyOf("piece/nested");
    const text = (keyword: string) => JSON.stringify(`store a = 1\n${keyword} hud {\n  text "Hi"\n}\n`);
    const files = [
      [join(dir, "case.jsonl"), (keyword: string) => `{"text":${text(keyword)}}\n`],
      [join(dir, "one.ts"), (keyword: string) => `export const one = ${text(keyword)};\n`],
    ] as const;
    for (const [file, source] of files) writeFileSync(file, source("view"));
    const result = run("--pass", "piece", ...files.map(([file]) => file));
    expect(result.stdout).toContain("2 files renamed");
    for (const [file, source] of files) expect(readFileSync(file, "utf8")).toBe(source("layout"));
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

  test("the pass hands the parser one word for every piece, and keeps where each was written", () => {
    const source = 'view hud {\n}\n\nlayout home {\n}\n\nview sheet {\n  text "The view main {"\n}\n';
    const { text, written } = declarationsRead(source, "piece");
    expect(text.match(/^\w+ (?=\w+ \{$)/gm)).toEqual(["layout ", "layout ", "layout "]);
    expect([...written].map(([at, from]) => [text.slice(at, at + 9), source.slice(from, from + 7)])).toEqual([
      ["layout hu", "view hu"],
      ["layout sh", "view sh"],
      ["layout ma", "view ma"],
    ]);
    expect(renameSparkdown(source, "piece")).toEqual({
      text: 'layout hud {\n}\n\nlayout home {\n}\n\nlayout sheet {\n  text "The view main {"\n}\n',
      renamed: 2,
      unread: [],
    });
    for (const file of ["interface.sd", "nested/guide.md", "embedded.ts", "cases.jsonl"]) {
      const read = declarationsRead(readFileSync(join(FIXTURES, "input", file), "utf8"), "piece").text;
      expect(read, file).not.toMatch(/\bview\s/);
    }
  });

  test("the pass renames a declaration after a scene and leaves the scene's own lines", () => {
    const source = (keyword: string) =>
      [
        "scene start",
        "  view the room as it was.",
        "  view the {room} again.",
        "  branch later",
        "    view the room as it was.",
        "  end",
        "  view hud {",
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
    for (const [file, text] of files) writeFileSync(file, text("view"));
    const result = run("--pass", "piece", dir);
    expect(result.stdout).toContain("2 files renamed, 4 places left to read, 0 errors");
    for (const place of ["main.sd:3", "main.sd:7", "main.ts:3", "main.ts:7"]) {
      expect(result.stdout).toContain(`${place}\n`);
    }
    for (const [file, text] of files) expect(readFileSync(file, "utf8")).toBe(text("layout"));
  });

  test("the pass renames a declaration below a closed scene when the scene before it has no `end`", () => {
    const source = (keyword: string) =>
      ["scene a", "  Morning.", "scene b", "  Evening.", "end", "", `${keyword} hud {`, '  text "Hi"', "}", ""].join("\n");
    expect(renameSparkdown(source("view"), "piece")).toEqual({ text: source("layout"), renamed: 1, unread: [] });
    const closed = (keyword: string) => source(keyword).replace("scene b", "end\nscene b");
    expect(renameSparkdown(closed("view"), "piece")).toEqual({ text: closed("layout"), renamed: 1, unread: [] });
  });

  test("the pass leaves lines of text in a sample with no scene", () => {
    const lines = "view the room as it was.\nview the {room} again.\n";
    for (const result of [
      renameSparkdown(lines, "piece"),
      renameMarkdown(`\`\`\`sparkdown\n${lines}\`\`\`\n`, "piece"),
      renameScript(`export const lines = \`${lines}\`;\n`, ts, "piece"),
    ]) {
      expect(result.renamed).toBe(0);
      expect(result.unread).toHaveLength(1);
    }
  });

  test("its own fixtures are left alone when a directory above them is given", () => {
    const result = run("--check", "--pass", "piece", join(ROOT, "scripts"));
    expect(result.stdout).not.toContain("rename-interface-keywords/fixtures");
  });

  test("a missing or unknown pass prints the usage", () => {
    for (const args of [[FIXTURES], ["--pass", "surround", FIXTURES], ["--pass", "piece"]]) {
      const result = run(...args);
      expect(result.status).toBe(2);
      expect(result.stderr).toContain("usage: node scripts/rename-interface-keywords.mjs");
    }
  });
});
