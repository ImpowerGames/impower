import { describe, expect, test } from "vitest";
import GRAMMAR_DEFINITION from "../../language/sparkdown.language-grammar.json";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import { parseSource } from "./grammarSnapshot";
import { compareEngines, treeScopeStackAt, vscodeScopeStacksPerChar } from "./scopeEquality";

const MAIN = "file:///proj/main.sd";

const CODES = ["character-named-none", "variant-named-none"];

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, name: "main", type: "script", ext: "sd", text, languageId: "sparkdown", version: 1 }] as never,
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program!;
};

const noneWarnings = (text: string) =>
  (compile(text).diagnostics?.[MAIN] ?? [])
    .filter((d) => CODES.includes(String(d.code)))
    .map((d) => ({
      code: d.code,
      severity: d.severity,
      line: d.range.start.line,
      text: text.split("\n")[d.range.start.line]!.slice(d.range.start.character, d.range.end.character),
    }));

const character = (name: string) => `define character.${name} {
  name = "BUNNY"
}
`;

const scene = (cue: string) => `${character("bunny")}
scene start
  ${cue}: Hello.
end
`;

describe("a character defined as `none` (#4822)", () => {
  const warning = (line: number) => ({
    code: "character-named-none",
    severity: DiagnosticSeverity.Warning,
    line,
    text: "none",
  });

  test("warns on the name, with no style in the project", () => {
    expect(noneWarnings(character("none"))).toEqual([warning(0)]);
  });

  test("warns when the define names a parent", () => {
    expect(noneWarnings(`${character("bunny")}${character("none as bunny")}`)).toEqual([warning(3)]);
  });

  test("warns once, at the define and not at an override", () => {
    expect(noneWarnings(`${character("none")}override character.none {\n  name = "NOBODY"\n}\n`)).toEqual([warning(0)]);
  });

  test.each(["nobody", "None", "none_other"])("does not warn on %s", (name) => {
    expect(noneWarnings(character(name))).toEqual([]);
  });

  test("does not warn on a define of another kind, or on a character shown as `none`", () => {
    expect(noneWarnings(`layout none {\n  text "Hi"\n}\n\ndefine style.none {\n  opacity = 1\n}\n`)).toEqual([]);
    expect(noneWarnings(`define character.nobody {\n  name = "none"\n}\n`)).toEqual([]);
  });
});

describe("a cue labelled `[none]` (#4822)", () => {
  test.each(["BUNNY [none]", "BUNNY [ none ]", "BUNNY (O.S.) [none]"])("warns on the word in %s", (cue) => {
    expect(noneWarnings(scene(cue))).toEqual([
      { code: "variant-named-none", severity: DiagnosticSeverity.Warning, line: 5, text: "none" },
    ]);
  });

  test.each(["BUNNY [shout]", "BUNNY [<]", "BUNNY [None]", "BUNNY"])("does not warn on %s", (cue) => {
    expect(noneWarnings(scene(cue))).toEqual([]);
  });
});

const NONE_SCOPE = "keyword.other.selector.none.sd";

const NAME_SCOPE = "string.unquoted.identifier.sd";

const styled = (selector: string) => `define style.box {
  (${selector}) {
    opacity = 1
  }
}
`;

const readings = async (selector: string, word: string) => {
  const source = styled(selector);
  const at = source.lastIndexOf(word, source.indexOf(") {"));
  const tree = parseSource(source);
  const perChar = await vscodeScopeStacksPerChar(source);
  const offsets = [...word].map((_, i) => at + i);
  const innermost = (stacks: string[][]) => [...new Set(stacks.map((stack) => stack.at(-1)))];
  const rules = GRAMMAR_DEFINITION.repository as Record<string, { tag?: string }>;
  return {
    tags: [...new Set(offsets.map((offset) => rules[tree.resolveInner(offset, 1).name]?.tag))],
    tree: innermost(offsets.map((offset) => treeScopeStackAt(tree, offset))),
    vscode: innermost(offsets.map((offset) => perChar[offset]!)),
    divergences: await compareEngines(source),
  };
};

const reads = (tag: string, scope: string) => ({ tags: [tag], tree: [scope], vscode: [scope], divergences: [] });

describe("`none` in the line tests reads as a keyword in both engines (#4822)", () => {
  test.each(["@speaker(none)", "@variant(none)", "@speaker( none )", "@speaker(bunny) @variant(none)", "@variant(none) >> name"])(
    "in %s",
    async (selector) => {
      expect(await readings(selector, "none")).toEqual(reads("keyword", NONE_SCOPE));
    },
  );

  test.each([
    ["@speaker(bunny)", "bunny"],
    ["@variant(shout)", "shout"],
    ["@showing(none)", "none"],
    ["@speaker(none_other)", "none_other"],
    ["@speaker((none))", "none"],
    ["@variant(none none)", "none"],
  ])("%s keeps a name's reading", async (selector, word) => {
    expect(await readings(selector, word)).toEqual(reads("string", NAME_SCOPE));
  });

  test.each(["#variant=none", "#speaker=none"])("%s is no keyword", async (selector) => {
    const { tags, tree, vscode, divergences } = await readings(selector, "none");
    expect(tags).not.toContain("keyword");
    expect([...tree, ...vscode]).not.toContain(NONE_SCOPE);
    expect(divergences).toEqual([]);
  });
});
