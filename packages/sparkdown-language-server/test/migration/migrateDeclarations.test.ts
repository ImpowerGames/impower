import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, test } from "vitest";
import {
  collectDeclarations,
  migrateDeclarations,
  migrateMarkdownDeclarations,
  migrateScriptDeclarations,
} from "../../../../scripts/migrate-declarations/migrateDeclarations";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";

const ROOT = resolve(__dirname, "../../../..");
const SCRIPT = join(ROOT, "scripts/migrate-declarations.mjs");
const FIXTURES = join(ROOT, "scripts/migrate-declarations/fixtures");

const scratch: string[] = [];

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function copyOf(dir: string): string {
  const target = mkdtempSync(join(tmpdir(), "migrate-declarations-test-"));
  scratch.push(target);
  cpSync(dir, target, { recursive: true });
  return target;
}

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

function run(...args: string[]): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: ROOT });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", fail);
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

function compiled(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: `${text}\nscene start\nend\n`,
        version: 1,
        languageId: "sparkdown",
      } as any,
    ],
  });
  const program: any = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } }).program;
  const errors = (program.diagnostics?.["inmemory:///main.sd"] ?? []).filter((d: any) => d.severity === 1);
  return { context: program.context, errors };
}

function underscoreKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(underscoreKeys);
  if (typeof value === "string") return value.replace(/var\(--([A-Za-z0-9][A-Za-z0-9-]*)/g, (_whole, name: string) => `var(__${name.replaceAll("-", "_")}`);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key.replaceAll("-", "_"), underscoreKeys(entry)]));
}

describe("scripts/migrate-declarations.mjs", () => {
  test("rewrites a fixture directory of .sd, .md and .ts files to the expected output", { timeout: 120_000 }, async () => {
    const dir = copyOf(join(FIXTURES, "input"));
    const result = await run(dir);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("nested/unreadable.sd:1: define left unchanged, it has no closing end");
    expect(result.stdout).toContain("nested/embedded.ts:28: template left unchanged, its rewrite would touch a `${…}` substitution");
    expect(result.stdout).toContain("migrated 12 declarations in");
    const expected = join(FIXTURES, "expected");
    const names = filesUnder(expected).map((f) => relative(expected, f)).sort();
    expect(filesUnder(dir).map((f) => relative(dir, f)).sort()).toEqual(names);
    for (const name of names) {
      expect(readFileSync(join(dir, name), "utf8"), name).toBe(readFileSync(join(expected, name), "utf8"));
    }
  });

  test("--check reports what would change and writes nothing", { timeout: 120_000 }, async () => {
    const dir = copyOf(join(FIXTURES, "input"));
    const before = readFileSync(join(dir, "declarations.sd"), "utf8");
    const pending = await run(dir, "--check");
    expect(pending.status).toBe(1);
    expect(pending.stdout).toContain("would migrate 12 declarations in");
    expect(readFileSync(join(dir, "declarations.sd"), "utf8")).toBe(before);
    const done = await run(join(copyOf(join(FIXTURES, "expected")), "declarations.sd"), "--check");
    expect(done.status, done.stdout).toBe(0);
    expect(done.stdout).toContain("0 files to migrate, 0 declarations left unchanged");
  });

  test("a declaration left unchanged fails --check", { timeout: 120_000 }, async () => {
    const result = await run(join(copyOf(join(FIXTURES, "expected")), "nested", "unreadable.sd"), "--check");
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("1 declaration left unchanged");
  });

  test("a file the script cannot read is reported once", { timeout: 120_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), "migrate-declarations-test-"));
    scratch.push(dir);
    writeFileSync(join(dir, "broken.ts"), 'const s = "\\u{zzzz}";\n');
    writeFileSync(join(dir, "unclosed.ts"), 'const s = "\\u{1234";\n');
    writeFileSync(join(dir, "fine.sd"), "define a with\nend\n");
    const result = await run(dir);
    expect(result.status).toBe(1);
    expect(result.stdout.match(/^error: .*broken\.ts: /gm) ?? []).toHaveLength(1);
    expect(result.stdout).toContain("unclosed.ts: a Unicode escape has no closing `}`");
    expect(result.stdout).toContain("2 errors");
    expect(readFileSync(join(dir, "fine.sd"), "utf8")).toBe("define a {\n}\n");
  });

  test("refuses a missing target", async () => {
    const result = await run(join(tmpdir(), "migrate-declarations-missing-dir"));
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage:");
  });
});

describe("migrateDeclarations", () => {
  test("the rewritten fixture declares what the input declares, without errors", { timeout: 60_000 }, () => {
    const input = readFileSync(join(FIXTURES, "input/declarations.sd"), "utf8");
    const before = compiled(input);
    const after = compiled(migrateDeclarations(input).text);
    expect(before.errors).toEqual([]);
    expect(after.errors).toEqual([]);
    const { companion: _instanceType, ...declared } = underscoreKeys(before.context) as Record<string, Record<string, unknown>>;
    const migrated = underscoreKeys(after.context) as Record<string, Record<string, unknown>>;
    expect(migrated["character"]?.["O"]).toMatchObject({ $type: "character", $extends: "companion", name: "O", trust: 0 });
    const { O: _filedUnderKind, ...characters } = migrated["character"]!;
    expect({ ...migrated, character: characters }).toEqual(declared);
  });

  test("an `as` parent declared with a parent of its own keeps `as` and takes the root kind", () => {
    const parents = new Map<string, string | null>([["character", null]]);
    const source = "define companion as character with\nend\ndefine O as companion with\n  name = \"O\"\nend\n";
    expect(migrateDeclarations(source, { parents }).text).toBe(
      "define character.companion {\n}\ndefine character.O as companion {\n  name = \"O\"\n}\n",
    );
  });

  test("a parent known only from the options names the kind", () => {
    const parents = new Map<string, string | null>([["character", null], ["companion", "character"]]);
    expect(migrateDeclarations("define O as companion with\nend\n", { parents }).text).toBe("define character.O as companion {\n}\n");
  });

  test("a block whose rewrite would close early is left unchanged and reported", () => {
    const source = "define broken with\n  }\nend\n\ndefine fine with\n  a = 1\nend\n";
    const result = migrateDeclarations(source);
    expect(result.skipped).toEqual([
      { line: 1, keyword: "define", reason: "its rewrite does not read back as one define with a closing `}`" },
    ]);
    expect(result.text).toBe(source.replace("define fine with\n  a = 1\nend", "define fine {\n  a = 1\n}"));
  });

  test("a value the struct reader takes as text is quoted with its quotes and backslashes escaped", () => {
    expect(migrateDeclarations('style s {\n  content = "a" b\\c\n}\n').text).toBe('define style.s {\n  content = "\\"a\\" b\\\\c"\n}\n');
  });

  test("a quoted value whose escapes the define form reads differently is rewritten to the text the struct reader read", { timeout: 60_000 }, () => {
    const source = 'style s {\n  content = "\\2022"\n  label = "a\\\\b\\n"\n  mark = "\\q"\n}\n';
    const migrated = migrateDeclarations(source).text;
    expect(migrated).toBe('define style.s {\n  content = "2022"\n  label = "a\\\\b\\n"\n  mark = "\\q"\n}\n');
    expect(compiled(migrated).context.style.s).toMatchObject(compiled(source).context.style.s);
  });

  test("each line keeps its own line ending", () => {
    expect(migrateDeclarations("style s {\r\n  corner = 8px\r\n}\r\n").text).toBe('define style.s {\r\n  corner = "8px"\r\n}\r\n');
    expect(migrateDeclarations("define a with\r\n  b = 1\nend\r\n").text).toBe("define a {\r\n  b = 1\n}\r\n");
  });

  test("a root kind keeps naming its kind after a same-named instance of another kind is declared", () => {
    const builtins = readFileSync(join(ROOT, "packages/sparkdown/src/compiler/builtins/builtins.sd"), "utf8");
    const parents = collectDeclarations(builtins);
    expect(parents.get("image")).toBe(null);
    const source = 'define bg as image with\n  src = "bg.png"\nend\n';
    expect(migrateDeclarations(source, { parents }).text).toBe('define image.bg {\n  src = "bg.png"\n}\n');
    const shadowed = collectDeclarations("define character {\n}\ndefine style.character {\n}\ndefine synth.character {\n}\n");
    expect(migrateDeclarations("define mia as character with\nend\n", { parents: shadowed }).text).toBe("define character.mia {\n}\n");
    const kindAfterInstance = collectDeclarations('define style.item {\n  color = "white"\n}\ndefine item.sword {\n  damage = 5\n}\n');
    expect(migrateDeclarations("define potion as item with\n  heal = 10\nend\n", { parents: kindAfterInstance }).text).toBe(
      "define item.potion {\n  heal = 10\n}\n",
    );
  });

  test("a `//` comment in a struct body becomes a `--` comment and the field is still read", { timeout: 60_000 }, () => {
    const source = "style s {\n  // header\n  opacity = 0.5 // half\n  text-color = white // primary\n}\ntheme t {\n  scale = 2 // double\n}\n";
    const migrated = migrateDeclarations(source);
    expect(migrated.skipped).toEqual([]);
    expect(migrated.text).toBe(
      'define style.s {\n  -- header\n  opacity = 0.5 -- half\n  text_color = "white" -- primary\n}\ndefine theme.t {\n  scale = 2 -- double\n}\n',
    );
    const before = compiled(source);
    const after = compiled(migrated.text);
    expect(before.errors).toEqual([]);
    expect(after.errors).toEqual([]);
    expect(after.context.style.s).toMatchObject({ opacity: "0.5", text_color: "white" });
    expect(after.context.theme.t).toMatchObject({ scale: 2 });
    expect(underscoreKeys(after.context)).toEqual(underscoreKeys(before.context));
  });

  test("a custom property after a multiline closure prop is left alone in display text and handlers", () => {
    const source =
      'layout hud {\n  text #text-color={\n    col\n  } "CSS uses var(--accent-shade)"\n  button #background-color={\n    bg\n  } "Go" @click={ local s = "var(--accent-shade)" }\n}\n';
    expect(migrateDeclarations(source).text).toBe(source.replace("#text-color", "#text_color").replace("#background-color", "#background_color"));
  });

  test("a source with nothing to migrate is returned byte for byte", () => {
    const source = 'define style.s {\r\n  corner = "8px"\r\n}\r\n';
    expect(migrateDeclarations(source)).toEqual({ text: source, migrated: 0, skipped: [] });
  });
});

describe("migrateMarkdownDeclarations", () => {
  test("a declaration in one fence resolves a parent declared in another", () => {
    const source = "```sd\ndefine companion as character with\nend\n```\n\n```\ndefine O as companion with\nend\n```\n";
    expect(migrateMarkdownDeclarations(source, { parents: new Map([["character", null]]) }).text).toBe(
      "```sd\ndefine character.companion {\n}\n```\n\n```\ndefine character.O as companion {\n}\n```\n",
    );
  });
});

describe("migrateScriptDeclarations", () => {
  test("a string literal's escapes are kept and new text is escaped for the literal", () => {
    const source = 'const s = "style t {\\n  font = \\"A\\", B\\n}\\n";\n';
    expect(migrateScriptDeclarations(source, ts, "file.ts").text).toBe(
      'const s = "define style.t {\\n  font = \\"\\\\\\"A\\\\\\", B\\"\\n}\\n";\n',
    );
  });

  test("a substituted key is read as a name, and a literal whose rewrite would touch a substitution is left as written", () => {
    const key = "const s = `\nstyle ink {\n  ${spelling} = red_50\n}\n`;\n";
    expect(migrateScriptDeclarations(key, ts, "file.ts").text).toBe("const s = `\ndefine style.ink {\n  ${spelling} = \"red_50\"\n}\n`;\n");
    const value = "const s = `\nstyle ink {\n  text-color = ${color}\n}\n`;\n";
    const result = migrateScriptDeclarations(value, ts, "file.ts");
    expect(result.text).toBe(value);
    expect(result.skipped).toEqual([{ line: 1, keyword: "template", reason: "its rewrite would touch a `${…}` substitution" }]);
  });

  test("a name or parent holding digits is migrated", () => {
    const source = "const s = `\ndefine hero1 as character with\nend\ndefine hero as tier2 with\nend\n`;\n";
    expect(migrateScriptDeclarations(source, ts, "file.ts").text).toBe("const s = `\ndefine character.hero1 {\n}\ndefine tier2.hero {\n}\n`;\n");
  });

  test("a parent declared in the brace form in another literal names the kind", () => {
    const source = 'const base = `\ndefine character.companion {\n}\n`;\nconst child = `\ndefine O as companion with\n  name = "O"\nend\n`;\n';
    expect(migrateScriptDeclarations(source, ts, "file.ts").text).toBe(
      'const base = `\ndefine character.companion {\n}\n`;\nconst child = `\ndefine character.O as companion {\n  name = "O"\n}\n`;\n',
    );
  });

  test("text after an astral escape keeps its offsets", () => {
    const source = 'const s = "\\u{1F600}\\nstyle card {\\n  color = white\\n}\\n";\n';
    expect(migrateScriptDeclarations(source, ts, "file.ts").text).toBe('const s = "\\u{1F600}\\ndefine style.card {\\n  color = \\"white\\"\\n}\\n";\n');
  });

  test("a String.raw template is read and written verbatim, and another tag's template is left as written", () => {
    const raw = 'const s = String.raw`\nstyle card {\n  font = "A", B\n}\n`;\n';
    expect(migrateScriptDeclarations(raw, ts, "file.ts").text).toBe('const s = String.raw`\ndefine style.card {\n  font = "\\"A\\", B"\n}\n`;\n');
    const tagged = "const s = dedent`\nstyle card {\n  color = white\n}\n`;\n";
    const result = migrateScriptDeclarations(tagged, ts, "file.ts");
    expect(result.text).toBe(tagged);
    expect(result.skipped).toEqual([{ line: 1, keyword: "template", reason: "its text passes through the `dedent` tag, which the script cannot read" }]);
  });

  test("a tagged template's escapes, which need not be valid, are read as written", () => {
    const source = "const latex = myTag`\\u{zzzz}`;\nconst s = `\nstyle card {\n  text-color = white\n}\n`;\n";
    expect(migrateScriptDeclarations(source, ts, "file.ts").text).toBe(
      "const latex = myTag`\\u{zzzz}`;\nconst s = `\ndefine style.card {\n  text_color = \"white\"\n}\n`;\n",
    );
  });

  test("a template literal's substitutions are left as written", () => {
    const source = "const s = `\ndefine hero as character with\n  name = \"${name}\"\nend\n`;\n";
    expect(migrateScriptDeclarations(source, ts, "file.ts").text).toBe(
      "const s = `\ndefine character.hero {\n  name = \"${name}\"\n}\n`;\n",
    );
  });
});
