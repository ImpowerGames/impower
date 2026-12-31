import { CaseProgram } from "@impower/sparkdown/test/corpus/CaseProgram";
import { CorpusStory } from "@impower/sparkdown/test/corpus/CorpusStory";
import { compileScript, recordedScript, storyRun, type RecordingContext } from "@impower/sparkdown/test/program/programHarness";
import { beforeAll, describe, expect, test } from "vitest";
import { formatSource, formatTyped } from "./formatSource";

const PRELUDE = [
  "store n = 1",
  "store gold = 0",
  "store rich = true",
  "",
  "define character.GUIDE {",
  '  name = "Guide"',
  "}",
  "",
];

const WIDTHS = [2, 4];

const widened = (text: string, width: number): string => text.replace(/^(?: {2})+/gm, (blanks) => " ".repeat((blanks.length / 2) * width));

type Script = [name: string, written: string[], formatted: string[]];

const script = (lines: string[]) => `${[...PRELUDE, ...lines].join("\n")}\n`;

const expectLaidOut = (written: string[], formatted: string[]) => {
  for (const width of WIDTHS) {
    const result = widened(script(formatted), width);
    expect(formatSource(script(written), { tabSize: width })).toBe(result);
    expect(formatSource(result, { tabSize: width })).toBe(result);
  }
};

const definitionsOf = (text: string) => {
  const { program } = compileScript(text);
  expect(Object.values(program.diagnostics ?? {}).flat().filter(({ severity }) => severity === 1)).toEqual([]);
  return JSON.stringify(program.context);
};

const playsOf = (text: string, context: RecordingContext) => {
  const { beats, errors, menus } = storyRun(recordedScript(text, context), [], { maxContinues: 40, maxChoices: 4 });
  return { beats, errors, menus };
};

const expectSameStory = (written: string[], formatted: string[], context: RecordingContext) => {
  const [before, after] = [script(written), script(formatted)];
  expect(definitionsOf(after)).toEqual(definitionsOf(before));
  expect(playsOf(after, context)).toEqual(playsOf(before, context));
};

const scene = (...lines: string[]) => ["scene start", ...lines.map((line) => `  ${line}`), "  Later.", "end"];

const inSet = (head: string, name: string, first: string, rest: string[]) => ({
  written: scene(head, `  | ${name} => ${first}`, ...rest.map((line) => `      ${line}`), "  | other => Other.", "end"),
  formatted: scene(head, `  | ${name} =>`, ...[first, ...rest].map((line) => `      ${line}`), "  | other => Other.", "end"),
});

const FIRST_LINES: [string, string, string[]][] = [
  ["text", "It pours.", ["It thunders."]],
  ["text after a comment", "/* why */ It pours.", ["It thunders."]],
  ["a cue with its lines", "GUIDE:", ["  Welcome.", "Narration."]],
  ["a cue after a comment, with its lines", "/* why */ GUIDE:", ["  Welcome.", "Narration."]],
  ["a cue with its text", "GUIDE: Welcome.", ["Narration."]],
  ["an action block", ":", ["  Welcome.", "Narration."]],
  ["a statement", "& gold = 5", ["Gold {gold}."]],
  ["a local", "local coins = 5", ["Gold {coins}."]],
  ["an `if`", "if rich then", ["  It pours.", "end"]],
  ["a loop", "for i = 1, 2 do", ["  Again {i}.", "end"]],
  ["a menu", "choose", ["  * One", "end"]],
  ["a set", "queue", ["  | One.", "end"]],
  ["a label", "label spot", ["It pours."]],
  ["an image", "[[show rain]]", ["It pours."]],
  ["a divert", "-> other", ["It pours."]],
  ["text above a comment", "It pours.", ["// why"]],
];

const IN_SCENE: Script[] = [
  ...FIRST_LINES.flatMap(([name, first, rest]): Script[] =>
    [
      ["match n", "1", "a `match`"],
      ["plural n", "one", "a `plural`"],
    ].map(([head, arm, set]) => {
      const { written, formatted } = inSet(head!, arm!, first, rest);
      return [`${name} in ${set}`, [...written, "scene other", "  Elsewhere.", "end"], [...formatted, "", "scene other", "  Elsewhere.", "end"]];
    }),
  ),
  ...["match n", "plural n"].map((head): Script => {
    const arm = head.startsWith("match") ? "1" : "one";
    return [
      `an option with a second option in a \`${head}\``,
      scene("choose", `  ${head}`, `    | ${arm} => * One`, "          First.", "        * Two", "    | other => * Three", "  end", "end"),
      scene("choose", `  ${head}`, `    | ${arm} =>`, "        * One", "          First.", "        * Two", "    | other => * Three", "  end", "end"),
    ];
  }),
  [
    "a set in an arm of a set",
    scene("match n", "  | 1 => match gold", "      | 0 => One.", "        Two.", "      | other => Three.", "    end", "  | other => Other.", "end"),
    scene("match n", "  | 1 =>", "      match gold", "        | 0 =>", "            One.", "            Two.", "        | other => Three.", "      end", "  | other => Other.", "end"),
  ],
  [
    "a closing word after a statement",
    scene("if rich then", "  & gold = 1 else", "  & gold = 2 end", "repeat", "  & gold += 1 until gold > 3", "queue", "  | & gold = 9 end", "if rich then", "  if n == 1 then", "    & gold = 7 end end // why"),
    scene("if rich then", "  & gold = 1", "else", "  & gold = 2", "end", "repeat", "  & gold += 1", "until gold > 3", "queue", "  | & gold = 9", "end", "if rich then", "  if n == 1 then", "    & gold = 7", "  end", "end // why"),
  ],
  ["the scene's closing word", ["scene start", "  Hi.", "  & gold = 1 end"], ["scene start", "  Hi.", "  & gold = 1", "end"]],
];

const calling = (body: string[], call = "f(2)") => [...body, "", "scene start", `  Result {${call}}.`, "end"];

const HEADERS: [string, string[], [first: string, rest: string, last: string]][] = [
  ["`then` of an `if`", ["function f(a)", "  if a > 1 then", "    @", "  end", "  return gold", "end"], ["gold = 3", "a = 2", "a = 1"]],
  ["`then` of an `elseif`", ["function f(a)", "  if a > 5 then", "    a = 2", "  elseif a > 1 then", "    @", "  end", "  return gold", "end"], ["gold = 3", "a = 2", "a = 1"]],
  ["`else`", ["function f(a)", "  if a > 5 then", "    a = 2", "  else", "    @", "  end", "  return gold", "end"], ["gold = 3", "a = 2", "a = 1"]],
  ["`do` of a `for`", ["function f(a)", "  for i = 1, a do", "    @", "  end", "  return gold", "end"], ["gold += i", "a = 2", "a = 1"]],
  ["`do` of a `while`", ["function f(a)", "  while a > 0 do", "    @", "  end", "  return gold", "end"], ["gold += a", "a -= 1", "gold += 1"]],
  ["`do`", ["function f(a)", "  do", "    @", "  end", "  return gold", "end"], ["gold = 3", "a = 2", "a = 1"]],
  ["`repeat`", ["function f(a)", "  repeat", "    @", "  until a > 5", "  return gold", "end"], ["gold += a", "a += 1", "a += 2"]],
  ["the `=>` of a `match`", ["function f(a)", "  match a", "    | 2 =>", "        @", "    | other => gold = 9", "  end", "  return gold", "end"], ["gold = 3", "a = 2", "a = 1"]],
  ["the parameters of a function", ["function f(a: number): number", "  @", "end"], ["gold = a", "gold += 1", "return gold"]],
  ["the parameters of a `local function`", ["function f(a)", "  local function g(b)", "    @", "  end", "  return g(a)", "end"], ["gold = b", "gold += 1", "return gold"]],
  ["the parameters of a function as a value", ["function f(a)", "  local g = function (b)", "    @", "  end", "  return g(a)", "end"], ["gold = b", "gold += 1", "return gold"]],
];

const IN_FUNCTION: Script[] = HEADERS.flatMap(([name, lines, [first, rest, last]]): Script[] => {
  const at = lines.findIndex((line) => line.trim() === "@");
  const indent = /^ */.exec(lines[at]!)![0];
  const variant = (moved: string[], below: string[]): Script => {
    const body = [...moved, ...below];
    const closer = lines[at + 1]!;
    const hasCloser = /^ *(?:end|until)/.test(closer);
    const written = [
      ...lines.slice(0, at - 1),
      `${lines[at - 1]} ${moved[0]}`,
      ...body.slice(1, -1).map((line) => indent + line),
      hasCloser ? `${indent}${body.at(-1)} ${closer.trim()}` : `${indent}${body.at(-1)}`,
      ...lines.slice(hasCloser ? at + 2 : at + 1),
    ];
    const formatted = [...lines.slice(0, at), ...body.map((line) => indent + line), ...lines.slice(at + 1)];
    return ["", calling(written), calling(formatted)];
  };
  const statement = variant([first], [rest, last]);
  const block = variant(["if n == 1 then"], ["  gold += 1", "end", ...(last.startsWith("return") ? [last] : [rest, last])]);
  return [
    [`a statement after ${name}`, statement[1], statement[2]],
    [`a block after ${name}`, block[1], block[2]],
  ];
});

const CLOSERS: Script[] = [
  [
    "a function as an argument, whose `end` a `)` follows",
    calling(["function each(g)", "  return g(1)", "end", "function f(a)", "  return each(function (b) gold = b", "    return gold + a end)", "end"]),
    calling(["function each(g)", "  return g(1)", "end", "", "function f(a)", "  return each(function (b)", "      gold = b", "      return gold + a", "    end)", "end"]),
  ],
  [
    "several closing words, and one before a comment",
    calling(["function f(a)", "  if a > 1 then", "    if a > 0 then", "      gold = 4 end end -- why", "  return gold end -- done"]),
    calling(["function f(a)", "  if a > 1 then", "    if a > 0 then", "      gold = 4", "    end", "  end -- why", "  return gold", "end -- done"]),
  ],
  [
    "`else` and `elseif` after a statement",
    calling(["function f(a)", "  if a > 5 then", "    gold = 1 elseif a > 3 then", "    gold = 2 else", "    gold = 3 end", "  return gold", "end"]),
    calling(["function f(a)", "  if a > 5 then", "    gold = 1", "  elseif a > 3 then", "    gold = 2", "  else", "    gold = 3", "  end", "  return gold", "end"]),
  ],
  [
    "`else if`, which becomes `elseif`",
    calling(["function f(a) gold = 1", "  if a > 5 then", "    gold = 1", "  else if a > 1 then", "    gold = 2 end end", "  return gold", "end"]),
    calling(["function f(a)", "  gold = 1", "  if a > 5 then", "    gold = 1", "  elseif a > 1 then", "    gold = 2", "  end", "  return gold", "end"]),
  ],
];

const BRACES: Script[] = [
  [
    "a `define` with a method",
    calling(["define item {", "  price = 0", "}", "", "define item.sword { price = 3", "  function cost(self, k) local base = self.price", "    return base * k end }"], "item.sword.cost(item.sword, 2)"),
    calling(["define item {", "  price = 0", "}", "", "define item.sword {", "  price = 3", "  function cost(self, k)", "    local base = self.price", "    return base * k", "  end", "}"], "item.sword.cost(item.sword, 2)"),
  ],
  [
    "a style with a nested block",
    calling(["define style.box { color = red", "  width = 3", "  hovered { color = blue", "    width = 4 } }"], "1"),
    calling(["define style.box {", "  color = red", "  width = 3", "  hovered {", "    color = blue", "    width = 4", "  }", "}"], "1"),
  ],
  [
    "an animation with keyframes",
    calling(["define animation.pop { keyframes { (from) { opacity = 0 }", "    (to) { opacity = 1 } }", "  timing { duration = 0.4 } }"], "1"),
    calling(["define animation.pop {", "  keyframes {", "    (from) { opacity = 0 }", "    (to) { opacity = 1 }", "  }", "  timing { duration = 0.4 }", "}"], "1"),
  ],
  [
    "a layout with nested elements, an `if`, a `for` and a handler",
    calling(
      [
        'layout hud { column #gap=8 { text "Hi"',
        '    row { text "A"; text "B"',
        '      text "C" } }',
        '  if gold > 5 then text "D"',
        '    text "E" elseif gold > 3 then text "F"',
        '    text "G" else text "H"',
        '    text "I" end',
        '  for i = 1, 2 do text "J"',
        '    text "K" end',
        '  if rich then text "L" end',
        '  button "Go" @click={ gold = 1',
        "    rich = false } }",
      ],
      "1",
    ),
    calling(
      [
        "layout hud {",
        "  column #gap=8 {",
        '    text "Hi"',
        "    row {",
        '      text "A"; text "B"',
        '      text "C"',
        "    }",
        "  }",
        "  if gold > 5 then",
        '    text "D"',
        '    text "E"',
        "  elseif gold > 3 then",
        '    text "F"',
        '    text "G"',
        "  else",
        '    text "H"',
        '    text "I"',
        "  end",
        "  for i = 1, 2 do",
        '    text "J"',
        '    text "K"',
        "  end",
        '  if rich then text "L" end',
        '  button "Go" @click={',
        "    gold = 1",
        "    rich = false",
        "  }",
        "}",
      ],
      "1",
    ),
  ],
  [
    "a component",
    calling(['replace component card(title) { text "x"', "  text #content=title }"], "1"),
    calling(["replace component card(title) {", '  text "x"', "  text #content=title", "}"], "1"),
  ],
];

beforeAll(() => {
  const text = script(scene("match n", "  | 1 =>", "      It pours.", "end"));
  expect(formatSource(text)).toBe(text);
  definitionsOf(text);
  const files = new Map([["main.sd", text]]);
  expect(storyRun(new CorpusStory(new CaseProgram(files), files)).beats).not.toEqual([]);
}, 120_000);

describe("Format Document gives each line of a block its own line (I-4296)", () => {
  test.for([...IN_SCENE, ...IN_FUNCTION, ...CLOSERS, ...BRACES])("%s", ([, written, formatted], context) => {
    expectLaidOut(written, formatted);
    expectSameStory(written, formatted, context as unknown as RecordingContext);
  });
});

describe("a line that Format Document leaves where it is (I-4296)", () => {
  test.each<[string, string[]]>([
    ["a block with one line", scene("match n", "  | 1 => GUIDE: Welcome.", "  | other =>", "      Other.", "end")],
    ["a header that only a comment follows", scene("match n", "  | 1 => // why", "      One.", "  | other => /* why */", "      Other.", "end")],
    ["the first line of an arm of a set without names", scene("queue", "  | GUIDE:", "      Welcome.", "    Narration.", "  | It rains.", "    It pours.", "end")],
    ["an arm with a keyword error", scene("match n", "  | 1 => done with that.", "      One.", "  | other => Other.", "end")],
    ["an arm with a block on one line", scene("match n", "  | 1 => if rich then gold = 0 end", "      One.", "  | other => Other.", "end")],
    ["`end end` in a scene", scene("if rich then", "  One.", "end end")],
    ["an `end` that is text", scene("if rich then", "  It pours. end", "end")],
    ["a statement whose `end` has text after it", scene("if rich then", "  & gold = 1 end It pours.")],
    ["one-line blocks in a function", ["function f(a)", "  if a > 1 then gold = 0 end", "  for i = 1, 2 do gold = i end", "  return function () return a end", "end"]],
    ["a function's one line above its `end`", ["function f(a) return a", "end"]],
    ["a comment on the line of a function's header", ["function f(a) -- why", "  gold = a", "  return a", "end"]],
    ["a method without `function` on the line of its define's header", ["define style.lamp {toggle()", "  return 1", "end", "}"]],
    ["an `end` where a name belongs", ["function f()", "  local end = 1", "  return 1", "end"]],
    ["an `end` behind an `&`", scene("& if rich then", "  One.", "& end")],
    ["a table in script code", ["function f()", "  local t = {1,", "    2,", "  }", "  return t", "end"]],
    ["a set as a value in a function", ["function f(a)", '  local t = match a | 1 => "one"', '    | other => "many" end', "  return t", "end"]],
    ["an arm on the line of its set's word in a function", ["function f(a)", "  cycle | gold = 1", "    | gold = 2", "  end", "  return a", "end"]],
    ["a block in braces on one line", ["define style.box { color = red; width = 3 }"]],
  ])("%s", (_name, lines) => {
    const text = script(lines);
    const formatted = formatSource(text);
    const textOf = (source: string) => source.split("\n").map((line) => line.trim());
    expect(textOf(formatted)).toEqual(textOf(text));
    expect(formatSource(formatted)).toBe(formatted);
  });
});

const SELECTED = scene("match n", "  | 1 => It pours.", "      It thunders.", "  | other => One.", "      Two.", "end").join("\n") + "\n";

test("formatting a selection moves the first line only when its header is selected (I-4296)", () => {
  const lines = SELECTED.split("\n");
  const selecting = (from: number, to: number) => formatSource(SELECTED, { range: { start: { line: from, character: 0 }, end: { line: to, character: lines[to]!.length } } });
  expect(selecting(2, 2)).toBe(SELECTED.replace("=> It pours.", "=>\n        It pours."));
  expect(selecting(3, 4)).toBe(SELECTED.replace("=> One.", "=>\n        One."));
  expect(selecting(3, 3)).toBe(SELECTED);
});

describe("formatting while typing moves no line (I-4296)", () => {
  test.each([
    ["a `:` after a cue", scene("match n", "  | 1 => GUIDE:@", "        Hello.", "  | other => Other.", "end")],
    ["a `:` before a cue's text", scene("match n", "  | 1 => GUIDE:@ Hello", "      Other.", "  | other => Other.", "end")],
    ["a `)`", ["function f(a) gold = (a)@", "  return gold end"]],
    ["a `]`", scene("match n", "  | 1 => [[show rain]]@", "      Other.", "end")],
    ["a `}`", ["define style.box { color = red", "  width = 3 }@"]],
    ["a line break", scene("match n", "  | 1 => It pours.", "@      It thunders.", "end")],
  ])("%s", (_name, lines) => {
    const marked = `${lines.join("\n")}\n`;
    const at = marked.indexOf("@");
    const before = marked.slice(0, at).split("\n");
    const text = marked.replace("@", "");
    const formatted = formatTyped(text, { line: before.length - 1, character: before.at(-1)!.length });
    const wordsOf = (source: string) => source.split("\n").map((line) => line.replace(/\s+/g, ""));
    expect(wordsOf(formatted)).toEqual(wordsOf(text));
  });
});
