import { afterEach, describe, expect, it, vi } from "vitest";
import { CallStack } from "../../src/runtime/CallStack";
import type { InkObject } from "../../src/runtime/Object";
import { VariablesState } from "../../src/runtime/VariablesState";
import {
  MultiValue,
  ObjectValue,
  SymbolValue,
  Value,
  ValueType,
  VariablePointerValue,
} from "../../src/runtime/Value";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/program/ProgramStory";
import { exportCount, exportSymbol } from "../../src/program/ProgramChunk";
import {
  compileScript,
  describeRoot,
  errorsOf,
  MAIN_URI,
  programCompiler,
  recordedScript,
  storyBeats,
  type RecordingContext,
} from "./programHarness";

const programBeats = (text: string, context: RecordingContext) => {
  const { program } = compileScript(text);
  expect(program.chunks).toBeDefined();
  return {
    actual: storyBeats(recordedScript(text, context)),
  };
};

const texts = (beats: { text: string }[]) => beats.map((beat) => beat.text);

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
  const change = (find: string, replace: string) => {
    const offset = text.indexOf(find);
    expect(offset, `"${find}" is in the script`).toBeGreaterThanOrEqual(0);
    return {
      range: {
        start: posAt(text, offset),
        end: posAt(text, offset + find.length),
      },
      replace,
      after: text.slice(0, offset) + replace + text.slice(offset + find.length),
    };
  };
  return {
    get root(): ProgramRoot {
      return root;
    },
    get text(): string {
      return text;
    },
    get store() {
      return c.compiler.chunkStore!;
    },
    edit(find: string, replace: string): ProgramRoot {
      const { range, after } = change(find, replace);
      version += 1;
      c.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [{ range, text: replace }],
      });
      text = after;
      const program = c.compile().program;
      expect(program.chunks).toBeDefined();
      root = program.chunks!;
      return root;
    },
    preview(find: string, replace: string): ProgramRoot {
      const { range } = change(find, replace);
      const preview = c.compiler.previewCompile({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [{ range, text: replace }],
        root: { uri: MAIN_URI },
        startFrom: { file: MAIN_URI, line: 0 },
      });
      return preview.program!.chunks!;
    },
  };
}

const cold = (text: string): ProgramRoot =>
  programCompiler({ [MAIN_URI]: text }).compile()
    .program.chunks!;

const entryOf = (root: ProgramRoot, entry: number) =>
  root.flowNamed("start")!.arrays.chunks[entry]!;
const functionOf = (root: ProgramRoot, entry: number) => {
  const chunk = entryOf(root, entry);
  expect(exportCount(chunk)).toBeGreaterThan(0);
  return exportSymbol(chunk, 0);
};

describe("functions on the program engine", () => {
  it("runs a script that calls a function, a closure, a builtin and a define's method", (context) => {
    const { actual } = programBeats(
      [
        "define counter {",
        "  count = 0",
        "  function bump(by)",
        "    self.count = self.count + by",
        "    return self.count",
        "  end",
        "}",
        "",
        "store r = 0",
        "scene start",
        "  r = run(3)",
        "  The result is {r}.",
        "  done",
        "end",
        "",
        "function run(n)",
        "  local total = 0",
        "  local add = function(x) total = total + x end",
        "  for i = 1, n do",
        "    add(i)",
        "  end",
        "  counter:bump(total)",
        "  return string.format(\"%d/%d\", total, counter.count)",
        "end",
      ].join("\n"),
      context,
    );
    expect(texts(actual.beats)).toEqual(["The result is 6/6.\n"]);
  });

  it("returns several values, spreads them into a variadic function and packs its extras", (context) => {
    const { actual } = programBeats(
      [
        "store s = \"\"",
        "scene start",
        "  s = run()",
        "  Got {s}.",
        "  done",
        "end",
        "",
        "function pair()",
        "  return 1, 2",
        "end",
        "",
        "function count(...)",
        "  return select(\"#\", ...)",
        "end",
        "",
        "function run()",
        "  local a, b = pair()",
        "  local packed = table.pack(pair())",
        "  return a .. \",\" .. b .. \",\" .. count(pair()) .. \",\" .. count(a, pair()) .. \",\" .. packed.n",
        "end",
      ].join("\n"),
      context,
    );
    expect(texts(actual.beats)).toEqual(["Got 1,2,2,3,2.\n"]);
  });

  it("reports a function defined inside a block and defines no function", () => {
    const cases: { text: string; errors: [number, string][] }[] = [
      {
        text: "do\n  function run(n)\n    return n * 2\n  end\nend\nscene start\n  Hello.\nend\n",
        errors: [[0, "statement must be inside a scene or branch; the top level holds declarations only"]],
      },
      {
        text: "scene start\n  do\n    function run(n)\n      return n * 2\n    end\n  end\n  Hello.\nend\n",
        errors: [[2, "function declaration must be at the top level"]],
      },
      {
        text: "store y = 0\nscene start\n  if true then\n    function run()\n      y = 5\n    end\n  end\n  Hello {y}.\nend\n",
        errors: [[3, "function declaration must be at the top level"]],
      },
      {
        text: "store n = 0\nscene start\n  for i = 1, 2 do\n    function run()\n      n = n + i\n    end\n  end\n  Hello {n}.\nend\n",
        errors: [[3, "function declaration must be at the top level"]],
      },
    ];
    for (const { text, errors } of cases) {
      const { program } = compileScript(text);
      expect(errorsOf(program)).toEqual(errors);
      expect(new ProgramStory(program.chunks!).HasFunction("run")).toBe(false);
    }
  });

  it("runs a scene a host evaluates as a function", () => {
    const text = [
      "store visits = 0",
      "scene start",
      "  Start.",
      "  done",
      "end",
      "",
      "scene intro",
      "  Hello.",
      "end",
      "",
      "scene counted",
      "  visits = visits + 1",
      "  Visit {visits} of {double(visits)}.",
      "  done",
      "  Never.",
      "end",
      "",
      "scene quiet",
      "end",
      "",
      "function double(n)",
      "  return n * 2",
      "end",
    ].join("\n");
    const evaluations: [string, unknown[]][] = [
      ["intro", []],
      ["counted", []],
      ["counted", []],
      ["quiet", []],
      ["double", [4]],
    ];
    const evaluate = (story: {
      ContinueMaximally(): string;
      HasFunction(name: string): boolean;
      EvaluateFunction(name: string, args: unknown[], output: boolean): unknown;
    }) => [
      story.ContinueMaximally(),
      ...evaluations.map(([name, args]) => ({
        name,
        has: story.HasFunction(name),
        result: story.EvaluateFunction(name, args, true),
      })),
    ];
    const { program } = compileScript(text);
    expect(program.chunks).toBeDefined();
    const actual = evaluate(new ProgramStory(program.chunks!));
    expect(actual).toEqual([
      "Start.\n",
      { name: "intro", has: true, result: { returned: null, output: "Hello.\n" } },
      { name: "counted", has: true, result: { returned: null, output: "Visit 1 of 2.\n" } },
      { name: "counted", has: true, result: { returned: null, output: "Visit 2 of 4.\n" } },
      { name: "quiet", has: true, result: { returned: null, output: "" } },
      { name: "double", has: true, result: { returned: 8, output: "" } },
    ]);
  });
});

const heldValues = (story: ProgramStory): unknown[] => {
  const seen = new Set<unknown>();
  const visit = (value: unknown) => {
    if (value == null || typeof value !== "object" || seen.has(value)) {
      return;
    }
    seen.add(value);
    if (value instanceof ObjectValue) {
      for (const entry of value.value?.values() ?? []) visit(entry);
      visit(value.metatable);
    } else if (value instanceof VariablePointerValue) {
      visit(value.closedValue);
    } else if (value instanceof MultiValue) {
      value.values.forEach(visit);
    } else if (value instanceof SymbolValue) {
      visit(value.value);
    }
  };
  const globals = story.variablesState as unknown as {
    _globalVariables: Map<string, InkObject>;
    _defaultGlobalVariables: Map<string, InkObject> | null;
  };
  for (const value of globals._globalVariables.values()) visit(value);
  for (const value of globals._defaultGlobalVariables?.values() ?? []) visit(value);
  for (const element of story.state.callStack.elements) {
    for (const scope of element.temporaryScopes) {
      for (const value of scope.values()) visit(value);
    }
    element.openUpvalues.forEach(visit);
  }
  story.state.evaluationStack.forEach(visit);
  story.state.outputStream.forEach(visit);
  return [...seen];
};

describe("a function value", () => {
  const text = [
    "store byName = nil",
    "store made = nil",
    "store sorted = \"\"",
    "store proxied = \"\"",
    "store guarded = \"\"",
    "define counter {",
    "  count = 0",
    "  function bump(by)",
    "    self.count = self.count + by",
    "    return self.count",
    "  end",
    "}",
    "scene start",
    "  byName = double",
    "  made = adder(3)",
    "  sorted = sortDescending()",
    "  proxied = viaIndex()",
    "  guarded = viaPcall()",
    "  Values {byName(2)} {made(1)} {sorted} {proxied} {guarded} {counter:bump(5)}.",
    "  done",
    "end",
    "",
    "function double(x) return x * 2 end",
    "function adder(n) return function(x) return x + n end end",
    "function sortDescending()",
    "  local t = {3, 1, 2}",
    "  table.sort(t, function(a, b) return a > b end)",
    "  return table.concat(t, \",\")",
    "end",
    "function viaIndex()",
    "  local t = setmetatable({}, { __index = function(_, key) return key .. \"!\" end })",
    "  return t.hi",
    "end",
    "function viaPcall()",
    "  local ok, message = pcall(function() error(\"no\", 0) end)",
    "  return tostring(ok) .. \":\" .. message",
    "end",
  ].join("\n");

  it("is a symbol value wherever a function value is held", (context) => {
    const { actual } = programBeats(text, context);
    expect(texts(actual.beats)).toEqual(["Values 4 4 3,2,1 hi! false:no 5.\n"]);

    const { program } = compileScript(text);
    const story = new ProgramStory(program.chunks!);
    const pushed: unknown[] = [];
    const push = story.state.PushEvaluationStack.bind(story.state);
    story.state.PushEvaluationStack = (obj: InkObject) => {
      pushed.push(obj, ...(obj instanceof MultiValue ? obj.values : []));
      push(obj);
    };
    storyBeats(story);
    const values = [...pushed, ...heldValues(story)];
    const functionValues = values.filter(
      (value) =>
        value instanceof Value && value.valueType === ValueType.DivertTarget,
    );
    expect(functionValues.filter((value) => !(value instanceof SymbolValue))).toEqual([]);
    expect(story.variablesState.GetVariableWithName("byName")).toBeInstanceOf(
      SymbolValue,
    );
    const made = story.variablesState.GetVariableWithName("made") as ObjectValue;
    expect(made.value!.get("__closure_fn")).toBeInstanceOf(SymbolValue);
    expect(values.filter((value) => value instanceof SymbolValue).length).toBeGreaterThan(3);
  });

  it("that a save of another program holds calls the function of its name, not the one its id names here", (context) => {
    const run = (lines: string[]) => {
      const { program } = compileScript(lines.join("\n"));
      expect(program.chunks).toBeDefined();
      return { story: recordedScript(lines.join("\n"), context), root: program.chunks! };
    };
    const saving = run([
      "store held = 0",
      "scene start",
      "  held = second",
      "  Saved.",
      "  done",
      "end",
      "",
      "function first()",
      "  return 1",
      "end",
      "",
      "function second()",
      "  return 2",
      "end",
    ]);
    expect(saving.story.ContinueMaximally()).toBe("Saved.\n");
    const saved = saving.story.state.toJson();

    const loading = run([
      "store held = 0",
      "scene start",
      "  Loaded.",
      "  done",
      "end",
      "",
      "function first()",
      "  return 1",
      "end",
      "",
      "function extra()",
      "  return 3",
      "end",
      "",
      "function second()",
      "  return 2",
      "end",
      "",
      "function callHeld()",
      "  return held()",
      "end",
    ]);
    const id = (root: ProgramRoot, name: string) => root.table.symbolIds.get(name);
    expect(loading.root.generation).toBe(saving.root.generation);
    expect(id(loading.root, "extra")).toBe(id(saving.root, "second"));
    loading.story.state.LoadJson(saved);
    expect(loading.story.EvaluateFunction("callHeld")).toBe(2);
  });
});

describe("the write barrier", () => {
  const text = [
    "store t = { 1, 2 }",
    "store positioned = { 1, 2 }",
    "store removed = { 1, 2, 3 }",
    "store sorted = { 3, 1, 2 }",
    "store moved = {}",
    "store raw = {}",
    "store stored = {}",
    "store target = {}",
    "store proxied = setmetatable({}, { __newindex = target })",
    "store frozen = {}",
    "store shaped = {}",
    "store cleared = { 1, 2, 3 }",
    "store hinted = { 1, 2, 3 }",
    "store hintedThroughCall = { 1, 2, 3 }",
    "store rawLengthed = { 1, 2, 3 }",
    "store it = string.gmatch(\"a b\", \"%a+\")",
    "store holder = { step = string.gmatch(\"x y\", \"%a+\") }",
    "store n = 0",
    "store m = 0",
    "store count = 0",
    "store counter = makeCounter()",
    "scene start",
    "  One.",
    "  & table.insert(t, 3)",
    "  & table.insert(positioned, 1, 0)",
    "  & table.remove(removed)",
    "  & table.sort(sorted)",
    "  & table.move(sorted, 1, 2, 1, moved)",
    "  & rawset(raw, \"k\", 1)",
    "  stored.k = 1",
    "  proxied.k = 1",
    "  & table.freeze(frozen)",
    "  & setmetatable(shaped, { __index = { x = 1 } })",
    "  & table.clear(cleared)",
    "  n = #hinted",
    "  m = #pairOf(hintedThroughCall)",
    "  & rawlen(rawLengthed)",
    "  & it()",
    "  & holder.step()",
    "  & counter()",
    "  Two {#t} {count} {n}.",
    "  done",
    "end",
    "",
    "function makeCounter()",
    "  local c = 0",
    "  return function()",
    "    c = c + 1",
    "    count = c",
    "  end",
    "end",
    "",
    "function pairOf(x)",
    "  return x, 9",
    "end",
  ].join("\n");
  const changed = [
    "t",
    "positioned",
    "removed",
    "sorted",
    "moved",
    "raw",
    "stored",
    "target",
    "frozen",
    "shaped",
    "cleared",
    "hinted",
    "hintedThroughCall",
    "rawLengthed",
    "it",
  ];

  it("marks each table these builtins change in place, and the closed cell a closure writes, once the statement that changes it runs", (context) => {
    const { actual } = programBeats(text, context);
    expect(texts(actual.beats)).toEqual(["One.\n", "Two 3 1 3.\n"]);

    const { program } = compileScript(text);
    const story = new ProgramStory(program.chunks!);
    const globals = story.variablesState;
    globals.trackWrites = true;
    const table = (name: string) => globals.GetVariableWithName(name) as ObjectValue;
    const cell = () =>
      (table("counter").value!.get("__closure_upvals") as ObjectValue).value!.get(
        "0",
      ) as VariablePointerValue;
    const what = () => ({
      t: table("t").value!.size,
      positioned: [...table("positioned").value!.values()].map(
        (v) => v.valueObject,
      ),
      removed: table("removed").value!.size,
      sorted: [...table("sorted").value!.values()].map((v) => v.valueObject),
      moved: table("moved").value!.size,
      raw: table("raw").value!.size,
      stored: table("stored").value!.size,
      target: table("target").value!.size,
      frozen: table("frozen").isFrozen,
      shaped: table("shaped").metatable !== null,
      cleared: table("cleared").value!.size,
      hint: (table("hinted").value as { __luauBoundary?: number }).__luauBoundary,
      hintThroughCall: (table("hintedThroughCall").value as { __luauBoundary?: number })
        .__luauBoundary,
      rawHint: (table("rawLengthed").value as { __luauBoundary?: number })
        .__luauBoundary,
      cell: (cell().closedValue as { valueObject?: unknown } | null)
        ?.valueObject,
      count: globals.$("count"),
    });

    expect(story.Continue()).toBe("One.\n");
    const before = what();
    expect(before).toEqual({
      t: 2,
      positioned: [1, 2],
      removed: 3,
      sorted: [3, 1, 2],
      moved: 0,
      raw: 0,
      stored: 0,
      target: 0,
      frozen: false,
      shaped: false,
      cleared: 3,
      hint: undefined,
      hintThroughCall: undefined,
      rawHint: undefined,
      cell: 0,
      count: 0,
    });
    const first = globals.TakeWrites();
    expect([...first.tables]).toEqual([]);
    expect([...first.cells]).toEqual([]);

    expect(story.Continue()).toBe("Two 3 1 3.\n");
    expect(what()).toEqual({
      t: 3,
      positioned: [0, 1, 2],
      removed: 2,
      sorted: [1, 2, 3],
      moved: 2,
      raw: 1,
      stored: 1,
      target: 1,
      frozen: true,
      shaped: true,
      cleared: 0,
      hint: 3,
      hintThroughCall: 3,
      rawHint: 3,
      cell: 1,
      count: 1,
    });
    const second = globals.TakeWrites();
    for (const name of changed) {
      expect(second.tables.has(table(name)), name).toBe(true);
    }
    const step = table("holder").value!.get("step") as ObjectValue;
    expect(second.tables.has(step), "holder.step").toBe(true);
    expect([...second.cells]).toEqual([cell()]);
  });

  it("marks the table display joins the parts of, and the one whose unjoined `continues` it drops", (context) => {
    const text = [
      "store shown = { parts = { \"Hello \", { tag = \"wave\" }, \"there\" } }",
      "store unjoined = { text = \"Again\", continues = true }",
      "scene start",
      "  One.",
      "  & display(shown)",
      "  & display(unjoined)",
      "  Two.",
      "  done",
      "end",
    ].join("\n");
    const { actual } = programBeats(text, context);
    expect(texts(actual.beats)).toEqual([
      "One.\n",
      "Hello there\n",
      "Again\n",
      "Two.\n",
    ]);

    const { program } = compileScript(text);
    const story = new ProgramStory(program.chunks!);
    story.onError = () => {};
    const globals = story.variablesState;
    globals.trackWrites = true;
    const table = (name: string) => globals.GetVariableWithName(name) as ObjectValue;
    const marked = () => {
      const { tables } = globals.TakeWrites();
      return ["shown", "unjoined"].filter((name) => tables.has(table(name)));
    };
    expect(story.Continue()).toBe("One.\n");
    expect(marked()).toEqual([]);
    expect(story.Continue()).toBe("Hello there\n");
    expect(table("shown").value!.get("text")?.valueObject).toEqual([
      { kind: "value", text: "Hello " },
      { kind: "value", text: "there" },
    ]);
    expect(marked()).toEqual(["shown"]);
    expect(story.Continue()).toBe("Again\n");
    expect(table("unjoined").value!.has("continues")).toBe(false);
    expect(marked()).toEqual(["unjoined"]);
  });

  it("marks the tables the defines change as the declarations run", () => {
    const text = [
      "define thing {",
      "}",
      "define thing.base {",
      "  store hp = 3",
      "}",
      "define thing.hero as base {",
      "  name = \"Hero\"",
      "}",
      "define lonely {",
      "  value = 1",
      "}",
      "define animation.child as parent {",
      "  duration = 1",
      "}",
      "define animation.parent {",
      "  duration = 2",
      "}",
      "scene start",
      "  One.",
      "  done",
      "end",
    ].join("\n");
    const { program } = compileScript(text);
    expect(program.chunks).toBeDefined();
    const barrier = vi.spyOn(VariablesState.prototype, "WriteBarrier");
    let story: ProgramStory;
    let marked: Set<ObjectValue>;
    try {
      story = new ProgramStory(program.chunks!);
      marked = new Set(barrier.mock.calls.map(([table]) => table));
    } finally {
      barrier.mockRestore();
    }
    const table = (name: string) =>
      story.variablesState.GetVariableWithName(name) as ObjectValue;
    for (const name of [
      "thing",
      "$thing_base",
      "$thing_hero",
      "lonely",
      "animation",
      "$animation_child",
      "$animation_parent",
    ]) {
      expect(marked.has(table(name)), name).toBe(true);
    }
    expect(marked.has(table("$animation_child").metatable!)).toBe(true);
  });
});

describe("upvalues", () => {
  const text = [
    "store shared = 0",
    "store looped = \"\"",
    "scene start",
    "  shared = sharedCount()",
    "  looped = eachPass()",
    "  Shared {shared}, looped {looped}.",
    "  done",
    "end",
    "",
    "function make()",
    "  local n = 0",
    "  local inc = function() n = n + 1 end",
    "  local get = function() return n end",
    "  return inc, get",
    "end",
    "",
    "function sharedCount()",
    "  local inc, get = make()",
    "  inc()",
    "  inc()",
    "  return get()",
    "end",
    "",
    "function eachPass()",
    "  local fns = {}",
    "  for i = 1, 3 do",
    "    fns[i] = function() return i end",
    "  end",
    "  return fns[1]() .. fns[2]() .. fns[3]()",
    "end",
  ].join("\n");
  const shown = () => {
    const { program } = compileScript(text);
    expect(program.chunks).toBeDefined();
    return texts(storyBeats(new ProgramStory(program.chunks!)).beats);
  };
  const findOpenUpvalue = CallStack.prototype.FindOpenUpvalue;
  const setTemporaryVariable = CallStack.prototype.SetTemporaryVariable;
  afterEach(() => {
    CallStack.prototype.FindOpenUpvalue = findOpenUpvalue;
    CallStack.prototype.SetTemporaryVariable = setTemporaryVariable;
  });

  it("are shared by sibling closures, and each pass of a loop closes its own", (context) => {
    expect(texts(storyBeats(recordedScript(text, context)).beats)).toEqual(["Shared 2, looped 123.\n"]);
  });

  it("fails when sibling closures do not share their cell", () => {
    CallStack.prototype.FindOpenUpvalue = () => null;
    expect(shown()).not.toEqual(["Shared 2, looped 123.\n"]);
  });

  it("fails when a pass does not close the cell of the pass before it", () => {
    CallStack.prototype.SetTemporaryVariable = function (
      this: CallStack,
      name: string,
      value: unknown,
      declareNew: boolean,
      contextIndex = -1,
    ) {
      const index =
        contextIndex === -1 ? this.currentElementIndex + 1 : contextIndex;
      const element = this.callStack[index - 1];
      const open = element?.openUpvalues ?? [];
      if (element && declareNew) {
        element.openUpvalues = [];
      }
      try {
        return setTemporaryVariable.call(this, name, value, declareNew, contextIndex);
      } finally {
        if (element && declareNew) {
          element.openUpvalues = [...open, ...element.openUpvalues];
        }
      }
    };
    expect(shown()).not.toEqual(["Shared 2, looped 123.\n"]);
  });
});

describe("a stack trace", () => {
  it("names each frame by its function's symbol", (context) => {
    const { actual } = programBeats(
      [
        "store trace = \"\"",
        "store names = \"\"",
        "scene start",
        "  trace = outer()",
        "  names = frames()",
        "  {trace}",
        "  Names {names}.",
        "  done",
        "end",
        "",
        "function outer()",
        "  return inner()",
        "end",
        "",
        "function inner()",
        "  return debug.traceback(\"here\")",
        "end",
        "",
        "function frames()",
        "  local closure = function()",
        "    return debug.info(1, \"n\") .. \"/\" .. debug.info(2, \"s\") .. \"/\" .. debug.info(3, \"s\")",
        "  end",
        "  return closure()",
        "end",
      ].join("\n"),
      context,
    );
    const shown = texts(actual.beats).join("");
    expect(shown).toContain("<SOMEWHERE IN start>");
    expect(shown).toContain("<SOMEWHERE IN outer>");
    expect(shown).toContain("<SOMEWHERE IN inner>");
    expect(shown).toContain("Names <anonymous>/frames/start.");
  });

  it("names a frame inside a block by its function's symbol", (context) => {
    const text = [
      "store trace = \"\"",
      "store name = \"\"",
      "store looped = \"\"",
      "scene start",
      "  name = outer()",
      "  looped = loop()",
      "  {trace}",
      "  Named {name} {looped}.",
      "  done",
      "end",
      "",
      "function outer()",
      "  if true then",
      "    trace = debug.traceback(\"here\")",
      "    return debug.info(1, \"n\")",
      "  end",
      "end",
      "",
      "function loop()",
      "  for i = 1, 1 do",
      "    return debug.info(1, \"n\")",
      "  end",
      "end",
    ].join("\n");
    const { program } = compileScript(text);
    expect(program.chunks).toBeDefined();
    expect(texts(storyBeats(recordedScript(text, context)).beats)).toEqual([
      "here\nstack traceback:\n=== THREAD 1/1 (current) ===\n[TUNNEL] <SOMEWHERE IN start>\n[FUNCTION] <SOMEWHERE IN outer>\n\n",
      "Named outer loop.\n",
    ]);
  });
});

describe("a function's symbol", () => {
  const inserted = "local other = function() return \"other\" end\n  ";

  it("stays with its function, and its statement's chunk too, when another statement writing a function is inserted above", () => {
    const s = session(
      [
        "store keep = nil",
        "scene start",
        "  keep = function() return \"kept\" end",
        "  Kept {keep()}.",
        "end",
        "",
      ].join("\n"),
    );
    const chunk = entryOf(s.root, 0);
    const symbol = functionOf(s.root, 0);
    const current = s.root;
    const preview = s.preview("keep = function", `${inserted}keep = function`);
    expect(entryOf(preview, 1)).toBe(chunk);
    expect(functionOf(preview, 1)).toBe(symbol);
    expect(s.store.current).toBe(current);
    const root = s.edit("keep = function", `${inserted}keep = function`);
    expect(entryOf(root, 1)).toBe(chunk);
    expect(functionOf(root, 1)).toBe(symbol);
    expect(functionOf(root, 0)).not.toBe(symbol);
    expect(texts(storyBeats(new ProgramStory(root)).beats)).toEqual([
      "Kept kept.\n",
    ]);
  });

  const callKeep = (root: ProgramRoot, keep: unknown) => {
    const story = new ProgramStory(root);
    story.variablesState.SetGlobal("keep", keep as never);
    return story.EvaluateFunction("call_keep");
  };

  it("stays with its function when a function is inserted above it in its own statement, whose chunk is emitted again", () => {
    const s = session(
      [
        "store fns = nil",
        "store keep = nil",
        "scene start",
        "  fns = { function() return \"first\" end }",
        "  First {fns[1]()}.",
        "  done",
        "end",
        "",
        "function call_keep()",
        "  return keep()",
        "end",
        "",
      ].join("\n"),
    );
    const chunk = entryOf(s.root, 0);
    const symbol = functionOf(s.root, 0);
    const before = new ProgramStory(s.root);
    expect(texts(storyBeats(before).beats)).toEqual(["First first.\n"]);
    const made = (
      before.variablesState.GetVariableWithName("fns") as ObjectValue
    ).value!.get("1")!;
    const root = s.edit(
      "fns = { function()",
      "fns = { function() return \"inserted\" end, function()",
    );
    const after = entryOf(root, 0);
    expect(after).not.toBe(chunk);
    expect(exportCount(after)).toBe(2);
    expect(exportSymbol(after, 1)).toBe(symbol);
    expect(exportSymbol(after, 0)).not.toBe(symbol);
    expect(callKeep(root, made)).toBe("first");
  });

  it("is not kept by a function an edit moves inside another function", () => {
    const s = session(
      [
        "scene start",
        "  Before {describe(1)} {inner()}.",
        "  done",
        "end",
        "",
        "function describe(n)",
        "  return \"#\" .. n",
        "end",
        "",
        "function inner()",
        "  return 2",
        "end",
        "",
      ].join("\n"),
    );
    s.edit("Before", "Before!");
    const root = s.edit("  return \"#\" .. n\nend\n", "  return \"#\" .. n\n");
    expect(describeRoot(root)).toEqual(describeRoot(cold(s.text)));
  });

  it("re-emits the callers of a function whose parameter list changes, and no other statement", () => {
    const s = session(
      [
        "store r = 0",
        "scene start",
        "  r = first(1)",
        "  Line one {r}.",
        "  Line two.",
        "  r = first(2) + 1",
        "  Line three {r}.",
        "  done",
        "end",
        "",
        "function first(a, ...)",
        "  return a * 10",
        "end",
        "",
        "function other()",
        "  return 5",
        "end",
        "",
      ].join("\n"),
    );
    const flow = s.root.flowNamed("start")!.arrays.chunks;
    const otherChunks = s.root.flowNamed("other")!.arrays.chunks;
    const root = s.edit("function first(a, ...)", "function first(a)");
    expect(s.store.emittedLastBuild).toBe(3);
    const after = root.flowNamed("start")!.arrays.chunks;
    expect(after[0]).not.toBe(flow[0]);
    expect(after[1]).toBe(flow[1]);
    expect(after[2]).toBe(flow[2]);
    expect(after[3]).not.toBe(flow[3]);
    expect(after[4]).toBe(flow[4]);
    expect(root.flowNamed("other")!.arrays.chunks).toBe(otherChunks);
    expect(describeRoot(root)).toEqual(describeRoot(cold(s.text)));
    expect(texts(storyBeats(new ProgramStory(root)).beats)).toEqual([
      "Line one 10.\n",
      "Line two.\n",
      "Line three 21.\n",
    ]);
  });

  it("re-emits the statement of a closure that calls a function added or removed at the top level, as a cold compile emits it (#935)", () => {
    const s = session(
      [
        "store r = 0",
        "scene start",
        "  r = bottom()",
        "  Result {r}.",
        "  done",
        "end",
        "",
        "function bottom()",
        "  local g = function() return helper() end",
        "  return g()",
        "end",
        "",
      ].join("\n"),
    );
    const closureOf = (root: ProgramRoot) => {
      const definition = root.flowNamed("bottom")!.arrays.chunks[0]!;
      return root.body(definition, 0)!.arrays.chunks[0]!;
    };
    const before = closureOf(s.root);
    expect(storyBeats(new ProgramStory(s.root)).errors).toHaveLength(1);

    const added = s.edit(
      "  return g()\nend\n",
      "  return g()\nend\n\nfunction helper()\n  return 7\nend\n",
    );
    expect(s.store.emittedLastBuild).toBe(4);
    const withHelper = closureOf(added);
    expect(withHelper).not.toBe(before);
    expect(describeRoot(added)).toEqual(describeRoot(cold(s.text)));
    expect(texts(storyBeats(new ProgramStory(added)).beats)).toEqual([
      "Result 7.\n",
    ]);

    const removed = s.edit("\nfunction helper()\n  return 7\nend\n", "");
    expect(s.store.emittedLastBuild).toBe(2);
    expect(closureOf(removed)).not.toBe(withHelper);
    expect(describeRoot(removed)).toEqual(describeRoot(cold(s.text)));
    const coldRun = storyBeats(new ProgramStory(cold(s.text)));
    expect(storyBeats(new ProgramStory(removed))).toEqual(coldRun);
  });

  it("keeps the chunk of a statement whose closure runs on below its first line when a line is inserted in the body", () => {
    const s = session(
      [
        "scene start",
        "  local ok, message = pcall(function() local a = 1",
        "    local b = 2",
        "    error(\"no\", 0)",
        "  end)",
        "  Guarded {ok} {message}.",
        "end",
        "",
      ].join("\n"),
    );
    const owner = entryOf(s.root, 0);
    const root = s.edit("  local b = 2\n", "  local b = 2\n    local c = 3\n");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(entryOf(root, 0)).toBe(owner);
    expect(describeRoot(root)).toEqual(describeRoot(cold(s.text)));
    expect(texts(storyBeats(new ProgramStory(root)).beats)).toEqual([
      "Guarded false no.\n",
    ]);
  });

  it("keeps the chunk of every statement an edit to another line leaves, whatever functions it writes or runs", () => {
    const s = session(
      [
        "store total = 0",
        "define counter {",
        "  count = 0",
        "  function bump(by)",
        "    function helper() return by end",
        "    self.count = self.count + helper()",
        "    return self.count",
        "  end",
        "}",
        "",
        "function twice(n)",
        "  function half() return n / 2 end",
        "  return n * 2 + half()",
        "end",
        "",
        "function reset()",
        "  function again() return 0 end",
        "  total = again()",
        "end",
        "",
        "scene start",
        "  Before.",
        "  local a, b = pair(1)",
        "  for k, v in pairs({ 1 }) do",
        "    total = total + v",
        "  end",
        "  local make = function()",
        "    function inner() return 2 end",
        "    return inner()",
        "  end",
        "  Got {a} {b} {make()} {twice(2)} {counter:bump(1)} {total}.",
        "  done",
        "end",
        "",
        "function pair(n)",
        "  function one() return 1 end",
        "  return n, n + one()",
        "end",
        "",
      ].join("\n"),
    );
    const root = s.edit("Before.", "Before!");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(texts(storyBeats(new ProgramStory(root)).beats)).toEqual([
      "Before!\n",
      "Got 1 2 2 5 1 1.\n",
    ]);
  });

  it("keeps the chunk of a function whose body passes a closure, when an edit to a line below it lowers it again", () => {
    const s = session(
      [
        "function sortDescending(t)",
        "  table.sort(t, function(x, y) return x > y end)",
        "  return table.concat(t, \",\")",
        "end",
        "",
        "scene start",
        "  Before.",
        "  After.",
        "end",
        "",
      ].join("\n"),
    );
    const root = s.edit("After.", "After!");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(describeRoot(root)).toEqual(describeRoot(cold(s.text)));
  });

  it("carries a closure made before the table is reseeded to its own function after it", () => {
    const s = session(
      [
        "store keep = nil",
        "scene start",
        "  keep = function() return \"kept\" end",
        "  Kept {keep()}.",
        "  done",
        "end",
        "",
        "function call_keep()",
        "  return keep()",
        "end",
        "",
      ].join("\n"),
    );
    const before = new ProgramStory(s.root);
    storyBeats(before);
    const made = before.variablesState.GetVariableWithName("keep")!;
    const fn =
      made instanceof ObjectValue ? made.value!.get("__closure_fn")! : made;
    expect(fn).toBeInstanceOf(SymbolValue);
    const ref = (fn as SymbolValue).ref;
    expect(ref.name).toBeNull();
    expect(ref.generation).toBe(s.root.generation);
    s.store.reseed();
    const root = s.edit("Kept {keep()}.", "Still kept {keep()}.");
    expect(root.generation).toBe(ref.generation + 1);
    expect(callKeep(root, made)).toBe("kept");
  });
});

describe("a call to a function a top-level assignment names too", () => {
  it("calls the function after an edit to another scene, as a cold compile does", () => {
    const s = session(
      [
        "scene start",
        "  Before any scene.",
        "end",
        "",
        "scene FN_0",
        "  The room is quiet.",
        "end",
        "",
        "scene FN_1",
        "  Pair {count(1, 2)}.",
        "end",
        "",
        "function count(...)",
        "  return select(\"#\", ...)",
        "end",
        "",
      ].join("\n"),
    );
    s.edit("Before any scene.", "count = 0\n  Before any scene.");
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text)));
    const root = s.edit("The room is quiet.", "The room is quiet!");
    expect(describeRoot(root)).toEqual(describeRoot(cold(s.text)));
  });
});

describe("a function value as a table key", () => {
  const script = [
    "store t = nil",
    "",
    "scene start",
    "  & t = { [f] = 42, [tostring(f)] = 99 }",
    "  Keys {t[f]} and {t[tostring(f)]}.",
    "end",
    "",
    "function f()",
    "  return 1",
    "end",
    "",
  ].join("\n");

  it("is a key of its own, apart from the text tostring gives it", (context) => {
    const { actual } = programBeats(script, context);
    expect(texts(actual.beats)).toEqual(["Keys 42 and 99.\n"]);
  });

  it("is saved under the text saves have always held it under", () => {
    const { program } = compileScript(script);
    const story = new ProgramStory(program.chunks!);
    expect(story.ContinueMaximally()).toBe("Keys 42 and 99.\n");
    const table = JSON.parse(story.state.toJson()).variablesState.t.obj;
    expect(Object.keys(table).sort()).toEqual(
      ["DivertTargetValue(" + "f)", "function: f"].sort(),
    );
  });
});
