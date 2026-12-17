// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, test, vi } from "vitest";
import { compileProject, complete } from "./completionHarness";

vi.setConfig({ testTimeout: 60_000 });

const MAIN = "file:///proj/main.sd";

const config = { definitions: { optionals: DEFAULT_OPTIONAL_DEFINITIONS, schemas: DEFAULT_SCHEMA_DEFINITIONS } } as any;

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    ...config,
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const labelsAt = (source: string) => {
  const text = source.replace("|", "");
  return complete(source.replace("|", "@0"), { program: compile(text), config }).items.map((item) => String(item.label));
};

const VARIABLES = 'const radius = "0px"\n\n';

const spin = (value: string) => `define animation.spin {\n  timing {\n    iterations = ${value}\n  }\n}\n`;

describe("a define value written as story text offers no value help in its text (I-3276)", () => {
  test.each([
    ["number forms", spin("@`{1}|`"), "Infinity"],
    ["variable names", `${VARIABLES}define style.card {\n  margin = @\`{radius}|\`\n}\n`, "radius"],
  ])("%s after the literal's closing brace, back in its text", (_what, source, label) => {
    expect(labelsAt(source)).not.toContain(label);
  });

  test.each([
    ["empty", "@`|`"],
    ["after a typed word", "@`ce|`"],
  ])("a style's text_align options in %s story text", (_where, value) => {
    expect(labelsAt(`define style.card {\n  text_align = ${value}\n}\n`)).not.toContain("center");
  });

  test.each([
    ["empty", "@`|`"],
    ["after a typed word", "@`he|`"],
  ])("a style's image names in %s story text", (_where, value) => {
    expect(labelsAt(`define image.hero {\n}\n\ndefine style.card {\n  image = ${value}\n}\n`)).not.toContain("hero");
  });

  test("a style's text_align options in a bare value, as before", () => {
    expect(labelsAt("define style.card {\n  text_align = ce|\n}\n")).toContain("center");
  });
});

describe("a define value's interpolation braces offer code help, not whole-value help (I-3276)", () => {
  const BRACES = [
    ["story text", "@`{%|}`"],
    ["a backtick string", "`{%|}`"],
  ] as const;

  test.each(BRACES)("variable names in %s braces", (_what, value) => {
    expect(labelsAt(`${VARIABLES}define style.card {\n  margin = ${value.replace("%", "ra")}\n}\n`)).toContain("radius");
  });

  test.each(BRACES)("number forms in %s braces", (_what, value) => {
    expect(labelsAt(spin(value.replace("%", "Inf")))).toContain("Infinity");
  });

  test.each(BRACES)("no text_align options in %s braces", (_what, value) => {
    expect(labelsAt(`define style.card {\n  text_align = ${value.replace("%", "ce")}\n}\n`)).not.toContain("center");
  });

  test.each(BRACES)("no image names in %s braces", (_what, value) => {
    expect(labelsAt(`define image.hero {\n}\n\ndefine style.card {\n  image = ${value.replace("%", "he")}\n}\n`)).not.toContain("hero");
  });

  test.each([
    ["story text braces at the line end", "@`{ra|"],
    ["story text braces before a stray )", "@`{ra|)`"],
    ["story text braces before a stray ]", "@`{ra|]`"],
    ["backtick string braces before a stray )", "`{ra|)`"],
    ["backtick string braces before a stray ]", "`{ra|]`"],
  ])("variable names in unclosed %s", (_where, value) => {
    expect(labelsAt(`${VARIABLES}define style.card {\n  margin = ${value}\n}\n`)).toContain("radius");
  });

  test("number forms in unclosed story text braces at the line end", () => {
    expect(labelsAt(spin("@`{Inf|"))).toContain("Infinity");
  });

  test("no text_align options in a backtick string's text", () => {
    expect(labelsAt("define style.card {\n  text_align = `ce|`\n}\n")).not.toContain("center");
  });
});

describe("a directive opened in story text completes as on a story line (I-3276)", () => {
  test.each([
    ["[[", "show"],
    ["((", "play"],
  ])("%s with no closer yet", (opener, label) => {
    const line = complete(`scene start\n  ${opener}@0\nend\n`, { program: compileProject(`scene start\n  ${opener}\nend\n`) }).labels;
    expect(line).toContain(label);
    const literal = complete(`store s = @\`${opener}@0\`\n`, { program: compileProject(`store s = @\`${opener}\`\n`) }).labels;
    expect(literal).toContain(label);
  });
});
