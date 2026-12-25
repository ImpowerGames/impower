import { beforeAll, describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedStory";
import { MAIN_URI, recordedScript } from "../program/programHarness";
import { inLuau, play, played, playPicking, quiet, textOf } from "./flowBodies";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let luau: LuauVm;

beforeAll(async () => {
  luau = await loadOfficialLuauVm();
}, 120_000);

const LOOPS: [name: string, open: string[], close: string[]][] = [
  ["a numeric `for`", ["for i = 1, 3 do", "  n = n + 1"], ["end"]],
  ["a numeric `for` that counts down", ["for i = 3, 1, -1 do", "  n = n + 1"], ["end"]],
  ["a generic `for`", ["for i, v in {7, 8, 9} do", "  n = n + 1"], ["end"]],
  ["a `repeat`", ["repeat", "  n = n + 1"], ["until n >= 3"]],
  ["a `while`", ["while n < 3 do", "  n = n + 1"], ["end"]],
];

const indent = (lines: readonly string[], by = "  ") => lines.map((line) => `${by}${line}`);

const marked = (lines: readonly string[]) =>
  lines.map((line) => line.replace(/^(\s*)(?=[\w.#+[\]]+(?: = |\())/, "$1& "));

const STORES = ['store out = ""', "store n = 0", "store fs = {}"];
const HELPERS_URI = "inmemory:///helpers.luau";
const SHOW = ["scene start", "  Got {out}.", "end"];

const PLACES: [name: string, files: (body: string[]) => Record<string, string[]>][] = [
  ["a scene", (body) => ({ [MAIN_URI]: [...STORES, "scene start", ...indent(marked(body)), "  Got {out}.", "end"] })],
  [
    "a branch",
    (body) => ({
      [MAIN_URI]: [
        ...STORES,
        "scene start",
        "  -> inner",
        "  branch inner",
        ...indent(marked(body), "    "),
        "    Got {out}.",
        "  end",
        "end",
      ],
    }),
  ],
  [
    "a function of a script",
    (body) => ({
      [MAIN_URI]: [...STORES, "function g()", ...indent(body), "end", "scene start", "  & g()", "  Got {out}.", "end"],
    }),
  ],
  [
    "a function of a `.luau` file",
    (body) => ({
      [MAIN_URI]: [...STORES, 'run "helpers.luau"', ...SHOW],
      [HELPERS_URI]: ["local function g()", ...indent(body), "end", "g()"],
    }),
  ],
  [
    "the top level of a `.luau` file",
    (body) => ({ [MAIN_URI]: [...STORES, 'run "helpers.luau"', ...SHOW], [HELPERS_URI]: body }),
  ],
];

const BODIES: ((open: string[], close: string[]) => string[])[] = [
  (open, close) => [
    "local a = 1",
    ...open,
    '  out = out .. tostring(a) .. ","',
    "  local a = 2",
    ...close,
    '  out = out .. "after " .. tostring(a)',
  ],
  (open, close) => [...open, '  out = out .. tostring(b) .. ","', "  local b = 2", ...close],
  (open, close) => [
    "local a = 1",
    ...open,
    "  fs[n] = function() return a end",
    "  local a = 2",
    ...close,
    "for k = 1, n do",
    '  out = out .. tostring(fs[k]()) .. ","',
    "end",
  ],
  (open, close) => [
    "local a = 1",
    ...open,
    "  a = a + 1",
    "  local a = 100",
    "  a = a + 1",
    '  out = out .. tostring(a) .. ","',
    ...close,
    "out = out .. tostring(a)",
  ],
  (open, close) => [
    "local c = 1000",
    ...open,
    "  local c = n",
    "  fs[n] = function() c = c + 10 return c end",
    ...close,
    "for k = 1, n do",
    '  out = out .. tostring(fs[k]()) .. " " .. tostring(fs[k]()) .. ","',
    "end",
    "out = out .. tostring(c)",
  ],
  (open, close) => [
    "local a = 1",
    ...open,
    '  out = out .. tostring(a) .. ","',
    "  local a = 2",
    "  do",
    "    local a = 3",
    "    if n == 2 then",
    "      local a = 4",
    "      break",
    "    end",
    "  end",
    ...close,
    "out = out .. tostring(a) .. tostring(n)",
  ],
  (open, close) => [
    "local a = 1",
    ...open,
    '  out = out .. tostring(a) .. ","',
    "  local a = 2",
    "  do",
    "    local a = 3",
    "    if n < 3 then",
    "      local a = 4",
    "      continue",
    "    end",
    "  end",
    '  out = out .. "end " .. tostring(a) .. ","',
    ...close,
    "out = out .. tostring(a) .. tostring(n)",
  ],
];

const together = (bodies: readonly (readonly string[])[]) =>
  bodies.flatMap((body) => [
    "do",
    "  n = 0",
    "  fs = {}",
    ...indent(body),
    '  out = out .. " | "',
    "end",
  ]);

const everywhere = (scripts: readonly (readonly [name: string, body: string[]])[]) =>
  scripts.flatMap(([name, body]) => PLACES.map(([place, files]) => [name, place, files, body] as const));

const playFiles = (files: Record<string, string[]>, context: RecordingContext) =>
  played(
    quiet(() =>
      recordedScript(
        Object.fromEntries(Object.entries(files).map(([uri, lines]) => [uri, textOf(lines)])),
        context,
      ),
    ),
  );

const counterpartOf = (body: readonly string[]) => [
  'out, n, fs = "", 0, {}',
  "do",
  ...indent(body),
  "end",
  'print("Got " .. out .. ".")',
];

const PASSES = everywhere(
  LOOPS.map(([loop, open, close]) => [loop, together(BODIES.map((body) => body(open, close)))] as const),
);

const innerNames = (lines: readonly string[]) =>
  lines.map((line) => line.replace(/\bn\b/g, "m").replace(/\bi\b/g, "j"));

const nested = (open: string[], close: string[], innerOpen: string[], innerClose: string[]) => [
  "local a, m = 1, 0",
  ...open,
  '  out = out .. "o" .. tostring(a) .. ","',
  "  local a = 2",
  "  m = 0",
  ...indent([
    ...innerNames(innerOpen),
    '  out = out .. "i" .. tostring(a) .. ","',
    "  local a = 3",
    ...innerNames(innerClose),
  ]),
  '  out = out .. "e" .. tostring(a) .. ","',
  ...close,
  "out = out .. tostring(a)",
];

const NESTED = everywhere(
  LOOPS.map(
    ([loop, open, close]) =>
      [
        `each loop inside ${loop}`,
        together(LOOPS.map(([, innerOpen, innerClose]) => nested(open, close, innerOpen, innerClose))),
      ] as const,
  ),
);

const VARIABLES = everywhere([
  [
    "a `repeat`'s `until` and a loop's variables",
    together([
      [
        "local a = 100",
        "repeat",
        "  n = n + 1",
        '  out = out .. tostring(a) .. ","',
        "  local a = n",
        "until a >= 3",
        "out = out .. tostring(a) .. tostring(n)",
      ],
      [
        "repeat",
        "  n = n + 1",
        "  local c = n",
        "  local done = function() return c >= 3 end",
        "  fs[n] = done",
        "until done()",
        "out = out .. tostring(fs[1]()) .. tostring(fs[3]()) .. tostring(done)",
      ],
      [
        "for i = 1, 3 do",
        '  out = out .. tostring(i) .. ","',
        "  local i = i * 10",
        '  out = out .. tostring(i) .. ","',
        "end",
        "for i, v in {7, 8} do",
        '  out = out .. tostring(i) .. tostring(v) .. ","',
        "  local i, v = v, i",
        '  out = out .. tostring(i) .. tostring(v) .. ","',
        "end",
        "out = out .. tostring(i) .. tostring(v)",
      ],
      [
        "for i, v in {7, 8, 9} do",
        "  local w = v * 2",
        '  fs[i] = function() i, v, w = i + 1, v + 1, w + 1 return i .. " " .. v .. " " .. w end',
        "end",
        'out = out .. fs[1]() .. "," .. fs[1]() .. "," .. fs[2]() .. "," .. fs[3]()',
      ],
      [
        "local a = 1",
        "for i = 1, 0 do",
        "  local a = 2",
        "end",
        "for _, v in {} do",
        "  local a = 3",
        "end",
        "out = out .. tostring(a)",
      ],
    ]),
  ],
]);

describe("each pass of a loop has a scope of its own (I-4159)", () => {
  test.for([...PASSES, ...NESTED, ...VARIABLES])("%s, in %s", ([, , files, body], context) => {
    expect(playFiles(files(body), context)).toEqual(inLuau(luau, counterpartOf(body)));
  });
});

describe("leaving a function from a pass (I-4159)", () => {
  test.for(LOOPS)("a `return` out of %s closes its pass and the loop", ([, open, close], context) => {
    const fn = [
      "function find(stop)",
      "  local a = 1",
      '  local seen = ""',
      "  n = 0",
      ...indent(open),
      "    seen = seen .. tostring(a)",
      "    local a = 2",
      "    do",
      "      local a = 3",
      "      if n == stop then",
      '        return seen .. " " .. a',
      "      end",
      "    end",
      ...indent(close),
      '  return seen .. " none " .. a',
      "end",
    ];
    const script = [...STORES, ...fn, "scene start", "  local a = 9", "  Got {find(2)} {find(5)} {a}.", "end"];
    const counterpart = ["n = 0", ...fn, "local a = 9", 'print("Got " .. find(2) .. " " .. find(5) .. " " .. a .. ".")'];
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });
});

describe("a story's lines in a pass (I-4159)", () => {
  test.for(LOOPS)("a line above the loop's own local shows the outer one, in %s", ([, open, close], context) => {
    const script = [
      "store n = 0",
      "scene start",
      "  local a = 1",
      ...indent(marked(open)),
      "    Pass {a}.",
      "    local a = 2",
      "    Then {a}.",
      ...indent(close),
      "  After {a}.",
      "end",
    ];
    const counterpart = [
      "local a, n = 1, 0",
      ...open,
      '  print("Pass " .. a .. ".")',
      "  local a = 2",
      '  print("Then " .. a .. ".")',
      ...close,
      'print("After " .. a .. ".")',
    ];
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });

  test.for(LOOPS)("a divert out of %s closes its pass", ([, open, close], context) => {
    const script = [
      "store n = 0",
      "scene start",
      "  local a = 1",
      "  local k = 0",
      "  label again",
      "  & k = k + 1",
      "  & n = 0",
      "  Top {a}.",
      ...indent(marked(open)),
      "    Pass {a}.",
      "    local a = 2",
      "    if n == 2 then",
      "      local a = 3",
      "      if k < 3 then",
      "        -> again",
      "      end",
      "      -> Finish",
      "    end",
      ...indent(close),
      "end",
      "scene Finish",
      "  Over {tostring(a)}.",
      "end",
    ];
    const pass = ["Top 1.", "Pass 1.", "Pass 1."];
    expect(play(script, context)).toEqual({ texts: [...pass, ...pass, ...pass, "Over nil."], errors: [] });
  });

  test.for(LOOPS)("a `choose` block in %s reads the outer local on every pass", ([, open, close], context) => {
    const script = [
      "store n = 0",
      "scene start",
      "  local a = 1",
      ...indent(marked(open)),
      "    Pass {a}.",
      "    choose",
      "      + One {a}",
      "        Took {a}.",
      "        local a = 5",
      "        Then {a}.",
      "      + Two",
      "        Other {a}.",
      "    then",
      "      Joined.",
      "    end",
      "    local a = 2",
      "    End {a}.",
      ...indent(close),
      "  After {a}.",
      "end",
    ];
    const { texts, errors } = playPicking(script, [0, 1, 0], context);
    expect(errors).toEqual([]);
    expect(texts.filter((text) => /^(Pass|Took|Then|Other|End|After)/.test(text))).toEqual([
      "Pass 1.", "Took 1.", "Then 5.", "End 2.",
      "Pass 1.", "Other 1.", "End 2.",
      "Pass 1.", "Took 1.", "Then 5.", "End 2.",
      "After 1.",
    ]);
  });

  test.for(LOOPS)("%s written on one line reads the outer local on every pass", ([, open, close], context) => {
    const loop = [
      "local a = 1",
      ...open,
      "fs[n] = function() return a end",
      'out = out .. tostring(a) .. ","',
      "local a = 2",
      ...close,
      "for k = 1, n do out = out .. tostring(fs[k]()) end",
    ].map((line) => line.trim());
    const script = [...STORES, "scene start", `  & ${loop.join(" ")}`, "  Got {out}.", "end"];
    expect(play(script, context)).toEqual({ texts: ["Got 1,1,1,111."], errors: [] });
  });

  test.for(LOOPS)("a gated choice in %s keeps its pass's locals", ([, open, close], context) => {
    const script = [
      'store out = ""',
      "store n = 0",
      "scene start",
      "  local a = 1",
      "  choose",
      ...indent(marked(open), "    "),
      '      & out = out .. tostring(a) .. ","',
      "      local a = n * 10",
      "      if n == 1 then",
      "        continue",
      "      end",
      "      + Pick {a}",
      "        Took {a}.",
      "        Still {a}.",
      ...indent(close, "    "),
      "  end",
      "  After {a} {out}.",
      "end",
    ];
    for (const [pick, took] of [20, 30].entries()) {
      const { texts, errors } = playPicking(script, [pick], context);
      expect(errors).toEqual([]);
      expect(texts.filter((text) => /^(Took|Still|After)/.test(text))).toEqual([
        `Took ${took}.`,
        `Still ${took}.`,
        "After 1 1,1,1,.",
      ]);
    }
  });

  test.for(LOOPS)("a `break` in %s that offers choices keeps the choices of the passes before it", ([, open, close], context) => {
    const script = [
      'store out = ""',
      "store n = 0",
      "scene start",
      "  local a = 1",
      "  choose",
      ...indent(marked(open), "    "),
      '      & out = out .. tostring(a) .. ","',
      "      local a = n * 10",
      "      do",
      "        local b = a",
      "        if b == 30 then",
      "          break",
      "        end",
      "      end",
      "      + Pick {a}",
      "        Took {a}.",
      ...indent(close, "    "),
      "  end",
      "  After {a} {out}.",
      "end",
    ];
    const { texts, errors } = playPicking(script, [1], context);
    expect(errors).toEqual([]);
    expect(texts.filter((text) => /^(Took|After)/.test(text))).toEqual(["Took 20.", "After 1 1,1,1,."]);
  });
});
