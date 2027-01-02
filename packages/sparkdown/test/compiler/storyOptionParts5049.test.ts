import { describe, expect, test } from "vitest";
import {
  compileScript,
  placedErrorsOf,
  placedProblemsOf,
  placeOf,
  recordedScript,
  storyBeats,
  type RecordingContext,
} from "../program/programHarness";
import { programListing } from "../programListing";
import { coded } from "../reportText";

const text = (...lines: string[]) => lines.join("\n") + "\n";
const scene = (...body: string[]) => text("scene start", ...body.map((line) => `  ${line}`), "end");

const play = (source: string, context: RecordingContext) => {
  const { beats, errors } = storyBeats(recordedScript(source, context));
  return { beats: beats.map(({ text, tags }) => [text.trim(), ...tags]), errors };
};
const plays = (...beats: string[][]) => ({ beats, errors: [] });

describe("a statement in an option that holds a divert target stores it (I-4319)", () => {
  const AFTER = ["After.", "label done", "Done."];
  const inBraces = (arm: string) => `Shown {cycle | ${arm} | "b" end}.`;
  const SHOW = text('function show(x)', '  return "x"', "end");

  const STORES: [name: string, arm: string, shown: string][] = [
    ["a local", "local d = -> done", "Shown ."],
    ["a local before a value that reads it", "local d = -> done tostring(d)", "Shown function: start.done."],
    ["a call's argument", "show(-> done)", "Shown x."],
    ["a table", 'local t = {-> done} "t"', "Shown t."],
  ];

  test.for(STORES)("in braces, %s", ([, arm, shown], context) => {
    expect(play(SHOW + scene(inBraces(arm), ...AFTER), context)).toEqual(plays([shown], ["After."], ["Done."]));
  });

  test.for([
    ["a target", "local d=->done"],
    ["a number", "local d=1"],
  ])("in braces, a local whose line has no space before the next `|`, %s", ([, arm], context) => {
    const source = scene(`Shown {cycle|${arm}|"b" end}.`, ...AFTER);
    expect(placedProblemsOf(compileScript(source).program)).toEqual([]);
    expect(play(source, context)).toEqual(plays(["Shown ."], ["After."], ["Done."]));
  });

  test("in braces, an assignment gives the variable the target", (context) => {
    const source = "store d = nil\n" + scene(inBraces("d = -> done"), "After {d ~= nil}.", "label done", "Done.");
    expect(play(source, context)).toEqual(plays(["Shown ."], ["After true."], ["Done."]));
  });

  const LINES: [name: string, lines: string[]][] = [
    ["a local", ["| local d = -> done", "  In."]],
    ["a marked local", ["| & local d = -> done", "  In."]],
    ["a statement inside an `if`", ["| if true then", "    & local d = -> done", "    In.", "  end"]],
  ];

  test.for(LINES)("on its own lines, %s", ([, lines], context) => {
    expect(play(scene("cycle", ...lines, "| b", "end", ...AFTER), context)).toEqual(plays(["In."], ["After."], ["Done."]));
  });

  test("in braces, an option that is only the target jumps", (context) => {
    expect(play(scene(inBraces("-> done"), ...AFTER), context)).toEqual(plays(["Shown Done."]));
  });

  test.for(["-> done", "& -> done"])("on its own line, an option that is only `%s` jumps", (arm, context) => {
    expect(play(scene("cycle", `| ${arm}`, "| b", "end", ...AFTER), context)).toEqual(plays(["Done."]));
  });
});

describe("a definition where a story cannot hold one reports only its place (I-4051)", () => {
  const DEFINITIONS: [keyword: string, lines: string[]][] = [
    ["layout", ["layout hud {", '  text "Hi"', "}"]],
    ["component", ["component card {", '  text "Hi"', "}"]],
    ["define", ['define style.hero { color = "red" }']],
  ];
  const DECLARED: Record<string, string> = { layout: "layout", component: "component", define: "style" };
  const HEADS: [head: string, key: string][] = [
    ["queue", ""],
    ["cycle", ""],
    ["match 1", "1 => "],
  ];
  const CASES = HEADS.flatMap(([head, key]) => DEFINITIONS.map(([keyword, lines]) => ({ head, key, keyword, lines })));
  const inFlow = (keyword: string) => coded("definition-inside-flow", { keyword });

  test.for(CASES)("a $keyword in an option of `$head`", ({ head, key, keyword, lines }) => {
    const other = key && "other => ";
    const source = scene(head, `| ${key}A.`, ...lines.map((line) => `  ${line}`), `| ${other}B.`, "end", "Go.");
    expect(placedErrorsOf(compileScript(source).program)).toEqual([[placeOf(3, 4, lines[0]!), inFlow(keyword)]]);
  });

  test.for(DEFINITIONS)("a %s in an option of an alternator outside a scene", ([keyword, lines]) => {
    const source = text("queue", "  | A.", ...lines.map((line) => `    ${line}`), "  | B.", "end", "scene start", "  Go.", "end");
    expect(placedErrorsOf(compileScript(source).program)).toEqual([
      [placeOf(0, 0, "queue"), coded("top-level-statement")],
      [
        placeOf(2, lines[0]!.indexOf(DECLARED[keyword]!) + 4, DECLARED[keyword]!),
        coded("declaration-inside-block", { block: "queue", declaration: DECLARED[keyword]! }),
      ],
    ]);
  });

  test("a define in an option in braces", () => {
    const define = "define bar { size = 1 }";
    expect(placedErrorsOf(compileScript(scene(`Shown {cycle | ${define} | 2 end}.`)).program)).toEqual([
      [placeOf(1, 17, define), inFlow("define")],
    ]);
  });

  test.for(DEFINITIONS)("a %s behind `&` in a scene", ([keyword, [first, ...rest]]) => {
    expect(placedErrorsOf(compileScript(scene(`& ${first}`, ...rest, "Go.")).program)).toEqual([
      [placeOf(1, 4, first!), inFlow(keyword)],
    ]);
  });

  test("a define behind `&` at the end of a scene and of an option", () => {
    const define = "define bar { size = 1 }";
    expect(placedErrorsOf(compileScript(scene(`& ${define}`)).program)).toEqual([[placeOf(1, 4, define), inFlow("define")]]);
    expect(placedErrorsOf(compileScript(scene("cycle", `| & ${define}`, "| B.", "end")).program)).toEqual([
      [placeOf(2, 6, define), inFlow("define")],
    ]);
  });

  test("a define behind `&` outside a scene defines its name", (context) => {
    const source = "& define bar { size = 1 }\n" + scene("Go {bar.size}.");
    expect(placedProblemsOf(compileScript(source).program)).toEqual([]);
    expect(play(source, context)).toEqual(plays(["Go 1."]));
  });

  test("a broken statement in the same option is still reported", () => {
    const { program } = compileScript(scene("queue", "| A.", "  define bar { size = 1 }", "  & local a = )", "| B.", "end"));
    expect(placedErrorsOf(program)).toEqual([
      [placeOf(4, 16, ")"), "Expected identifier when parsing expression, got ')'"],
      [placeOf(3, 4, "define bar { size = 1 }"), inFlow("define")],
    ]);
  });
});

describe("an interpolation in an option written on one line shows its value (I-4371)", () => {
  const F = text("store x = 5", "function f()", '  return "F"', "end");
  const ARMS: [arm: string, shown: string[]][] = [
    ["{1 + 1}", ["2"]],
    ["a {x} c", ["a 5 c"]],
    ["{x}{x + 1} c", ["56 c"]],
    ["{{f}}", ["F"]],
    ["*a {x}* c", ["a 5 c"]],
    ['{if x == 5 then "y" else "n"}', ["y"]],
    ["{cycle | 1 | 2 end} c", ["1 c"]],
    ["{x} # tag", ["5", "tag"]],
  ];

  test.for(ARMS)("glued into a line, `%s`", ([arm, [shown, ...tags]], context) => {
    const source = F + scene(`x .. queue|${arm}|b .. z`, "Z.");
    expect(placedErrorsOf(compileScript(source).program)).toEqual([]);
    expect(play(source, context)).toEqual(plays([`x ${shown} z`, ...tags], ["Z."]));
  });

  test.for(ARMS)("after the keyword, `%s`, as on a line of its own", ([arm, shown], context) => {
    const played = play(F + scene(`queue | ${arm} | b end`, "Z."), context);
    expect(played).toEqual(plays(shown, ["Z."]));
    expect(played).toEqual(play(F + scene("queue", `| ${arm}`, "| b", "end", "Z."), context));
  });

  test("before a divert", (context) => {
    const source = F + scene("x .. queue|go {x} -> c|b .. z") + text("scene c", "  C.", "end");
    expect(play(source, context)).toEqual(plays(["x go 5 C."]));
  });

  test("a mistake in it is reported", () => {
    const { program } = compileScript(scene("x .. queue|{1 +}|b .. z"));
    expect(placedErrorsOf(program)).toEqual([[placeOf(1, 17, "}"), "Expected identifier when parsing expression, got '}'"]]);
  });

  test.for(["((play chime))", "[[show cave]]", "*bold*"])("story text `%s` in it is written once, as on a story line", (written) => {
    const runs = (body: string) =>
      programListing(compileScript(scene(body)).program.chunks!).flatMap((line) => JSON.stringify(line).match(/Run (?:directive|tag)/g) ?? []);
    const value = "{@`" + written + "`}";
    const onALine = runs(`x ${value} z`);
    expect(onALine.length).toBeGreaterThan(0);
    expect(runs(`x .. queue|${value}|b .. z`)).toEqual(onALine);
    expect(runs(`queue | ${value} | b end`)).toEqual(onALine);
  });

  test("a value's marks stay text, as on a story line", () => {
    const listing = JSON.stringify(programListing(compileScript(F + scene("x .. queue|a {x} c|b .. z")).program.chunks!));
    expect(listing).toContain('"Text \\"a \\"","Run valueOpen","GetVar x","Out","Run valueClose","Text \\" c\\""');
  });
});

describe("a tag after the divert of an option on its own lines is kept (I-4706)", () => {
  const withC = (...body: string[]) =>
    scene(...body) + text("scene c", "  C.", "end", "scene t", "  T.", "  ->->", "end");
  const block = (...arm: string[]) => withC("queue", ...arm, "| b", "end");

  const KEPT: [name: string, source: string, beats: string[][]][] = [
    ["a divert", block("| -> c # tag"), [["C.", "tag"]]],
    ["two tags", block("| -> c # tag # two"), [["C.", "tag", "two"]]],
    ["a divert below the option's text", block("| A.", "  -> c # tag"), [["A."], ["C.", "tag"]]],
    ["a divert at the end of the option's text", block("| go -> c # tag"), [["go C.", "tag"]]],
    ["a tunnel and a divert", block("| -> t -> c # tag"), [["T.", "tag"], ["C."]]],
    ["an option of a `match`", withC("match 1", "| 1 => -> c # tag", "| other => b", "end"), [["C.", "tag"]]],
    ["no tag", block("| -> c"), [["C."]]],
    ["the form on one line", withC("queue | -> c # tag | b end"), [["C.", "tag"]]],
  ];

  test.for(KEPT)("%s", ([, source, beats], context) => {
    expect(play(source, context)).toEqual(plays(...beats));
  });

  test.for(["-> c # tag", "go -> c # tag"])("the line `%s` outside an alternator plays without the tag", (line, context) => {
    expect(play(withC(line), context)).toEqual(plays([line.startsWith("go") ? "go C." : "C."]));
  });
});

describe("a loop in an option in braces prints no line break (I-4283)", () => {
  const LOOPS: [arm: string, shown: string][] = [
    ["local n = 0 while n < 2 do n = n + 1 end n", "2"],
    ["local s = 0 for i = 1, 2 do s = s + i end s", "3"],
    ["local s = 0 for _, v in {1, 2} do s = s + v end s", "3"],
    ["local n = 0 repeat n = n + 1 until n == 2 n", "2"],
    ["local n = 0 if true then while n < 2 do n = n + 1 end end n", "2"],
    ["local n = 0 while false do n = 1 end n", "0"],
    ["local n = 0 do n = 2 end n", "2"],
    ["cycle | local n = 0 while n < 2 do n = n + 1 end n | 3 end", "2"],
  ];

  test.for(LOOPS)("`%s`", ([arm, shown], context) => {
    expect(play(scene(`Shown {cycle | ${arm} | "b" end}.`), context)).toEqual(plays([`Shown ${shown}.`]));
  });

  const WHILE = LOOPS[0]![0];

  test.for([
    ["a call's argument", `{tostring(cycle | ${WHILE} | "b" end)}`, "2"],
    ["a joined value", `{"v" .. cycle | ${WHILE} | "b" end}`, "v2"],
    ["an option's local", `{cycle | local v = cycle | ${WHILE} | 3 end v | "b" end}`, "2"],
  ] as const)("in an alternator that is %s", ([, value, shown], context) => {
    expect(play(scene(`Shown ${value}.`), context)).toEqual(plays([`Shown ${shown}.`]));
  });

  test("in an alternator that gives a local its value between two joined lines", (context) => {
    expect(play(scene("A ..", `& local v = cycle | ${WHILE} | "b" end`, ".. {v}."), context)).toEqual(plays(["A 2."]));
  });

  const STORY_LOOPS: [name: string, lines: string[]][] = [
    ["while", ["while n < 2 do", "  & n = n + 1", "end"]],
    ["for", ["for i = 1, 2 do", "  & n = n + i", "end"]],
    ["for in", ["for _, v in {1, 2} do", "  & n = n + v", "end"]],
    ["repeat", ["repeat", "  & n = n + 1", "until n > 1"]],
  ];
  const lineBreaks = (source: string) =>
    programListing(compileScript(source).program.chunks!).flatMap((line) => JSON.stringify(line).match(/Newline/g) ?? []).length;

  test.for(STORY_LOOPS)("a story's own `%s` keeps its line break, after such an option too", ([, lines]) => {
    const story = "store n = 0\n" + scene(...lines, "Z.");
    const option = `Shown {cycle | ${WHILE} | "b" end}.`;
    expect(lineBreaks(story)).toBe(1);
    expect(lineBreaks("store n = 0\n" + scene(option, ...lines, "Z."))).toBe(1);
  });
});
