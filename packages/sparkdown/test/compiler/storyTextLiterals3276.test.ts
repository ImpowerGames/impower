import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { TYPE_ERROR_KINDS } from "../../src/compiler/typecheck/Error";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import { storyTextOf } from "../../src/display/storyParts";
import { captureProgramAssets } from "../../src/program/programSceneAssets";
import { programSession } from "../program/programHarness";

const URI = "inmemory:///main.sd";

function compile(source: string): SparkProgram {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text: source, version: 1, languageId: "sparkdown" }],
  });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

const messageOf = (d: { message: unknown }): string =>
  typeof d.message === "string" ? d.message : String((d.message as { value?: unknown }).value);

const diagnosticsAt = (source: string, written: string) => {
  const line = source.split("\n").findIndex((text) => text.includes(written));
  const from = source.split("\n")[line]!.indexOf(written);
  return (compile(source).diagnostics?.[URI] ?? [])
    .filter((d) => d.range.start.line === line && d.range.start.character >= from)
    .map((d) => ({ message: messageOf(d), severity: d.severity, length: d.range.end.character - d.range.start.character }));
};

const typeErrors = (lines: string[]): string[] => {
  const source = ["---", "title: Types", "typecheck: strict", "---", "", ...lines, "scene start", "  Hi.", "end", ""].join("\n");
  return (compile(source).diagnostics?.[URI] ?? [])
    .filter((d) => TYPE_ERROR_KINDS.has(String(d.code)))
    .map((d) => `${d.range.start.line - 5}: ${String(d.code)}`);
};

describe("a story-text literal's markup is checked as a story line's is (I-3276)", () => {
  test("an unknown tag inside the literal warns, as it does in a line", () => {
    const literal = diagnosticsAt("store t = @`A <b2>word</b2>.`\nscene start\n  Hi.\nend\n", "<b2>");
    const line = diagnosticsAt("scene start\n  A <b2>word</b2>.\nend\n", "<b2>");
    expect(literal).toEqual(line);
    expect(literal.map((d) => d.message)).toContain(
      "Unknown tag `<b2>`; the player removes it from the text and does nothing else",
    );
  });

  test("a directive's problems inside the literal are those it has in a line", () => {
    const literal = diagnosticsAt("store t = @`[[show portrait nosuch]] ((play nosuch)) Hi`\nscene start\n  Hi.\nend\n", "[[show");
    const line = diagnosticsAt("scene start\n  [[show portrait nosuch]] ((play nosuch)) Hi\nend\n", "[[show");
    expect(line.length).toBeGreaterThan(0);
    expect(literal).toEqual(line);
  });

  test.each([
    ["in a store", "store t = @`*a*\nscene start\n  Hi.\nend\n"],
    ["in a scene", "scene start\n  & local t = @`*a*\n  Hi.\nend\n"],
  ])("an unclosed literal %s is a syntax error", (_where, source) => {
    const messages = (compile(source).diagnostics?.[URI] ?? []).map(messageOf);
    expect(messages).toContain("Malformed story text; did you forget to add a '`'?");
  });
});

describe("a story-text literal's type is StoryText (I-3276)", () => {
  test("joining, measuring, comparing for equality and tostring check, and byte-level string functions and ordering do not", () => {
    expect(
      typeErrors([
        "local t = @`*a*`",
        'local joined = t .. "b" .. 1 .. @`c`',
        'local before = "b" .. t',
        "local length: number = #t",
        "local same: boolean = t == @`a`",
        "local shown: string = tostring(t)",
        "local upper = string.upper(t)",
        "local method = t:upper()",
        "local less = t < @`b`",
        "local plain: string = t",
      ]),
    ).toEqual(["6: TypeMismatch", "7: UnknownProperty", "8: CannotCompareUnrelatedTypes", "9: TypeMismatch"]);
  });
});

describe("a define field written as a literal is story text in the program's context (I-3276)", () => {
  const MIA_NAME = [
    { kind: "tag", tag: { name: "color", argument: "red", look: { "text-color": "red" } } },
    { kind: "text", text: "MIA" },
    { kind: "tag", tag: { name: "color", closes: true } },
  ];
  const nameOf = (program: SparkProgram, key: string) =>
    (program.context as Record<string, Record<string, { name?: unknown }>>)["character"]![key]!.name;
  const errorsOf = (program: SparkProgram) =>
    (program.diagnostics?.[URI] ?? []).filter((d) => d.severity === 1).map(messageOf);

  test.each([
    ["with", ["define mia as character with", "  name = @`<color=red>MIA</color>`", "end"]],
    ["braces", ["define character.mia {", "  name = @`<color=red>MIA</color>`", "}"]],
  ])("a static literal in a %s define is its parts under $parts, with no error", (_form, lines) => {
    const program = compile([...lines, "scene start", "  MIA:", "    Hi.", "end", ""].join("\n"));
    expect(errorsOf(program)).toEqual([]);
    expect(storyTextOf(nameOf(program, "mia"))).toEqual(MIA_NAME);
  });

  test("a literal with an interpolation in a define is refused, as a string with one is", () => {
    const program = compile(
      ["define lee as character with", '  name = @`LEE {"x"}`', "end", "scene start", "  Hi.", "end", ""].join("\n"),
    );
    expect(errorsOf(program)).toContain("Property story text cannot contain any logic.");
    expect(storyTextOf(nameOf(program, "lee"))).toBeUndefined();
  });
});

describe("a literal's directives are captured for the scene that shows it (I-3276)", () => {
  test("a directive in a stored literal is captured on the line that interpolates it", () => {
    const session = programSession(
      "store look = @`[[show portrait hero]]`\nscene start\n  Look {look} here.\n  done\nend\n",
    );
    const beats = captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
    expect(beats.flatMap((beat) => beat.image ?? [])).toContain("hero");
  });

  test("a directive in a literal written in the scene is captured there", () => {
    const session = programSession("scene start\n  & local look = @`[[show portrait hero]]`\n  Look {look} here.\n  done\nend\n");
    const beats = captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
    expect(beats.flatMap((beat) => beat.image ?? [])).toContain("hero");
  });

  test("a string spelling a directive is captured nowhere", () => {
    const session = programSession(
      'store look = "[[show portrait hero]]"\nscene start\n  Look {look} here.\n  done\nend\n',
    );
    const beats = captureProgramAssets(session.root).captures.get("start")?.beats ?? [];
    expect(beats.flatMap((beat) => beat.image ?? [])).toEqual([]);
  });
});
