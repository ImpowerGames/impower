import { describe, expect, test, vi } from "vitest";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import typewriterEffects from "../../src/compiler/validators/statement/typewriterEffects.diagnostics";
import { reportText } from "../reportText";
import { compileTyped } from "./compiledTypes";
import { inScene, livingSession, STRICT, withoutUnused, written } from "./typeReports";
import { compilerOf, lines, MAIN, OTHER } from "./undeclaredPropertyReports";

vi.setConfig({ testTimeout: 60000 });

const MODES = [
  ["the default mode", ""],
  ["strict", STRICT],
] as const;

const HELD = lines('store held_text = "nope"', 'const FIXED = "nope"', "function give(): any", '  return "nope"', "end");

const effect = (name: string) => lines(`define texteffect.${name} {`, "  keyframes {", '    { rotate = "-6deg" }', '    { rotate = "6deg" }', "  }", "}");

const { "typewriter-effect": UNKNOWN, "unnamed-typewriter-effect": UNNAMED } = typewriterEffects;

const toldIn = async (text: string) => {
  const { program } = await compileTyped(compilerOf({ [MAIN]: text }), MAIN);
  return withoutUnused(program.diagnostics?.[MAIN]).map((diagnostic) => ({ at: written(text, diagnostic), code: diagnostic.code, severity: diagnostic.severity, text: reportText(diagnostic) }));
};

const made = (table: string, mode = "") => mode + HELD + inScene(`& local _made = new typewriter(${table})`, "Made.");

const defined = (value: string, mode = "") => mode + HELD + lines("define typewriter.mine {", `  ${value}`, "}") + inScene("Made.");

describe.each(MODES)("the effects in the table given to new typewriter, in %s (I-4904)", (_, mode) => {
  test.each([
    ['tilde_effect = "nope"', '"nope"'],
    ['colon_effect = "nope"', '"nope"'],
    ["tilde_effect = 'nope'", "'nope'"],
    ['tilde_effect = "$nope"', '"$nope"'],
    ['tilde_effect = "Wavy"', '"Wavy"'],
    [`tilde_effect = "'wavy'"`, `"'wavy'"`],
    ['tilde_effect = "é"', '"é"'],
    [String.raw`tilde_effect = "no\112e"`, String.raw`"no\112e"`],
    [String.raw`tilde_effect = "no\"pe"`, String.raw`"no\"pe"`],
    ['tilde_effect = ""', '""'],
    ['colon_effect = ""', '""'],
  ])("%s has the report of a define", async (value, at) => {
    const inTable = await toldIn(made(`{ ${value} }`, mode));
    expect(inTable).toMatchObject([{ at, code: (at === '""' ? UNNAMED : UNKNOWN).code, severity: DiagnosticSeverity.Error }]);
    expect(await toldIn(defined(value, mode))).toEqual(inTable);
  });

  test.each(['tilde_effect = "wavy"', String.raw`tilde_effect = "wav\121"`, 'colon_effect = "shaky"', "tilde_effect = false", "tilde_effect = 5", "tilde_effect = true"])("%s is told as in a define", async (value) => {
    const inTable = await toldIn(made(`{ ${value} }`, mode));
    expect(inTable).toEqual(await toldIn(defined(value, mode)));
    expect(inTable.filter(({ code }) => code === UNKNOWN.code || code === UNNAMED.code)).toEqual([]);
  });

  test.each([
    "{ tilde_effect = held_text }",
    "{ tilde_effect = FIXED }",
    "{ tilde_effect = give() }",
    "{ tilde_effect = nil }",
    '{ [held_text] = "nope" }',
    '{ tilde_effect = held_text .. "y" }',
    '{ tilde_effect = if held_text == "a" then "nope" else "wavy" }',
    "{ tilde_effect = `{held_text}` }",
    "{}",
  ])("%s is right or not known", async (table) => {
    expect(await toldIn(made(table, mode))).toEqual([]);
  });
});

test("both effects of one table are told", async () => {
  expect((await toldIn(made('{ tilde_effect = "one", colon_effect = "two" }'))).map(({ at }) => at)).toEqual(['"one"', '"two"']);
});

test.each([
  ["without parentheses", inScene('& local _made = new typewriter { tilde_effect = "nope" }', "Made.")],
  ["a value in parentheses", inScene('& local _made = new typewriter { tilde_effect = ("nope") }', "Made.")],
  ["a key in brackets", inScene('& local _made = new typewriter { ["tilde_effect"] = "nope" }', "Made.")],
  ["a definition of the kind", lines("define typewriter.mine {", '  tilde_effect = "wavy"', "}") + inScene('& local _made = new typewriter.mine { tilde_effect = "nope" }', "Made.")],
  ["a local that holds the kind", inScene("& local kind = typewriter", '& local _made = new kind { tilde_effect = "nope" }', "Made.")],
  ["a function", lines("function _make()", '  return new typewriter { tilde_effect = "nope" }', "end") + inScene("Made.")],
  ["a store's starting value", lines('store _made = new typewriter { tilde_effect = "nope" }') + inScene("Made.")],
  ["a story line", inScene('Made {(new typewriter { tilde_effect = "nope" }).tilde_effect}.')],
  ["a table over several lines", inScene("& local _made = new typewriter {", '    colon_effect = "wavy",', '    tilde_effect = "nope",', "  }", "Made.")],
])("in %s", async (_, text) => {
  expect(await toldIn(text)).toMatchObject([{ at: '"nope"', code: UNKNOWN.code }]);
});

test("a local that nothing assigns counts as its text", async () => {
  const use = "& local _made = new typewriter { tilde_effect = s }";
  expect(await toldIn(inScene('& local s = "nope"', use, "Made."))).toMatchObject([{ at: "s", code: UNKNOWN.code }]);
  expect(await toldIn(inScene('& local s = "wavy"', use, "Made."))).toEqual([]);
  expect(await toldIn(inScene('& local s = "nope"', '& s = "wavy"', use, "Made."))).toEqual([]);
});

test("nothing for a table with a name, a kind of the author's own, and a file without type checks", async () => {
  expect(await toldIn(inScene('& local given = { tilde_effect = "nope" }', "& local _made = new typewriter(given)", "Made."))).toEqual([]);
  expect(await toldIn(lines("define item {", '  tilde_effect = "x"', "}") + inScene('& local _made = new item { tilde_effect = "nope" }', "Made."))).toEqual([]);
  expect(await toldIn(lines("---", "typecheck: nocheck", "---") + made('{ tilde_effect = "nope" }'))).toEqual([]);
});

test.each([
  ["the same file", MAIN],
  ["another file", OTHER],
])("a texteffect that is added, renamed or removed in %s renews the report", async (_, uri) => {
  const use = inScene('& local _made = new typewriter { tilde_effect = "wobble" }', "Made.");
  const start = "store _other = 1\n";
  const session = livingSession(uri === MAIN ? { [MAIN]: start + use } : { [MAIN]: use, [OTHER]: start });
  const refused = [expect.stringContaining('"wobble"')];
  expect((await session.step()).found).toEqual(refused);
  session.edit(uri, start, start + effect("wobble"));
  expect((await session.step()).found).toEqual([]);
  session.edit(uri, "texteffect.wobble", "texteffect.wobbly");
  expect((await session.step()).found).toEqual(refused);
  session.edit(uri, "texteffect.wobbly", "texteffect.wobble");
  expect((await session.step()).found).toEqual([]);
  session.edit(uri, effect("wobble"), "");
  expect((await session.step()).found).toEqual(refused);
  session.edit(MAIN, '"wobble"', '"wavy"');
  expect((await session.step()).found).toEqual([]);
});
