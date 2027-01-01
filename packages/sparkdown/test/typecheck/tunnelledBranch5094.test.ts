import { describe, expect, test } from "vitest";
import { undeclaredKey } from "../missingNames";
import { inScene, livingSession, reports, STRICT } from "./typeReports";
import { lines, MAIN } from "./undeclaredPropertyReports";

const LIMIT = 240_000;
const MODES = { "the default mode": "", strict: STRICT };

const KINDS = lines(
  "define hero {",
  "  power = 1",
  "}",
  "define hero.ann {}",
  "define foe {",
  "  size = 1",
  "  go()",
  "  end",
  "}",
  "define foe.rat {}",
  "store kept: any = nil",
  "store target: any = nil",
  "function keep(f)",
  "  kept = f",
  "  return 1",
  "end",
);
const DECLARED = "& local v = hero.ann";
const ASSIGNS = "& v = foe.rat";
const READS = "There {v.size}.";
const MISSPELT = "There {v.powr}.";
const TUNNEL = "-> two ->";

const indented = (body: readonly string[]) => body.map((line) => `  ${line}`);
const branch = (header: string, ...body: string[]) => [`branch ${header}`, ...indented(body), "end"];
const two = (...body: string[]) => branch("two", ...body, "->->");
const script = (body: readonly string[], ...branches: string[][]) => inScene(DECLARED, ...body, "done", ...branches.flat());

const powr = `powr: ${undeclaredKey("powr", "ann", "power")}`;
const powrOfKind = `powr: ${undeclaredKey("powr", "hero", "power")}`;
const size = `size: ${undeclaredKey("size", "ann")}`;

const undeclared = (found: readonly string[]) => found.filter((report) => report.includes("undeclared-key"));

const WAYS: Record<string, string> = {
  "a tunnel": script([TUNNEL, READS], two(ASSIGNS)),
  "a tunnel to `scene.branch`": script(["-> start.two ->", READS], two(ASSIGNS)),
  "a tunnel to `.branch`": script(["-> .two ->", READS], two(ASSIGNS)),
  "a tunnel that loads": script(["-> load two ->", READS], two(ASSIGNS)),
  "a tunnel at the end of a text line": script([`Hello. ${TUNNEL}`, READS], two(ASSIGNS)),
  "a tunnel on an option": script(["choose", `  * Ask ${TUNNEL}`, `    ${READS}`, "end", READS], two(ASSIGNS)),
  "a tunnel in an option": script(["choose", "  * Ask", `    ${TUNNEL}`, `    ${READS}`, "  * Wait", "end", READS], two(ASSIGNS)),
  "a tunnel in an `if`": script(["if kept then", `  ${TUNNEL}`, `  ${READS}`, "end", READS], two(ASSIGNS)),
  "a tunnel in a loop": script(["while kept do", `  ${TUNNEL}`, `  ${READS}`, "end", READS], two(ASSIGNS)),
  "a tunnel in an arm": script(["cycle", "  |", "    & v = hero.ann", `    ${TUNNEL}`, "  |", "    Hi.", "end", READS], two(ASSIGNS)),
  "a tunnel on an arm's own line": script(["cycle", `  | ${TUNNEL}`, "  | Hi.", "end", READS], two(ASSIGNS)),
  "the first of two tunnels in a row": script(["-> two -> three ->", READS], two(ASSIGNS), branch("three", "->->")),
  "the second of two tunnels in a row": script(["-> three -> two ->", READS], two(ASSIGNS), branch("three", "->->")),
  "the first of two tunnels in a row, in what the second is given": script(["-> two -> three(v.size) ->"], two(ASSIGNS), branch("three(x)", "->->")),
  "a tunnel before a divert, in what the divert is given": script(["-> two -> three(v.size)"], two(ASSIGNS), branch("three(x)", "done")),
  "a tunnel through another branch": script(["-> three ->", READS], two(ASSIGNS), branch("three", TUNNEL, "->->")),
  "a tunnel to a branch that goes on to another": script(["-> three ->", READS], two(ASSIGNS), branch("three", "-> two")),
  "a tunnel to a branch with an option that goes on to another": script(["-> three ->", READS], two(ASSIGNS), branch("three", "choose", "  * Go -> two", "end")),
  "a tunnel to a branch with an arm that goes on to another": script(["-> three ->", READS], two(ASSIGNS), branch("three", "cycle", "  | -> two", "  | Hi.", "end", "->->")),
  "a tunnel to a label of a branch": script(["-> two.lab ->", READS], branch("two", "done", "label lab", ASSIGNS, "->->")),
  "a tunnel to a label of the scene": script(["-> lab ->", READS, "done", "label lab", ASSIGNS, "->->"]),
  "a tunnel to a target that a local holds": script(["& local t = -> two", "-> t ->", READS], two(ASSIGNS)),
  "a tunnel to a target that a store holds": script(["& target = -> start.two", "-> target ->", READS], two(ASSIGNS)),
  "a tunnel to a target that a branch is given": script(["-> three(-> two) ->", READS], two(ASSIGNS), branch("three(t)", "-> t ->", "->->")),
  "a divert back to a label above": script(["label lab", READS, "-> two"], branch("two", ASSIGNS, "-> lab")),
  "a divert back to a label below": script(["if kept then", "  -> two", "end", "label lab", READS], branch("two", ASSIGNS, "-> start.lab")),
  "a divert back to a label in a block": script(["if kept then", "  label lab", `  ${READS}`, "end", "-> two"], branch("two", ASSIGNS, "-> lab")),
  "a divert back through another branch": script(["label lab", READS, "-> two"], branch("two", ASSIGNS, "-> three"), branch("three", "-> lab")),
  "a divert back after a tunnel to another branch": script(["label lab", READS, "-> two"], branch("two", "-> three ->", "-> lab"), branch("three", ASSIGNS, "->->")),
  "a divert back through a branch after a tunnel of the scene": script(["label lab", READS, "-> three ->", DECLARED.replace("local ", ""), "-> two"], branch("two", "-> lab"), branch("three", ASSIGNS, "->->")),
  "a tunnel and the scene's own divert back": script(["label lab", READS, TUNNEL, "-> lab"], two(ASSIGNS)),
  "a tunnel and the scene's own divert over an assignment": script([TUNNEL, "if kept then", "  -> lab", "end", "& v = hero.ann", "label lab", READS], two(ASSIGNS)),
  "a return that goes on to a label": script([TUNNEL, "done", "label lab", READS], branch("two", ASSIGNS, "->-> lab")),
};

const FORMS: Record<string, readonly string[]> = {
  "an assignment to two names": ["& local a = 1", "& a, v = 2, foe.rat"],
  "an assignment in an `if`": ["if kept then", `  ${ASSIGNS}`, "end"],
  "an assignment in a loop": ["for i = 1, 2 do", `  ${ASSIGNS}`, "end"],
  "an assignment in an option": ["choose", "  * One", `    ${ASSIGNS}`, "  * Two", "end"],
  "an assignment in an arm": ["cycle", "  |", `    ${ASSIGNS}`, "  |", "    Hi.", "end"],
  "an assignment in an arm of a line": ["Hi {cycle | v = foe.rat | 2 end}."],
  "an assignment in an arm of script code": ["& local x = cycle | (function() v = foe.rat; return 1 end)() | 2 end"],
  "a function that is called where it is written": ["& (function() v = foe.rat end)()"],
  "a function": ["& local function f() v = foe.rat end", "& f()"],
  "a function in a line's braces": ["Hi {keep(function() v = foe.rat end)}."],
  "a definition's function": ["& local g = function()", "  define foe.big {", "    go()", "      v = foe.rat", "    end", "  }", "  foe.big:go()", "end", "& g()"],
  "a value of a definition": ["& local g = function()", "  define foe.big {", "    declare turned: any = cycle | v = foe.rat | 2 end", "  }", "end", "& g()"],
};

const READINGS: Record<string, readonly string[]> = {
  "a line": [READS],
  "script code": ["& kept = v.size"],
  "a function": ["& local f = function() return v.size end", "There {f()}."],
  "a definition's function": ["& local g = function()", "  define foe.big {", "    go()", "      return v.size", "    end", "  }", "  foe.big:go()", "end", "& g()"],
  "an annotated property of a definition": ["& local g = function()", "  define foe.big {", "    declare turned: any = v.size", "  }", "end", "& g()"],
  "an arm of a line": ["There {cycle | v.size | 2 end}."],
  "the subject of an alternator in script code": ["& local x = (plural(v.size)|one=>1|other=>2)"],
  "an arm": ["cycle", "  |", `    ${READS}`, "  |", "    & kept = v.size", "end"],
  "an option": ["choose", "  * Go {v.size}", "    & kept = v.size", "end"],
};

describe.each(Object.entries(MODES))("a local of a scene that a branch assigns, in %s (I-5094)", { timeout: LIMIT }, (_mode, head) => {
  const found = async (text: string, files?: Record<string, string>) => undeclared(await reports(head + KINDS + text, files));

  test.each(Object.entries(WAYS))("is not held to its earlier type after %s", async (_way, text) => {
    expect(await found(text)).toEqual([]);
  });

  test.each(Object.entries(FORMS))("is not held to its earlier type after a branch with %s", async (_form, body) => {
    expect(await found(script([TUNNEL, READS], two(...body)))).toEqual([]);
  });

  test.each(Object.entries(READINGS))("is not held to its earlier type in %s below the tunnel", async (_reading, body) => {
    expect(await found(script([TUNNEL, ...body], two(ASSIGNS)))).toEqual([]);
  });

  test("is not held to a later assignment while a function that a branch made may still run", async () => {
    const kept = two("& keep(function() v = foe.rat end)");
    expect(await found(script([TUNNEL, "& v = hero.ann", "& kept()", READS], kept))).toEqual([]);
    expect(await found(script(["while kept do", `  ${READS}`, `  ${TUNNEL}`, "end"], kept))).toEqual([]);
  });

  test.each([
    ["the scene tunnels to a branch", ["& h = hero.ann", TUNNEL, "There {h.size}.", "->->"], []],
    ["a branch tunnels to another", ["-> three ->", "->->"], branch("three", "& h = hero.ann", TUNNEL, "There {h.size}.", "->->")],
    ["a divert goes to a label of a branch", ["& h = foe.rat", "-> go.three.lab"], branch("three", "& h = hero.ann", "label lab", "There {h.size}.", "done")],
    ["a branch calls a function that another made", ["-> four ->", "-> three ->", "->->"], [...branch("three", "& h = hero.ann", "& kept()", "There {h.size}.", "->->"), ...branch("four", "& keep(function() h = foe.rat end)", "->->")]],
  ])("is not held to its earlier type as a parameter, where %s", async (_way, body, branches) => {
    const go = lines("scene go(h)", ...indented([...body, ...two("& h = foe.rat"), ...branches]), "end");
    expect(await found(inScene("-> go(hero.ann) ->", "done") + go)).toEqual([]);
  });

  test("of two locals with one name, is the one above the branch", async () => {
    expect(await found(script(["& local v = hero.ann", TUNNEL, READS], two(ASSIGNS)))).toEqual([]);
    expect(await found(inScene("& local v = 1", ...two(ASSIGNS), DECLARED, TUNNEL, MISSPELT, "done"))).toEqual([powr]);
    expect(await found(script(["if kept then", `  ${DECLARED}`, `  ${TUNNEL}`, `  ${MISSPELT}`, "end", READS], two(ASSIGNS)))).toEqual([powr]);
  });

  test.each<[string, string, string[]]>([
    ["no branch assigns", script([TUNNEL, MISSPELT], two("& kept = 1")), [powr]],
    ["a branch only reads", script([TUNNEL, MISSPELT], two("& kept = v.power")), [powr]],
    ["a branch changes a field of", script([TUNNEL, MISSPELT], two("& v.power = 2")), [powr]],
    ["only another branch assigns", script([TUNNEL, MISSPELT, "-> three ->"], two("& kept = 1"), branch("three", ASSIGNS, "->->")), [powr]],
    ["has a written type", inScene("& local v: hero = hero.ann", TUNNEL, MISSPELT, "done", ...two("& v = hero.ann")), [powrOfKind]],
    ["has the name of a branch's own local", script([TUNNEL, MISSPELT], two("& local v = 1", ASSIGNS)), [powr]],
    ["has the name of a branch's parameter", script(["-> two(1) ->", MISSPELT], branch("two(v)", ASSIGNS, "->->")), [powr]],
    ["is read above the tunnel", script([MISSPELT, TUNNEL, READS], two(ASSIGNS)), [powr]],
    ["is given to the tunnel", script(["-> two(v.powr) ->", READS], branch("two(x)", ASSIGNS, "->->")), [powr]],
    ["is assigned again below the tunnel", script([TUNNEL, "& v = hero.ann", MISSPELT], two(ASSIGNS)), [powr]],
    ["is read beside the tunnel", script(["if kept then", `  ${TUNNEL}`, "else", `  ${MISSPELT}`, "end"], two(ASSIGNS)), [powr]],
    ["a thread's own copy changes", script(["<- two", READS], branch("two", ASSIGNS, "done")), [size]],
    ["no branch assigns that `.branch` names", script(["-> .two ->", MISSPELT, "-> three ->"], two("& kept = 1"), branch("three", ASSIGNS, "->->")), [powr]],
    ["is assigned by a branch with the name of another scene's", script(["-> other.two ->", "-> other.two.lab ->", MISSPELT], branch("two", "done", "label lab", ASSIGNS, "->->")) + lines("scene other", ...indented(branch("two", "label lab", "->->")), "end"), [powr]],
    ["only the scene's own lines assign before a divert back", script(["label lab", MISSPELT, "& v = hero.ann", TUNNEL, "-> lab"], two("& kept = 1")), [powr]],
    ["stands below a label that no jump goes to", script(["label lab", MISSPELT, TUNNEL], two(ASSIGNS)), [powr]],
    ["a branch assigns that only another scene enters", script(["-> other ->", MISSPELT], two(ASSIGNS)) + lines("scene other", "  -> start.two ->", "  ->->", "end"), [powr]],
  ])("keeps the type of a local that %s", async (_what, text, expected) => {
    expect(await found(text)).toEqual(expected);
  });

  test("keeps its type after a tunnel to a scene of another file", async () => {
    const text = script(["-> other ->", MISSPELT], two(ASSIGNS));
    expect(await found(text, { "inmemory:///other.sd": lines("scene other", "  ->->", "end") })).toEqual([powr]);
    expect(await found(text, { "inmemory:///other.sd": lines("store other: any = nil") })).toEqual([]);
  });

  test("follows edits of the branch, of the tunnel and of another file", async () => {
    const other = "inmemory:///other.sd";
    const session = livingSession({ [MAIN]: head + KINDS + script([TUNNEL, MISSPELT], two("& kept = 1")), [other]: lines("store other: any = nil", "scene last", "  ->->", "end") });
    expect(undeclared((await session.step()).found)).toEqual([powr]);
    const steps: [uri: string, from: string, to: string, expected: string[]][] = [
      [MAIN, "& kept = 1", ASSIGNS, []],
      [MAIN, `${ASSIGNS}\n`, `& local v = 1\n    ${ASSIGNS}\n`, [powr]],
      [MAIN, `& local v = 1\n    ${ASSIGNS}\n`, `${ASSIGNS}\n`, []],
      [MAIN, TUNNEL, "<- two", [powr]],
      [MAIN, "<- two", "-> other ->", []],
      [other, lines("store other: any = nil", "scene last"), lines("scene other"), [powr]],
      [other, "scene other", "scene another", []],
    ];
    for (const [uri, from, to, expected] of steps) {
      session.edit(uri, from, to);
      expect(undeclared((await session.step()).found)).toEqual(expected);
    }
  });
});
