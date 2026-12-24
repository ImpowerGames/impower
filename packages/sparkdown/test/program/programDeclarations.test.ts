import { describe, expect, it } from "vitest";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import type { Vm } from "../../src/vm";
import { chunkId } from "../../src/program/ProgramChunk";
import { compileScript, MAIN_URI, programCompiler, programSession, storyBeats } from "./programHarness";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { storyOf } from "../tsVmInternals";

function posAt(text: string, offset: number) {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, character: offset - lineStart };
}

function session(initial: string) {
  const c = programCompiler({ [MAIN_URI]: initial });
  let text = initial;
  let version = 1;
  let root = c.compile().program.chunks!;
  return {
    get root() {
      return root;
    },
    get text() {
      return text;
    },
    get store() {
      return c.compiler.chunkStore!;
    },
    get build() {
      return c.compiler.lastProgramBuild!;
    },
    edit(find: string, replace: string) {
      const offset = text.indexOf(find);
      expect(offset, `"${find}" is in the script`).toBeGreaterThanOrEqual(0);
      version += 1;
      c.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [
          {
            range: {
              start: posAt(text, offset),
              end: posAt(text, offset + find.length),
            },
            text: replace,
          },
        ],
      });
      text = text.slice(0, offset) + replace + text.slice(offset + find.length);
      const program = c.compile().program;
      expect(program.chunks).toBeDefined();
      root = program.chunks!;
      return root;
    },
  };
}

const declarationCode = (root: ProgramRoot): string[][] => {
  const reader = new BinaryProgramReader(root);
  return root.declarations(MAIN_URI)!.arrays.chunks.map((chunk) =>
    [...reader.instructions(chunk)].map(({ offset }) =>
      describeInstruction(chunk, offset, root.table),
    ),
  );
};

const globalsOf = (
  story: { variablesState: { $: (name: string) => unknown } },
  names: readonly string[],
) => Object.fromEntries(names.map((name) => [name, story.variablesState.$(name)]));

const coldGlobals = (text: string, names: readonly string[]) => {
  const { program } = compileScript(text);
  return globalsOf(new ProgramStory(program.chunks!), names);
};

const everyGlobal = (story: { variablesState: object }): Record<string, unknown> => {
  const plain = (value: unknown, path: readonly unknown[] = []): unknown => {
    const inner = (value as { valueObject?: unknown } | undefined)?.valueObject;
    if (!(inner instanceof Map)) {
      return inner;
    }
    if (path.includes(inner)) {
      return "(cycle)";
    }
    return Object.fromEntries(
      [...inner].map(([key, entry]) => [key, plain(entry, [...path, inner])]),
    );
  };
  const globals = (story.variablesState as unknown as {
    _globalVariables: Map<string, unknown>;
  })._globalVariables;
  return Object.fromEntries([...globals].map(([name, value]) => [name, plain(value)]));
};

describe("the declaration sequence", () => {
  it("holds a chunk for each declaration statement, run in the order the story initializes the globals", () => {
    const text = [
      "store a = 1",
      "store b = a + 1",
      "const C = 3",
      "define character.hero {",
      '  name = "Hero"',
      "}",
      "scene start",
      "  Line {b}.",
      "end",
      "",
    ].join("\n");
    const root = compileScript(text).program.chunks!;
    const code = declarationCode(root);
    expect(code.slice(0, 3)).toEqual([
      ["Int 1", "SetVar a flags 3"],
      ["GetVar a", "Int 1", "Native +/2", "SetVar b flags 3"],
      ["Int 3", "SetVar C flags 3"],
    ]);
    expect(code[3]).toEqual([
      'Str "name"',
      'Str "Hero"',
      "MakeTable 1",
      'Str "hero"',
      'Str "character"',
      'Str ""',
      "CallStd __def/4",
      "SetVar $character_hero flags 3",
    ]);
    expect(root.flowNamed("start")!.arrays.chunks).toHaveLength(2);
    const declared = (chunk: Int32Array) =>
      declarationCode(root)[root.declarations(MAIN_URI)!.arrays.chunks.indexOf(chunk)]!
        .at(-1)!
        .replace(/^SetVar (\S+) flags 3$/, "$1");
    expect(root.declarations(MAIN_URI)!.arrays.chunks.map(declared)).toEqual([
      "a",
      "b",
      "C",
      "$character_hero",
    ]);
    expect(root.initialization.map(declared)).toEqual(["C", "a", "b", "$character_hero"]);
    const story = new ProgramStory(root);
    expect(story.declarationsRun).toBe(4);
    expect(globalsOf(story, ["a", "b", "C"])).toEqual({ a: 1, b: 2, C: 3 });
  });

  it("declares the builtins' globals, with their values, before the script's own", () => {
    const text = "store count = 1\nscene start\n  Hello {count}.\nend\n";
    const config = { seedBuiltinsIntoStory: true };
    const { program } = compileScript(text, { ...config });
    expect(program.chunks).toBeDefined();
    const actual = everyGlobal(new ProgramStory(program.chunks!));
    expect(Object.keys(actual).length).toBeGreaterThan(300);
    expect(actual).toMatchObject({
      typewriter: { letter_pause: 0, phrase_pause_scale: 5, em_dash_pause_scale: 16 },
      $synth_typewriter: { shape: "tangent", pitch: { frequency: 3465 } },
    });
    expect(actual["typewriter"]).not.toHaveProperty("shape");
    expect(actual).not.toHaveProperty("$typewriter_typewriter");
    expect(Object.keys(actual).slice(0, 4)).toEqual(["metadata", "world", "config", "$config_ui"]);
    expect(Object.keys(actual).at(-1)).toBe("count");
    expect(actual).toMatchObject({
      world: { src: "" },
      $config_typecheck: { mode: "nonstrict" },
      video: { src: "" },
      count: 1,
    });
  });

  it("emits a builtin's declaration again when an author's declaration shadows it or stops shadowing it", () => {
    const LINE = "scene start\n  Line.\nend\n";
    const c = programCompiler(
      { [MAIN_URI]: LINE },
      { seedBuiltinsIntoStory: true },
    );
    let text = LINE;
    let version = 1;
    const edit = (next: string) => {
      version += 1;
      c.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [{ range: { start: posAt(text, 0), end: posAt(text, text.length) }, text: next }],
      });
      text = next;
      return c.compile().program;
    };
    const cold = () => {
      const { program } = compileScript(text, { seedBuiltinsIntoStory: true });
      return everyGlobal(new ProgramStory(program.chunks!));
    };
    c.compile();
    const shadowing = `define typewriter.action {\n  letter_pause = 0.5\n}\n${LINE}`;
    for (const next of [shadowing, LINE, shadowing]) {
      const program = edit(next);
      expect(program.chunks).toBeDefined();
      expect(everyGlobal(new ProgramStory(program.chunks!))).toEqual(cold());
    }
  });

  it("runs no initializer for a compile that re-emitted only statements of flows", () => {
    const s = session(
      [
        "store a = 1",
        "scene start",
        "  Hello {a}.",
        "  if a > 0 then",
        "    Positive.",
        "  end",
        "end",
        "",
      ].join("\n"),
    );
    const runs = s.store.initializerRuns;
    expect(runs).toBe(1);
    const declarations = s.root.declarations(MAIN_URI)!.arrays;
    s.edit("Hello {a}.", "Hi {a}.");
    s.edit("Positive.", "Plus.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(s.build.declarationsChanged).toBe(false);
    expect(s.store.initializerRuns).toBe(runs);
    expect(s.root.declarations(MAIN_URI)!.arrays).toBe(declarations);
  });

  it("runs every declaration again when an initializer changes, so a global that reads it gets a cold compile's value", () => {
    const s = session(
      [
        "store a = 1",
        "store b = a + 1",
        "store c = 10",
        "scene start",
        "  Values {a} {b} {c}.",
        "end",
        "",
      ].join("\n"),
    );
    const runs = s.store.initializerRuns;
    const [aChunk, bChunk, cChunk] = s.root.declarations(MAIN_URI)!.arrays.chunks;
    s.edit("store a = 1", "store a = 5");
    const [aAfter, bAfter, cAfter] = s.root.declarations(MAIN_URI)!.arrays.chunks;
    expect(aAfter).not.toBe(aChunk);
    expect(bAfter).toBe(bChunk);
    expect(cAfter).toBe(cChunk);
    expect(s.build.declarationsChanged).toBe(true);
    expect(s.store.initializerRuns).toBe(runs + 1);
    const names = ["a", "b", "c"];
    expect(globalsOf(new ProgramStory(s.root), names)).toEqual({ a: 5, b: 6, c: 10 });
    expect(globalsOf(new ProgramStory(s.root), names)).toEqual(coldGlobals(s.text, names));
  });

  it("runs every declaration again when a function changes", () => {
    const s = session(
      ["store g = f()", "scene start", "  Line {g}.", "end", "", "function f()", "  return 1", "end", ""].join("\n"),
    );
    expect(globalsOf(new ProgramStory(s.root), ["g"])).toEqual({ g: 1 });
    const runs = s.store.initializerRuns;
    s.edit("return 1", "return 2");
    expect(s.build.declarationsChanged).toBe(true);
    expect(s.store.initializerRuns).toBe(runs + 1);
    expect(globalsOf(new ProgramStory(s.root), ["g"])).toEqual(coldGlobals(s.text, ["g"]));
    expect(globalsOf(new ProgramStory(s.root), ["g"])).toEqual({ g: 2 });
  });

  it("gives every global a cold compile's value through a series of edits", () => {
    const s = session(
      [
        "store a = 1",
        "store b = a * 2",
        "const K = 4",
        "const L = K + 1",
        "scene start",
        "  Line {a} {b} {L}.",
        "end",
        "",
      ].join("\n"),
    );
    const names = ["a", "b", "K", "L"];
    for (const [find, replace] of [
      ["store a = 1", "store a = 3"],
      ["const K = 4", "const K = 7"],
      ["store b = a * 2", "store b = a * 2 + K"],
      ["Line {a}", "Line: {a}"],
    ] as const) {
      s.edit(find, replace);
      expect(globalsOf(new ProgramStory(s.root), names)).toEqual(coldGlobals(s.text, names));
    }
    expect(globalsOf(new ProgramStory(s.root), names)).toEqual({ a: 3, b: 13, K: 7, L: 8 });
  });
});

describe("a bad initializer", () => {
  const diagnostics = (text: string) => {
    const { program } = compileScript(text);
    return Object.values(program.diagnostics ?? {})
      .flat()
      .map((d) => ({
        line: d.range.start.line,
        message: typeof d.message === "string" ? d.message : d.message.value,
      }));
  };

  it("stops the declarations at a chunk the root cannot place, and names it", () => {
    const { program } = compileScript("store a = 1\nstore b = 2\nscene start\n  Hello {a} {b}.\nend\n", {
    });
    const root = program.chunks!;
    expect(root.initialization).toHaveLength(2);
    const unplaced = chunkId(root.initialization[1]!);
    const broken: ProgramRoot = Object.create(root);
    broken.position = (id, near) => (id === unplaced ? undefined : root.position(id, near));
    expect(() => new ProgramStory(broken)).toThrow(
      `The program has no place for declaration chunk ${unplaced}.`,
    );
  });

  it("reports a constant that reads a variable at the constant's line", () => {
    const text = "store y = 2\nconst C = y + 1\nscene start\n  Hello.\nend\n";
    const reported = diagnostics(text);
    expect(reported).toEqual([
      { line: 1, message: "A const must be initialized to a constant expression; `y` is not a const." },
    ]);
  });

  it("raises an initializer's error from the compile, which emits no program", () => {
    const text = 'const A = 2\nconst C = A * 3 + "x"\nscene start\n  Hello.\nend\n';
    const compiled = () => {
      const { warn, error } = console;
      const logged: string[] = [];
      console.warn = console.error = (...args: unknown[]) => {
        logged.push(String(args[0]));
      };
      try {
        const { program } = compileScript(text);
        return { program, logged };
      } finally {
        console.warn = warn;
        console.error = error;
      }
    };
    const result = compiled();
    expect(result.program.chunks).toBeUndefined();
    expect(result.logged).toEqual([
      "Error: attempt to perform arithmetic (add) on number and string",
    ]);
  });

  it("reports an initializer's error at the initializer's line", () => {
    const text = 'const A = 2\nconst C = A * 3 + "x"\nscene start\n  Hello.\nend\n';
    const { error } = console;
    console.error = () => {};
    try {
      expect(diagnostics(text)).toEqual([
        {
          line: 1,
          message:
            "The compile stopped at this statement, so no program was made: attempt to perform arithmetic (add) on number and string",
        },
      ]);
    } finally {
      console.error = error;
    }
  });

  it("reports an initializer's warning at the initializer's line and still emits the program", () => {
    const { program } = compileScript(WARNING_SCRIPT);
    expect(program.chunks).toBeDefined();
    expect(reportsOf(program)).toEqual([JOIN_WARNING_AT(5)]);
  });

  it("plays a program whose initializer warned, leaving the warning to the compile", () => {
    const { program } = compileScript(WARNING_SCRIPT.replace("scene start\n", "scene start\n  Played.\n"));
    const { beats, errors } = storyBeats(new ProgramStory(program.chunks!));
    expect(beats.map((beat) => beat.text)).toEqual(["Played.\n"]);
    expect(errors).toEqual([]);
  });

  it("lets a story built from a program whose initializer warned carry its declarations to the next program", () => {
    const s = programSession(WARNING_SCRIPT.replace("scene start\n", "scene start\n  Hello.\n"));
    const story = new ProgramStory(s.root);
    const next = s.edit("  Hello.", "  Hello there.");
    expect(next).not.toBe(story.root);
    expect(s.compiler.lastProgramBuild!.declarationsChanged).toBe(false);
    expect(story.declarationsFor(next)).not.toBeNull();
  });

  it("leaves a starting value's warning to the compile when a story resets under an error handler", () => {
    const { program } = compileScript(WARNING_SCRIPT);
    const story = new ProgramStory(program.chunks!);
    const handled: string[] = [];
    story.onError = (message) => {
      handled.push(message);
    };
    story.ResetState();
    expect(story.declarationsRun).toBeGreaterThan(0);
    expect(handled).toEqual([]);
  });

  it("reports an initializer's warning and a later initializer's error, and stops", () => {
    const text = `${WARNING_SCRIPT}store b = a * 3 + "x"\n`;
    const { error } = console;
    console.error = () => {};
    try {
      const { program } = compileScript(text);
      expect(program.chunks).toBeUndefined();
      expect(reportsOf(program)).toEqual([
        JOIN_WARNING_AT(5),
        {
          line: 9,
          severity: DiagnosticSeverity.Error,
          message:
            "The compile stopped at this statement, so no program was made: attempt to perform arithmetic (add) on number and string",
        },
      ]);
    } finally {
      console.error = error;
    }
  });

  it("keeps an initializer's warning through recompiles that do not rerun the initializers", () => {
    const s = programSession(WARNING_SCRIPT);
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    const runs = s.compiler.chunkStore!.initializerRuns;
    s.edit("scene start\n", "scene start\n  Hello.\n");
    expect(s.compiler.lastProgramBuild!.declarationsChanged).toBe(false);
    expect(s.compiler.chunkStore!.initializerRuns).toBe(runs);
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    s.edit("function trigger()", "\nfunction trigger()");
    expect(s.compiler.chunkStore!.initializerRuns).toBe(runs);
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(6)]);
  });

  it("clears an initializer's warning once an edit removes it", () => {
    const s = programSession(WARNING_SCRIPT);
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    s.edit("continues = true", "continues = false");
    expect(reportsOf(s.program)).toEqual([]);
  });

  it("reports no initializer warning while an edit elsewhere leaves the script with no program, and reports it again with the next program", () => {
    const s = programSession(
      WARNING_SCRIPT.replace("scene start\n", "store scores = { 1 }\n\nscene start\n  Hello.\n"),
    );
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    s.edit("  Hello.", "  You have {LIST_COUNT(scores)}.");
    const broken = s.program;
    expect(broken.chunks).toBeUndefined();
    expect(reportsOf(broken).filter(({ severity }) => severity === DiagnosticSeverity.Warning)).toEqual([]);
    const runs = s.compiler.chunkStore!.initializerRuns;
    s.edit("  You have {LIST_COUNT(scores)}.", "  Hello.");
    expect(s.compiler.chunkStore!.initializerRuns).toBe(runs);
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
  });});

const WARNING_SCRIPT =
  'function trigger()\n  display({text = "A", continues = true})\n  return 0\nend\n\nstore a = trigger()\n\nscene start\nend\n';

const JOIN_WARNING_AT = (line: number) => ({
  line,
  severity: DiagnosticSeverity.Warning,
  message:
    "This starting value raised a warning when it ran: This line begins with `..`, but the line shown before it does not end with `..`, so it does not join it.",
});

const reportsOf = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => ({
      line: d.range.start.line,
      severity: d.severity,
      message: typeof d.message === "string" ? d.message : d.message.value,
    }));

const DECLARING_SCRIPT = [
  "store a = 1",
  "const K = 2",
  "define character.hero {",
  '  name = "Hero"',
  "}",
  "store g = f()",
  "scene start",
  "  Line {a} {K} {g}.",
  "end",
  "",
  "function f()",
  "  return 1",
  "end",
  "",
].join("\n");

const quietly = <T>(run: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const rootHeldBy = (vm: Vm | undefined): ProgramRoot => storyOf(vm!).root;

const coldReports = (text: string) => reportsOf(quietly(() => compileScript(text)).program);

describe("the declaration VM a chunk store keeps between compiles", () => {
  it("is updated in place when a store, const, define or top-level function changes, and stands on the committed root", () => {
    const s = programSession(DECLARING_SCRIPT);
    const store = s.compiler.chunkStore!;
    const vm = store.declarationVm;
    expect(vm).toBeDefined();
    expect(rootHeldBy(vm)).toBe(store.current);
    const edits: [string, string][] = [
      ["store a = 1", "store a = 3"],
      ["const K = 2", "const K = 4"],
      ['  name = "Hero"', '  name = "Heroine"'],
      ["  return 1", "  return 5"],
    ];
    for (const [find, replace] of edits) {
      const runs = store.initializerRuns;
      const root = s.edit(find, replace);
      expect(root, find).toBeDefined();
      expect(s.compiler.lastProgramBuild!.declarationsChanged, find).toBe(true);
      expect(store.initializerRuns, find).toBe(runs + 1);
      expect(store.declarationVm, find).toBe(vm);
      expect(rootHeldBy(vm), find).toBe(root);
      expect(vm!.global("g"), find).toEqual(
        expect.objectContaining({ ok: true }),
      );
    }
    expect(globalsOf(new ProgramStory(store.current!), ["a", "K", "g"])).toEqual({
      a: 3,
      K: 4,
      g: 5,
    });
    expect(reportsOf(s.program)).toEqual(coldReports(s.text));
  });

  it("is built again after the table is reseeded, on the reseeded root", () => {
    const s = programSession(DECLARING_SCRIPT);
    const store = s.compiler.chunkStore!;
    const vm = store.declarationVm;
    s.edit("store a = 1", "store a = 2");
    expect(store.declarationVm).toBe(vm);
    s.reseed();
    expect(store.declarationVm).toBeUndefined();
    const root = s.edit("store a = 2", "store a = 7");
    expect(root.generation).toBe(rootHeldBy(vm).generation + 1);
    const rebuilt = store.declarationVm;
    expect(rebuilt).toBeDefined();
    expect(rebuilt).not.toBe(vm);
    expect(rootHeldBy(rebuilt)).toBe(root);
    expect(globalsOf(new ProgramStory(root), ["a", "g"])).toEqual(
      coldGlobals(s.text, ["a", "g"]),
    );
    const next = s.edit("store a = 7", "store a = 8");
    expect(store.declarationVm).toBe(rebuilt);
    expect(rootHeldBy(rebuilt)).toBe(next);
    expect(reportsOf(s.program)).toEqual(coldReports(s.text));
  });

  it("reports a cold compile's initializer errors and warnings through a regression, a fix and a revert", () => {
    const s = programSession(`${WARNING_SCRIPT}store b = 1\n`);
    const vm = s.compiler.chunkStore!.declarationVm;
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    const steps: [string, string][] = [
      ["store b = 1", 'store b = a * 3 + "x"'],
      ['store b = a * 3 + "x"', "store b = a * 3"],
      ["continues = true", "continues = false"],
      ["store b = a * 3", 'store b = a * 3 + "x"'],
      ["continues = false", "continues = true"],
      ['store b = a * 3 + "x"', "store b = 1"],
    ];
    const outcomes: string[] = [];
    for (const [find, replace] of steps) {
      s.edit(find, replace);
      expect(reportsOf(s.program), replace).toEqual(coldReports(s.text));
      outcomes.push(
        s.program.chunks
          ? `program, ${reportsOf(s.program).length} warning`
          : "error",
      );
    }
    expect(outcomes).toEqual([
      "error",
      "program, 1 warning",
      "program, 0 warning",
      "error",
      "error",
      "program, 1 warning",
    ]);
    expect(s.compiler.chunkStore!.declarationVm).toBe(vm);
    expect(rootHeldBy(vm)).toBe(s.compiler.chunkStore!.current);
  });

  it("is left on the committed root by a preview compile that changes a declaration", () => {
    const s = programSession(DECLARING_SCRIPT);
    const store = s.compiler.chunkStore!;
    const vm = store.declarationVm;
    const committed = store.current;
    const runs = store.initializerRuns;
    const at = s.text.indexOf("store a = 1");
    const preview = quietly(() =>
      s.compiler.previewCompile({
        textDocument: { uri: MAIN_URI, version: 1 },
        contentChanges: [
          {
            range: {
              start: posAt(s.text, at),
              end: posAt(s.text, at + "store a = 1".length),
            },
            text: 'store a = 1 + "x"',
          },
        ],
        root: { uri: MAIN_URI },
      } as never),
    );
    expect(store.initializerRuns).toBe(runs + 1);
    expect(preview.program?.chunks).toBeUndefined();
    expect(store.current).toBe(committed);
    expect(store.declarationVm).toBe(vm);
    expect(rootHeldBy(vm)).toBe(committed);
    const root = s.edit("store a = 1", "store a = 6");
    expect(store.declarationVm).toBe(vm);
    expect(rootHeldBy(vm)).toBe(root);
    expect(globalsOf(new ProgramStory(root), ["a", "g"])).toEqual(
      coldGlobals(s.text, ["a", "g"]),
    );
    expect(reportsOf(s.program)).toEqual(coldReports(s.text));
  });
});
