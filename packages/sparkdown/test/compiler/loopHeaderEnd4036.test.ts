import { describe, expect, test } from "vitest";
import { testCompiler } from "../engineUnderTest";
import type { RecordingContext } from "../corpus/recordedTests";
import { reportText } from "../reportText";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { Editor, expectParity, openRegistry } from "./incrementalParity";
import { officialSyntaxErrors } from "./officialSyntax";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";

const HEAD = `store n = 0
store s = 0
function alpha(a) return a end
function it(_, x)
  if x == nil then
    return 5
  elseif x == 5 then
    return 7
  end
  return nil
end
`;

interface Loop {
  header: string;
  body: string;
  result: number;
}

const COUNT_TO_3 = "s = s + 1 if s == 3 then break end";
const whileLoop = (value: string): Loop => ({ header: `while ${value}`, body: COUNT_TO_3, result: 3 });
const rangeLoop = (last: string): Loop => ({ header: `for i = 1, ${last}`, body: "s = s + i", result: 6 });
const iteratorLoop = (state: string): Loop => ({ header: `for a in it, ${state}`, body: "s = s + a", result: 12 });

const FUNCTION_VALUES = [
  "function() return 1 end",
  "function() end",
  "function() do return 1 end end",
  "function() if n == 0 then return 1 end end",
  "function() for i = 1, 2 do break end end",
  "function() while n == 1 do break end end",
  "function() repeat n = 0 until n == 0 end",
  "function() return function() return 1 end end",
  "function(a: number): number return a end",
  "function()\n    return 1\n  end",
  "function() local ending = 'end do' return ending end",
  "function() --[[ end do ]] return `end do` end",
  "function() for a in it, function() return 1 end do break end end",
];

const WRAPPED = (value: string) => [
  `(${value})`,
  `alpha(${value})`,
  `{${value}}`,
  `n == 0 and ${value}`,
  `if n == 0 then ${value} else ${value}`,
];

const LUAU_LOOPS = [...FUNCTION_VALUES, ...FUNCTION_VALUES.slice(0, 3).flatMap(WRAPPED)].flatMap((value) => [whileLoop(value), iteratorLoop(value)]);

const ALTERNATOR_LOOPS = [
  whileLoop("cycle | true | true end"),
  whileLoop("chain | 1 | 2 end"),
  whileLoop("shuffle | 1 | 2 end"),
  whileLoop("match n | 0 => true | 1 => false end"),
  whileLoop("plural n | one => false | other => true end"),
  whileLoop("(cycle | true | true end)"),
  whileLoop("cycle | function() return 1 end | function() do return 1 end end end"),
  rangeLoop("cycle | 3 | 4 end"),
  rangeLoop("chain | 3 | 4 end"),
  rangeLoop("match cycle | 0 | 1 end | 0 => 3 | 1 => 4 end"),
  rangeLoop("if n == 0 then cycle | 3 | 4 end else 5"),
  rangeLoop("if n == 1 then 5 else cycle | 3 | 4 end"),
  rangeLoop("(cycle | 3 | 4 end)"),
  { header: "for i = 3, 1, cycle | -1 | -2 end", body: "s = s + i", result: 6 },
  { header: "for i, v in match n | 0 => {5, 7} | 1 => {3} end", body: "s = s + v", result: 12 },
];

const inFunctions = (codes: readonly string[]) => {
  const functions = codes.map((code, i) => `function f${i}()\n  s = 0\n  ${code}\n  return s\nend`);
  return `${HEAD}${functions.join("\n")}\nscene start\n${codes.map((_, i) => `  Value {f${i}()}.`).join("\n")}\nend\n`;
};

const inScene = (blocks: readonly string[]) =>
  `${HEAD}scene start\n${blocks.map((block) => `  & s = 0\n  ${block}\n  Value {s}.`).join("\n")}\nend\n`;

function play(text: string, context: RecordingContext) {
  const { story, errorMessages } = makeRuntimeStoryFromSource(text, context);
  return { errors: errorMessages, output: story.ContinueMaximally().split("\n").slice(0, -1) };
}

function errorsOf(text: string): string[] {
  const compiler = testCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => d.severity === 1)
    .map(reportText);
}

const values = (...results: number[]) => ({ errors: [], output: results.map((result) => `Value ${result}.`) });
const results = (loops: readonly Loop[]) => values(...loops.map(({ result }) => result));

const onOneLine = ({ header, body }: Loop) => `${header} do ${body} end`;
const onLines = ({ header, body }: Loop) => `${header} do\n    ${body}\n  end`;
const onSceneLines = ({ header, body }: Loop) =>
  body === COUNT_TO_3
    ? `${header} do\n    & s = s + 1\n    if s == 3 then\n      break\n    end\n  end`
    : `${header} do\n    & ${body}\n  end`;

describe.each([
  ["a function value", LUAU_LOOPS],
  ["an alternator", ALTERNATOR_LOOPS],
] as const)("a loop whose header holds %s runs its body (I-4036, I-4377)", (_, loops) => {
  test("in a function", (context) => {
    expect(play(inFunctions([...loops.map(onOneLine), ...loops.slice(0, 8).map(onLines)]), context)).toEqual(results([...loops, ...loops.slice(0, 8)]));
  });

  test("on a scene's lines", (context) => {
    expect(play(inScene(loops.map(onSceneLines)), context)).toEqual(results(loops));
  });

  test("behind `&`", (context) => {
    const onLine = loops.filter(({ header }) => !header.includes("\n"));
    expect(play(inScene(onLine.map((loop) => `& ${onOneLine(loop)}`)), context)).toEqual(results(onLine));
  });
});

const BARE = [whileLoop("function() do return 1 end end"), iteratorLoop("function() return 1 end"), whileLoop("cycle | true | true end"), rangeLoop("cycle | 3 | 4 end")];
const BEFORE_DO = ["  ", "\t", "--[[c]]", " --[[ end ]] ", " --[==[ end do ]==]", " --[[c\n]] ", "\n", "\n  ", " -- the end\n  ", "--end\n  -- do\n  "];

test("whitespace, comments and line breaks may stand between the header's `end` and the `do`", (context) => {
  const loops = BARE.flatMap((loop) => BEFORE_DO.map((gap) => ({ ...loop, code: `${loop.header}${gap}do ${loop.body} end` })));
  expect(play(inFunctions(loops.map(({ code }) => code)), context)).toEqual(results(loops));
});

test("a value may go on after the header's `end`", (context) => {
  const loops = [
    whileLoop("function() end and n == 0"),
    whileLoop("function() end == nil or 1"),
    whileLoop("function() end :: any"),
    iteratorLoop("function() end, nil"),
    rangeLoop("cycle | 3 | 4 end, 1"),
    rangeLoop("cycle | 2 | 4 end + 1"),
  ];
  expect(play(inFunctions(loops.map(onOneLine)), context)).toEqual(results(loops));
});

const AROUND: [code: (loop: string) => string, result: (result: number) => number][] = [
  [(loop) => `${loop} do s = s + 1 end s = s + 10`, (result) => result + 11],
  [(loop) => `for q = 1, 1 do ${loop} end`, (result) => result],
  [(loop) => `for a in it, function() ${loop} return 1 end do s = 8 end`, () => 8],
  [(loop) => `while alpha((function() ${loop} return nil end)()) do s = 8 end`, (result) => result],
  [(loop) => `local g = function() ${loop} end g()`, (result) => result],
  [(loop) => `if n == 0 then ${loop} else s = 8 end`, (result) => result],
  [(loop) => `repeat ${loop} until function() return 1 end`, (result) => result],
];

test("the loop ends at its own body's `end`, wherever it stands", (context) => {
  const cases = BARE.flatMap((loop) => AROUND.map(([code, result]) => ({ code: code(onOneLine(loop)), result: result(loop.result) })));
  expect(play(inFunctions(cases.map(({ code }) => code)), context)).toEqual(values(...cases.map(({ result }) => result)));
});

test("a block that ends the body leaves the loop's own `end`", (context) => {
  const bodies = ["do s = s + 1 end", "if n == 0 then s = s + 1 end", "for j = 1, cycle | 1 | 1 end do s = s + 1 end", "local g = function() do s = s + 1 end end g()", "s = s + 1 local ending = 'end' -- end\n "];
  const codes = bodies.map((body) => `for i = 1, cycle | 2 | 2 end do ${body} end`);
  expect(play(inFunctions(codes), context)).toEqual(values(...codes.map(() => 2)));
});

test("a header with an inner loop shows each of its lines of text", (context) => {
  const text = `${HEAD}scene start
  for i = 1, cycle | 2 | 2 end do
    for a in it, function() do return 1 end end do
      Line {i} {a}.
    end
  end
end
`;
  expect(play(text, context)).toEqual({ errors: [], output: ["Line 1 5.", "Line 1 7.", "Line 2 5.", "Line 2 7."] });
});

test("the official parser reads the function values' loops", () => {
  const codes = LUAU_LOOPS.map((loop) => `function f()\n  ${onOneLine(loop)}\nend`);
  expect(officialSyntaxErrors(codes.join("\n"))).toEqual([]);
});

describe("a loop with a part missing", () => {
  test("gets only the error for its `do` when the header ends in `end`", () => {
    for (const value of ["function() end", "function() do return 1 end end", "cycle | true | false end"]) {
      for (const [keyword, header] of [["while", `while ${value}`], ["for", `for a in it, ${value}`]] as const) {
        const missingDo = [`Expected 'do' when parsing ${keyword} loop, got 's'`];
        expect(errorsOf(inFunctions([`${header}\n    s = 5\n  end`])), header).toEqual(missingDo);
        expect(errorsOf(inScene([`& ${header} s = 5 end`])), header).toEqual(missingDo);
      }
    }
  });

  test("gets one error for a `do` on the line after a scene's header", () => {
    for (const value of ["s < 3", "function() end", "cycle | true | false end"]) {
      const block = `if n == 0 then\n    while ${value}\n    do\n      & s = 5\n    end\n  end`;
      expect(errorsOf(inScene([block])), value).toEqual(["Expected 'do' when parsing while loop, got <eof>"]);
    }
  });

  test("is reported as the loop when the alternator in its header has no `end`", () => {
    const errors = errorsOf(inScene(["while cycle | true | false do\n    & s = 5\n  end"]));
    expect(errors).toContain('unclosed-loop {"keyword":"while"}');
    expect(errors.join("\n")).not.toContain("-on-line");
  });
});

describe("the editors", () => {
  test("read the same scopes", async () => {
    const loops = [...LUAU_LOOPS, ...ALTERNATOR_LOOPS];
    const gaps = BARE.flatMap(({ header, body }) => BEFORE_DO.map((gap) => `${header}${gap}do ${body} end`));
    for (const text of [inFunctions([...loops.map(onLines), ...gaps]), inScene(loops.map(onSceneLines))]) {
      const result = await compareEnginesFull(text);
      expect(result.divergences, formatDivergences(result.source, result.divergences)).toEqual([]);
    }
  });

  test.each([
    ["for a in it, function() return 1 ", "end do", " s = s + a end"],
    ["while cycle | true | false ", "end  do", " s = 5 break end"],
    ["while function() do ", "end end\n  do", " s = 5 break end"],
  ])("read an edited header as a new parse does: %j", (before, typed, after) => {
    const [head, tail] = [`${HEAD}function f()\n  ${before}`, `${after}\n  return s\nend\nscene start\n  Value {f()}.\nend\n`];
    const editor = new Editor(openRegistry(URI, head + tail), URI, head + tail);
    [...typed].forEach((char, i) => {
      editor.replace(head.length + i, head.length + i, char);
      expectParity(editor.registry, URI, editor.text, `typed ${typed.slice(0, i + 1)}`);
    });
    editor.replace(head.length, head.length + 3, "");
    expectParity(editor.registry, URI, editor.text, "the first three characters removed");
  });
});
