// @vitest-environment node
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler/classes/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/classes/SparkdownDocumentRegistry";
import { DEFAULT_OPTIONAL_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_OPTIONAL_DEFINITIONS";
import { DEFAULT_SCHEMA_DEFINITIONS } from "@impower/spark-engine/src/game/modules/DEFAULT_SCHEMA_DEFINITIONS";
import { describe, expect, test, vi } from "vitest";
import { getHover } from "../../src/utils/providers/getHover";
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

const hoverAt = async (source: string) => {
  const offset = source.indexOf("|");
  const text = source.replace("|", "");
  const documents = new SparkdownDocumentRegistry(["references"]);
  documents.set({ textDocument: { uri: MAIN, text, version: 1, languageId: "sparkdown" } });
  const document = documents.get(MAIN)!;
  const hover = await getHover(
    document,
    documents.tree(MAIN),
    documents.annotations(MAIN),
    compile(text),
    config,
    document.positionAt(offset),
  );
  return (hover?.contents as { value: string } | undefined)?.value ?? "";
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

describe("every string's code braces and text read alike in completion (I-3276)", () => {
  const card = (key: string, value: string) => `${VARIABLES}define image.hero {\n}\n\ndefine style.card {\n  ${key} = ${value}\n}\n`;

  test.each([
    ["a backtick string's double braces", "`{{ ra| }}`"],
    ["a backtick string's unclosed double braces", "`{{ ra|`"],
    ["a quoted string's braces", '"{ra|}"'],
    ["a literal after a leading quoted string", '"a" .. @`{ra|}`'],
    ["a backtick string after a leading quoted string", "'a' .. `{ra|}`"],
    ["an unclosed literal brace after a space", "@`{ |`"],
    ["an unclosed literal brace after an operator", "@`{1 + |`"],
  ])("variable names in %s", (_where, value) => {
    const labels = labelsAt(card("margin", value));
    expect(labels).toContain("radius");
    expect(labels).not.toContain("margin");
  });

  test.each([
    ["a backtick string's double braces", "`{{ Inf| }}`"],
    ["a literal's braces after a leading quoted string", '"a" .. @`{Inf|}`'],
    ["an unclosed literal brace after an operator", "@`{1 + Inf|`"],
  ])("number forms in %s", (_where, value) => {
    expect(labelsAt(spin(value))).toContain("Infinity");
  });

  test.each([
    ["a literal's text after a leading quoted string", '"a" .. @`ce|`'],
    ["a literal's braces after a leading quoted string", '"a" .. @`{ce|}`'],
    ["a backtick string's text after a leading quoted string", '"a" .. `ce|`'],
    ["a quoted string's braces", '"{ce|}"'],
    ["a later quoted string", '"a" .. "ce|"'],
  ])("no text_align options in %s", (_where, value) => {
    expect(labelsAt(card("text_align", value))).not.toContain("center");
  });

  test.each([
    ["a literal's text after a leading quoted string", '"a" .. @`he|`'],
    ["a literal's braces after a leading quoted string", '"a" .. @`{he|}`'],
  ])("no image names in %s", (_where, value) => {
    expect(labelsAt(card("image", value))).not.toContain("hero");
  });

  test.each([
    ["an open quoted value", '"ce|'],
    ["a closed quoted value", '"ce|"'],
  ])("text_align options in %s, as before", (_where, value) => {
    expect(labelsAt(card("text_align", value))).toContain("center");
  });

  test.each([
    ["a function", "function f()\n  local s = @`hello ret|`\nend\n", "return"],
    ["a function's quoted string", 'function f()\n  local s = "hello ret|"\nend\n', "return"],
    ["a function's if block", "function f()\n  if true then\n    local s = @`el|`\n  end\nend\n", "else"],
    ["a scene's if block", "scene start\n  if true then\n    local s = @`el|`\n  end\nend\n", "else"],
  ])("no keywords in story text in %s", (_where, source, keyword) => {
    expect(labelsAt(`${VARIABLES}${source}`)).not.toContain(keyword);
  });

  test("keywords in a scene's if block outside strings, as before", () => {
    expect(labelsAt(`${VARIABLES}scene start\n  if true then\n    Hi.\n  el|\nend\n`)).toContain("else");
  });
});

describe("a string counts until its closing delimiter, and whole-value help needs the whole value (I-3276)", () => {
  const HERO = "define image.hero {\n}\n\n";
  const style = (key: string, value: string) => `${VARIABLES}${HERO}define style.card {\n  ${key} = ${value}\n}\n`;
  const morph = (value: string) => `${VARIABLES}define morph.blink {\n  timing {\n    easing = ${value}\n  }\n}\n`;
  const avatar = (value: string) => `${VARIABLES}${HERO}define character.alice {\n  avatar = ${value}\n}\n`;
  const color = (value: string) => `${VARIABLES}define style.card {\n  __accent = "red"\n  color = ${value}\n}\n`;

  test.each([
    ["the first string of a compound value", '"ce|" .. "a"'],
    ["a single-quoted first string", "'ce|' .. 'a'"],
    ["a first string before a literal", '"ce|" .. @`a`'],
    ["a first string before an unfinished operand", '"ce|" .. '],
    ["a quoted string holding braces", '"ce|{radius}"'],
    ["the space after a closed first string", '"ce" |.. "a"'],
  ])("no text_align options in %s", (_where, value) => {
    expect(labelsAt(style("text_align", value))).not.toContain("center");
  });

  test("no image names in the first string of a compound value", () => {
    expect(labelsAt(style("image", '"he|" .. "a"'))).not.toContain("hero");
  });

  test.each([
    ["an unclosed literal's brace", "@`{ |"],
    ["an unclosed literal's brace after an operator", "@`{1 + |"],
    ["an unclosed backtick string's brace", "`{ |"],
    ["an unclosed backtick string's double brace", "`{{ |"],
    ["an unclosed quoted string's brace", '"{ |'],
    ["an unclosed quoted string's double brace", '"{{ |'],
    ["a literal brace after a closed string", '@`{"a" |.. radius}`'],
    ["a literal brace right after a closed string", '@`{"a"|}`'],
    ["the space after a closed literal", "@`hi` |.. radius"],
  ])("variable names, not property keys, in %s with spaces before the line end", (_where, value) => {
    const labels = labelsAt(style("margin", value));
    expect(labels).toContain("radius");
    expect(labels).not.toContain("text_align");
  });

  test("no property keys in an unclosed quoted value's text before a space", () => {
    expect(labelsAt(style("text_align", '"ce |'))).not.toContain("margin");
  });

  test.each([
    ["an unclosed literal's brace after an operator", "@`{1 + |"],
    ["the space after a closed literal", "@`hi` |+ 1"],
  ])("number forms in %s", (_where, value) => {
    expect(labelsAt(spin(value))).toContain("Infinity");
  });

  test.each([
    ["a quoted string's braces", '"{ra|}"'],
    ["a literal's braces after a leading quoted string", '"a" .. @`{ra|}`'],
  ])("variable names in a morph value's %s", (_where, value) => {
    expect(labelsAt(morph(value))).toContain("radius");
  });

  test("no easing options in the first string of a compound morph value", () => {
    expect(labelsAt(morph('"li|" .. "a"'))).not.toContain("linear");
  });

  test("no picture names in the first string of a compound avatar value", () => {
    expect(labelsAt(avatar('"he|" .. "a"'))).not.toContain("hero");
  });

  test("variable names, not quoted picture names, in an avatar's quoted braces", () => {
    const items = complete(avatar('"{he|}"').replace("|", "@0"), { program: compile(avatar('"{he}"')), config }).items;
    expect(items.map((item) => String(item.label))).toContain("radius");
    expect(items.some((item) => /^["']/.test(String(item.insertText ?? (item as any).textEdit?.newText ?? "")))).toBe(false);
  });

  test.each([
    ["the space between two strings", '"ce" |.. "a"'],
    ["the space after a variable before a string", 'radius |.. "a"'],
    ["a word after a variable", "radius .. ce|"],
  ])("variable names, not text_align options, in %s", (_where, value) => {
    const labels = labelsAt(style("text_align", value));
    expect(labels).toContain("radius");
    expect(labels).not.toContain("center");
  });

  test("picture names in a whole quoted avatar, as before", () => {
    expect(labelsAt(avatar('"he|"'))).toContain("hero");
  });

  test.each([
    ["a quoted string's braces", '"{var(__|)}"'],
    ["a literal after a leading quoted string", '"a" .. @`var(__|`'],
    ["the first string of a compound value", '"var(__|" .. "a"'],
  ])("no custom properties in %s", (_where, value) => {
    expect(labelsAt(color(value))).not.toContain("__accent");
  });

  test("custom properties in a whole quoted value, as before", () => {
    expect(labelsAt(color('"var(__|)"'))).toContain("__accent");
  });

  test.each([
    ["a function call's unclosed double-quoted argument", 'function f()\n  print "hello ra|\nend\n'],
    ["a function call's unclosed single-quoted argument", "function f()\n  print 'hello ra|\nend\n"],
    ["a scene call's unclosed quoted argument", 'scene start\n  & print "hello ra|\nend\n'],
  ])("no variable names in %s", (_where, source) => {
    expect(labelsAt(`${VARIABLES}${source}`)).not.toContain("radius");
  });

  test.each([
    ["a method call on a bare word", "ce|:upper()"],
    ["a function call argument", "f(ce|)"],
    ["an index expression", "t[ce|]"],
    ["a parenthesized string index", '("a")[|]'],
    ["a unary not expression", "not ce|"],
    ["a unary minus expression", "-ce|"],
    ["a type assertion", "ce| :: string"],
    ["a method name on a parenthesized string", '("a"):up|'],
    ["a method name on a variable", "radius:up|"],
  ])("no text_align options in %s", (_where, value) => {
    expect(labelsAt(style("text_align", value))).not.toContain("center");
  });

  test.each([
    ["a function call argument", "f(he|)"],
    ["a method call on an asset path", "image.he|:x()"],
  ])("no image names in %s", (_where, value) => {
    expect(labelsAt(style("image", value))).not.toContain("hero");
  });

  test.each([
    ["text_align with postfix method", style("text_align", '"ce|":upper()'), "center"],
    ["text_align with postfix index", style("text_align", '"ce|"[1]'), "center"],
    ["morph easing with postfix method", morph('"li|":upper()'), "linear"],
    ["color custom property with postfix method", color('"var(__|)":upper()'), "__accent"],
  ])("no whole-value help in %s", (_where, source, label) => {
    expect(labelsAt(source)).not.toContain(label);
  });

  test.each([
    ["a parenthesized call before concat", '("a"):upper() .. |'],
    ["a quoted string before concat", '"a" .. |'],
    ["a variable before concat", "radius .. |"],
  ])("variable names, not property keys, after %s with trailing space", (_where, value) => {
    const labels = labelsAt(style("text_align", value));
    expect(labels).toContain("radius");
    expect(labels).not.toContain("displayed");
  });

  test("no variable names or number forms in method-name positions", () => {
    expect(labelsAt(style("text_align", "radius:up|"))).not.toContain("radius");
    expect(labelsAt(style("text_align", '("a"):up|'))).not.toContain("radius");
    const spinLabels = labelsAt(`${VARIABLES}${spin("radius:le|")}`);
    expect(spinLabels).not.toContain("radius");
    expect(spinLabels).not.toContain("Infinity");
  });

  test("custom property hover skips braces, compound values and story text, and stays on whole quoted values", async () => {
    expect(await hoverAt(color('"var(__ac|cent)"'))).toContain("__accent");
    expect(await hoverAt(color('"{var(__ac|cent)}"'))).toBe("");
    expect(await hoverAt(color('"var(__ac|cent)" .. "a"'))).toBe("");
    expect(await hoverAt(color('"a" .. @`var(__ac|cent)`'))).not.toContain("__accent");
  });

  test("style value hover skips story text, braces and compound values, and stays on whole values", async () => {
    expect(await hoverAt(style("transition", '"lay|out"'))).toContain("`layout`");
    expect(await hoverAt(style("transition", "@`lay|out`"))).not.toContain("`layout`");
    expect(await hoverAt(style("transition", '"{lay|out}"'))).toBe("");
    expect(await hoverAt(style("transition", '"lay|out" .. "a"'))).toBe("");
    expect(await hoverAt(style("transition", "foo.lay|out"))).toBe("");
  });

  test("no whole-value help on a dotted table field access, while asset accessors still complete", () => {
    expect(labelsAt(style("text_align", "foo.ce|"))).not.toContain("center");
    expect(labelsAt(style("image", "image.he|"))).toContain("hero");
  });

  test("whitespace longer than 64 characters before a postfix token or at the end of an unfinished value", () => {
    const spaces = " ".repeat(70);
    expect(labelsAt(style("text_align", `"ce|"${spaces}:upper()`))).not.toContain("center");
    const trailing = labelsAt(style("text_align", `"a" .. ${spaces}|`));
    expect(trailing).toContain("radius");
    expect(trailing).not.toContain("displayed");
    expect(labelsAt(`${VARIABLES}define style.card {\n  text_align = "ce|"\n  (@hovered) {\n    opacity = "1"\n  }\n}\n`)).toContain("center");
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
