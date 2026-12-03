import { describe, expect, it } from "vitest";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import { describeInstruction } from "../../src/program/BinaryProgramWriter";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/program/ProgramStory";
import { chunkId } from "../../src/program/ProgramChunk";
import { compileScript, MAIN_URI, programCompiler, storyBeats } from "./programHarness";
import { DiagnosticSeverity } from "../../src/compiler/types/SparkDiagnostic";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";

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
  let program = c.compile().program;
  let root = program.chunks!;
  const recompile = (find: string, replace: string) => {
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
    program = c.compile().program;
    return program;
  };
  return {
    get root() {
      return root;
    },
    get program() {
      return program;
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
    recompile,
    edit(find: string, replace: string) {
      expect(recompile(find, replace).chunks).toBeDefined();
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
      "define hero as character with",
      '  name = "Hero"',
      "end",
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
      "CallStd __def/3",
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
    expect(actual).toHaveProperty("$typewriter_typewriter");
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
    const shadowing = `define action as typewriter with\n  letter_pause = 0.5\nend\n${LINE}`;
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
    const s = session(WARNING_SCRIPT.replace("scene start\n", "scene start\n  Hello.\n"));
    const story = new ProgramStory(s.root);
    const next = s.edit("  Hello.", "  Hello there.");
    expect(next).not.toBe(story.root);
    expect(s.build.declarationsChanged).toBe(false);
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
    const s = session(WARNING_SCRIPT);
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    const runs = s.store.initializerRuns;
    s.edit("scene start\n", "scene start\n  Hello.\n");
    expect(s.build.declarationsChanged).toBe(false);
    expect(s.store.initializerRuns).toBe(runs);
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    s.edit("function trigger()", "\nfunction trigger()");
    expect(s.store.initializerRuns).toBe(runs);
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(6)]);
  });

  it("clears an initializer's warning once an edit removes it", () => {
    const s = session(WARNING_SCRIPT);
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    s.edit("continues = true", "continues = false");
    expect(reportsOf(s.program)).toEqual([]);
  });

  it("keeps an initializer's warning while an edit elsewhere leaves the script with no program", () => {
    const s = session(
      WARNING_SCRIPT.replace("scene start\n", "store scores = { 1 }\n\nscene start\n  Hello.\n"),
    );
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    const broken = s.recompile("  Hello.", "  You have {LIST_COUNT(scores)}.");
    expect(broken.chunks).toBeUndefined();
    expect(reportsOf(broken).filter(({ severity }) => severity === DiagnosticSeverity.Warning)).toEqual([
      JOIN_WARNING_AT(5),
    ]);
    const extended = s.recompile(
      "  You have {LIST_COUNT(scores)}.\nend\n",
      "  You have {LIST_COUNT(scores)}.\nend\n\nfunction unused()\n  return 1\nend\n",
    );
    expect(extended.chunks).toBeUndefined();
    expect(
      reportsOf(extended).filter(
        ({ severity, message }) => severity === DiagnosticSeverity.Warning && message === JOIN_WARNING_AT(5).message,
      ),
    ).toEqual([JOIN_WARNING_AT(5)]);
    s.edit("  You have {LIST_COUNT(scores)}.\nend\n\nfunction unused()\n  return 1\nend\n", "  Hello.\nend\n");
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
  });

  it("clears an initializer's warning once an edit removes its cause, while an edit elsewhere leaves no program", () => {
    const s = session(
      WARNING_SCRIPT.replace("scene start\n", "store scores = { 1 }\n\nscene start\n  Hello.\n"),
    );
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    expect(s.recompile("  Hello.", "  You have {LIST_COUNT(scores)}.").chunks).toBeUndefined();
    const fixed = s.recompile("continues = true", "continues = false");
    expect(fixed.chunks).toBeUndefined();
    expect(reportsOf(fixed).filter(({ severity }) => severity === DiagnosticSeverity.Warning)).toEqual([]);
  });

  it("keeps the last program's initializer warning through a failed compile and a later edit that leaves no program", () => {
    const s = session(
      WARNING_SCRIPT.replace("scene start\n", "store scores = { 1 }\n\nscene start\n  Hello.\n"),
    );
    expect(reportsOf(s.program)).toEqual([JOIN_WARNING_AT(5)]);
    const { error } = console;
    console.error = () => {};
    try {
      const failed = s.recompile(
        "continues = true})\n  return 0\nend\n\nstore a = trigger()\n",
        "continues = false})\n  return 0\nend\n\nstore a = trigger()\nstore bad = 1 // nil\n",
      );
      expect(failed.chunks).toBeUndefined();
    } finally {
      console.error = error;
    }
    const broken = s.recompile(
      "continues = false})\n  return 0\nend\n\nstore a = trigger()\nstore bad = 1 // nil\n\nstore scores = { 1 }\n\nscene start\n  Hello.",
      "continues = true})\n  return 0\nend\n\nstore a = trigger()\n\nstore scores = { 1 }\n\nscene start\n  You have {LIST_COUNT(scores)}.",
    );
    expect(broken.chunks).toBeUndefined();
    expect(reportsOf(broken).filter(({ severity }) => severity === DiagnosticSeverity.Warning)).toEqual([
      JOIN_WARNING_AT(5),
    ]);
  });
});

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
