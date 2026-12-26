import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import type { RecordingContext } from "../corpus/recordedStory";
import { compileScript, errorsOf, programSession, recordedScript, storyBeats } from "../program/programHarness";
import type { PlayedStory } from "../program/storyRun";
import { programListing } from "../programListing";

const quiet = <T>(run: () => T): T => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const played = (story: PlayedStory) => {
  const { beats, errors } = storyBeats(story);
  return { texts: beats.map((b) => b.text.trim()), errors };
};

const shown = (root: ProgramRoot) => played(new ProgramStory(root));

const rootOf = (lines: string[]) =>
  quiet(() => {
    const { program } = compileScript([...lines, ""].join("\n"));
    expect(errorsOf(program)).toEqual([]);
    return program.chunks!;
  });

const run = (lines: string[]) => quiet(() => shown(rootOf(lines)));

const play = (lines: string[], context: RecordingContext) =>
  quiet(() => {
    rootOf(lines);
    return played(recordedScript([...lines, ""].join("\n"), context));
  });

const got = (...texts: string[]) => ({ texts, errors: [] });

const inScene = (...body: string[]) => ["scene start", ...body.map((line) => `  ${line}`), "end"];

describe("a scene's local of a stdlib name", () => {
  test.for<[string, string[], string]>([
    [
      "a function name",
      inScene(
        "local type = function(v) return 'custom' end",
        "local f = type",
        "Got {f(7)} {type(7)}.",
      ),
      "Got custom custom.",
    ],
    [
      "a namespace",
      inScene("local math = { abs = function(v) return 77 end }", "Got {math.abs(-3)}."),
      "Got 77.",
    ],
    [
      "tostring",
      inScene("local tostring = function(v) return 'custom' end", "Got {tostring(7)}."),
      "Got custom.",
    ],
  ])("hides the library from a direct call written after it (%s)", ([_, lines, expected], context) => {
    expect(play(lines, context)).toEqual(got(expected));
  });

  test("hides the library from a direct call in a local function written after it", (context) => {
    expect(
      play(
        inScene(
          "local type = function(v) return 'custom' end",
          "local math = { abs = function(v) return 77 end }",
          "local function g()",
          "  return type(7) .. ' ' .. math.abs(-3)",
          "end",
          "Got {g()}.",
        ),
        context,
      ),
    ).toEqual(got("Got custom 77."));
  });

  test("leaves the builtin to a call written before it", (context) => {
    expect(
      play(
        inScene(
          "Before {type(7)} {math.abs(-3)}.",
          "local type = function(v) return 'custom' end",
          "local math = { abs = function(v) return 77 end }",
          "After {type(7)} {math.abs(-3)}.",
        ),
        context,
      ),
    ).toEqual(got("Before number 3.", "After custom 77."));
  });

  test("hides the library from a direct call in a closure written after it", (context) => {
    expect(
      play(
        inScene(
          "local type = function(v) return 'custom' end",
          "local math = { abs = function(v) return 77 end }",
          "local c = function() return type(7) .. ' ' .. math.abs(-3) end",
          "Got {c()}.",
        ),
        context,
      ),
    ).toEqual(got("Got custom 77."));
  });

  test("hides the library from the call shorthand written after it", (context) => {
    expect(
      play(inScene("local type = function() return 'custom' end", "Got {{type}}."), context),
    ).toEqual(got("Got custom."));
  });

  test("hides a library member named like a builtin method from a dot call", (context) => {
    expect(
      play(
        inScene(
          "local string = { upper = function(s) return 'mine' end }",
          "Got {string.upper('a')}.",
        ),
        context,
      ),
    ).toEqual(got("Got mine."));
  });

  test("hides the library from a direct call inside the block of the scene that declares it", (context) => {
    expect(
      play(
        inScene(
          "if true then",
          "  local type = function(v) return 'custom' end",
          "  local f = type",
          "  Got {f(7)} {type(7)}.",
          "end",
        ),
        context,
      ),
    ).toEqual(got("Got custom custom."));
  });

  test("leaves the builtin to a top-level function", (context) => {
    expect(
      play(
        [
          "function g()",
          "  return type(7) .. ' ' .. math.abs(-3)",
          "end",
          ...inScene(
            "local type = function(v) return 'custom' end",
            "local math = { abs = function(v) return 77 end }",
            "Got {g()}.",
          ),
        ],
        context,
      ),
    ).toEqual(got("Got number 3."));
  });
});

describe("a function's local of a stdlib name", () => {
  test("hides the library from a direct call in its scope", (context) => {
    expect(
      play(
        [
          "function g()",
          "  local before = type(7)",
          "  local type = function(v) return 'custom' end",
          "  local math = { abs = function(v) return 77 end }",
          "  return before .. ' ' .. type(7) .. ' ' .. math.abs(-3)",
          "end",
          ...inScene("Got {g()}."),
        ],
        context,
      ),
    ).toEqual(got("Got number custom 77."));
  });
});

describe("a function's local of a stdlib name out of scope at the call", () => {
  const outer = (...g: string[]) => [
    "function outer()",
    "  local math = { abs = function(v) return 77 end }",
    "  local type = function(v) return 'custom' end",
    ...g.map((line) => `  ${line}`),
    "  return g()",
    "end",
    ...inScene("Got {outer()}."),
  ];

  test("leaves the outer local to a call written before it", (context) => {
    expect(
      play(
        outer(
          "local function g()",
          "  local f = math.abs",
          "  local result = tostring(f(-3)) .. ' ' .. tostring(math.abs(-3)) .. ' ' .. type(7)",
          "  local math = {}",
          "  local type = 1",
          "  return result",
          "end",
        ),
        context,
      ),
    ).toEqual(got("Got 77 77 custom."));
  });

  test("leaves the outer local to a call after the block that declared it", (context) => {
    expect(
      play(
        outer(
          "local function g()",
          "  do",
          "    local math = {}",
          "    local type = 1",
          "  end",
          "  return tostring(math.abs(-3)) .. ' ' .. type(7)",
          "end",
        ),
        context,
      ),
    ).toEqual(got("Got 77 custom."));
  });

  test("leaves the outer local to a closure written before it", (context) => {
    expect(
      play(
        outer(
          "local function g()",
          "  local c = function() return tostring(math.abs(-3)) .. ' ' .. type(7) end",
          "  local math = {}",
          "  local type = 1",
          "  return c()",
          "end",
        ),
        context,
      ),
    ).toEqual(got("Got 77 custom."));
  });

  test("leaves the builtin to a call written before it with no outer local", (context) => {
    expect(
      play(
        [
          "function g()",
          "  local before = tostring(math.abs(-3)) .. ' ' .. type(7)",
          "  local math = {}",
          "  local type = 1",
          "  return before",
          "end",
          ...inScene("Got {g()}."),
        ],
        context,
      ),
    ).toEqual(got("Got 3 number."));
  });
});

describe("an incremental compile", () => {
  const base = [
    "store n = 0",
    ...inScene("Got {type(7)} {math.abs(-3)}."),
    "",
  ].join("\n");
  const locals = [
    "  local type = function(v) return 'custom' end",
    "  local math = { abs = function(v) return 77 end }",
  ].join("\n");

  const expectCold = (edits: [string, string][], expected: string[]) => {
    const session = programSession(base);
    let root = session.root;
    for (const [before, after] of edits) {
      root = session.edit(before, after);
    }
    const cold = run([session.text]);
    expect(quiet(() => shown(root))).toEqual(cold);
    expect(programListing(root)).toEqual(programListing(rootOf([session.text])));
    expect(cold.texts).toEqual(expected);
  };

  test("shows what a cold compile shows with locals of the names inserted above the calls", () => {
    expectCold([["scene start", `scene start\n${locals}`]], ["Got custom 77."]);
  });

  test("shows what a cold compile shows with the locals the calls read removed", () => {
    expectCold(
      [
        ["scene start", `scene start\n${locals}`],
        [`\n${locals}`, ""],
      ],
      ["Got number 3."],
    );
  });
});

function diagnosticsFor(source: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: "inmemory:///main.sd",
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ],
  });
  const result = compiler.compile({
    textDocument: { uri: "inmemory:///main.sd" },
  });
  const out: string[] = [];
  for (const docDiagnostics of Object.values(result.program.diagnostics ?? {})) {
    for (const d of docDiagnostics) {
      const raw = (d as any).message;
      out.push(typeof raw === "string" ? raw : raw?.value ?? JSON.stringify(d));
    }
  }
  return out;
}

const arityWarnings = (lines: string[]) =>
  quiet(() => diagnosticsFor([...lines, ""].join("\n"))).filter((m) =>
    m.includes("should take"),
  );

describe("the arity of a stdlib namespace member's call", () => {
  test("is not the builtin's when the script replaces the namespace", () => {
    expect(
      arityWarnings([
        "function none()",
        "end",
        ...inScene(
          'math = { abs = function(a, b) return tostring(a) .. "/" .. tostring(b) end }',
          "Two literals give {math.abs(1, 2)}.",
          "Nothing then two gives {math.abs(none(), 2)}.",
          "One gives {math.abs(1)}.",
        ),
      ]),
    ).toEqual([]);
  });

  test("is not the builtin's when a function replaces the namespace", () => {
    expect(
      arityWarnings([
        "function setup()",
        "  math = { abs = function(a, b) return a end }",
        "end",
        ...inScene("& setup()", "Got {math.abs(1, 2)}."),
      ]),
    ).toEqual([]);
  });

  test("follows an edit that adds, then removes, the replacement", () => {
    const replacement = "  math = { abs = function(a, b) return a end }\n";
    const session = programSession("store n = 0\nscene start\n  Got {math.abs(1, 2)}.\nend\n");
    const warnings = () =>
      Object.values(session.program.diagnostics ?? {})
        .flat()
        .map((d) => (typeof d.message === "string" ? d.message : d.message.value))
        .filter((m) => m.includes("should take"));
    expect(warnings()).toEqual(["math.abs should take 1 parameter, got 2"]);
    session.edit("scene start\n", `scene start\n${replacement}`);
    expect(warnings()).toEqual([]);
    session.edit(replacement, "");
    expect(warnings()).toEqual(["math.abs should take 1 parameter, got 2"]);
  });

  test("is not the builtin's when a local hides the namespace", () => {
    expect(
      arityWarnings(
        inScene("local math = { abs = function(a, b) return a end }", "Got {math.abs(1, 2)}."),
      ),
    ).toEqual([]);
  });

  test("is the builtin's when the script writes only the member", () => {
    expect(
      arityWarnings(
        inScene("math.abs = function(a, b) return a end", "Got {math.abs(1, 2)}."),
      ),
    ).toEqual(["math.abs should take 1 parameter, got 2"]);
  });

  test("is the builtin's when nothing replaces it", () => {
    expect(arityWarnings(inScene("Got {math.abs(1, 2)}."))).toEqual([
      "math.abs should take 1 parameter, got 2",
    ]);
  });

  test("is the builtin's when a call is written before a local of the namespace", () => {
    expect(
      arityWarnings(
        inScene("Got {math.abs(1, 2)}.", "local math = { abs = function(a, b) return a end }"),
      ),
    ).toEqual(["math.abs should take 1 parameter, got 2"]);
  });
});

describe("a deprecated stdlib call", () => {
  const deprecations = (lines: string[]) =>
    quiet(() => diagnosticsFor([...lines, ""].join("\n"))).filter((m) =>
      m.includes("is deprecated"),
    );

  test("keeps its hint with no local of the name", () => {
    expect(deprecations(inScene("Got {math.pow(2, 3)} {table.getn({1})}."))).toHaveLength(2);
  });

  test("keeps its hint when written before a local of the namespace", () => {
    expect(
      deprecations(
        inScene("Got {math.pow(2, 3)}.", "local math = { pow = function(a, b) return 1 end }"),
      ),
    ).toHaveLength(1);
  });

  test("has none when a local hides the namespace", () => {
    expect(
      deprecations(
        inScene("local math = { pow = function(a, b) return 1 end }", "Got {math.pow(2, 3)}."),
      ),
    ).toEqual([]);
  });
});
