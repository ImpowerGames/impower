import { beforeAll, describe, expect, test } from "vitest";
import { hash32 } from "../../src/program/hash64";
import type { CreateVm, Failed, Frame, RunResult, ValueRef, Variable, Vm, Watch } from "../../src/vm";
import { readCase, readExemptions, type CaseRef } from "../corpus/caseFiles";
import { caseIdOf, MAIN_FILE, type Files } from "../corpus/caseFormat";
import { CORPUS_HOST } from "../corpus/CasePlayer";
import { CaseProgram } from "../corpus/CaseProgram";
import { CORPUS_ROOT } from "../corpus/corpusRoot";
import { createVmUnderTest } from "../vmUnderTest";
import { LISTED, loadRustVm, packedProgram, SKIPPED, surfaceOf, WASM_DIR } from "./rustVmUnderTest";

const SAMPLE_PARTS = Number(process.env["DEBUG_ACROSS_EVERY"] ?? 40);

const SAMPLE_PART = Number(process.env["DEBUG_ACROSS_PART"] ?? 0);

const STEPS = 400;

const UNCHECKED_EVERY = 5;

const READ_A_LIBRARY_AS_A_TABLE = [
  "block-library-calls-1468/calls-the-library-after-a-jump-to-a-label-in-a-block-below-the-local",
  "block-library-calls-1468/calls-the-local-at-the-label-the-block-runs-into-in-a-do",
  "builtin-names-defined-by-script/calls-the-builtin-again-once-a-scene-sets-the-name-to-nil",
  "builtin-names-defined-by-script/calls-the-builtin-when-a-store-through-another-name-writes-some-7d560cb4",
  "loop-label-calls-1468/calls-the-library-on-the-pass-after-a-jump-to-a-label-from-a-cl-426556b9",
  "loop-label-calls-1468/calls-the-library-on-the-pass-after-a-jump-to-a-label-from-the-11737fd5",
  "loop-label-calls-1468/calls-the-library-on-the-pass-after-a-jump-to-a-label-in-a-nest-d9e43221",
  "loop-label-calls-1468/calls-the-library-on-the-pass-after-a-jump-to-a-label-on-a-line-797a8bb5",
  "loop-label-calls-1468/calls-the-library-on-the-pass-after-a-jump-to-an-outer-label-fr-52d10217",
  "loop-label-calls-1468/calls-the-local-on-a-run-into-a-label-from-a-closure-36af6631",
  "loop-label-calls-1468/calls-the-local-on-a-run-into-an-outer-label-from-an-inner-loop-6a54b62e",
  "loop-label-calls-1468/calls-the-local-on-a-run-into-an-outer-label-from-an-inner-unti-feaf3915",
  "script-library-calls-4089/calls-the-library-in-a-labeled-then-another-scene-enters",
  "script-library-calls-4089/calls-the-library-s-function-where-the-argument-leaves-no-table",
  "script-library-calls-4089/calls-the-library-when-the-last-choice-declares-the-local-and-a-a8c4b297",
];

const SHOW_A_USERDATA = [
  "program-call-arguments/that-is-variadic-counts-both-values-of-a-last-argument-that-returns-two",
  "program-call-arguments/that-is-variadic-counts-nil-for-an-earlier-argument-that-returns-none",
];

const SORT_OR_WALK_IN_ANOTHER_ORDER = [
  "nil-in-override-4299/an-item-that-a-second-block-gives-back-2",
  "partly-written-blocks-4467/with-numbered-items-is-as-long-as-its-own-and-the-kind-s-items-together",
];

const HOLD_A_TRACEBACK = [
  "stdlib-batch-2/prepends-the-optional-message",
];

const ASSIGN_A_SCENE_S_LOCAL_IN_A_BRANCH = [
  "branch-closure-capture/writes-the-scene-s-local-the-branch-then-reads",
  "declared-above-state-4026/past-a-branch-s-parameter-between-a-scene-s-parameter-and-its-local",
  "flow-scoped-locals/keeps-the-scene-s-parameter-and-local-after-a-divert",
];

const KNOWN_TO_DIFFER: ReadonlySet<string> = new Set([
  ...READ_A_LIBRARY_AS_A_TABLE,
  ...SHOW_A_USERDATA,
  ...SORT_OR_WALK_IN_ANOTHER_ORDER,
  ...HOLD_A_TRACEBACK,
  ...ASSIGN_A_SCENE_S_LOCAL_IN_A_BRANCH,
]);

const NAMED_FUNCTIONS = `store where = -> side
store spot = -> side.spot
store mark = -> side.mark
store secret = -> __secret
store helped = helper
store private = __helper
store floor = math.floor
store text = tostring
store method = ("").sub
store inline = function() return 2 end
store captured = make(1)
store nested = outer()
store field = { run = function() return 3 end }

scene start
  Line.
end

scene side
  branch spot
    Spot.
  end
  label mark
  Mark.
end

scene __secret
  Secret.
end

function helper()
  return 17
end

function __helper()
  return 19
end

function make(k)
  return function() return k end
end

function outer()
  local function inner()
    return 1
  end
  return inner
end
`;

const RUNS_A_FILE: Files = new Map([
  [
    MAIN_FILE,
    `store greeting = nil
store inner = nil

scene start
  run "helper"
  Line.
end
`,
  ],
  [
    "helper.sdm",
    `function greet()
  return 1
end
local k = 10
local function kept()
  return k
end
greeting = greet
inner = kept
`,
  ],
]);

const KEEPS_FUNCTIONS = `store fn = nil
store cap = nil
store where = nil
store mark = nil
store list = { 1 }

scene start
  & fn = helper
  & cap = make(5)
  & where = -> side
  & mark = -> side.mark
  Line.
end

scene side
  label mark
  Mark.
end

function helper()
  return 1
end

function make(k)
  local function inner()
    return k
  end
  return inner
end
`;

const LOSES_FUNCTIONS = `store fn = nil
store cap = nil
store where = nil
store mark = nil
store list = { 1 }

scene start
  Line.
end
`;

const ASSIGNS_IN_A_BRANCH = `scene start
  & local x = 1
  First.
  -> inner
  branch inner
    & x = 2
    Second {x}.
    done
  end
end
`;

interface Frames {
  readonly current: boolean;
  readonly frames: readonly (Frame & { readonly locals: readonly (readonly [string, unknown])[] })[];
}

const vmOf = (create: CreateVm, program: Uint8Array): Vm => {
  const created: { readonly ok: true; readonly vm: Vm } | Failed<{ readonly message: string }> = create(program, CORPUS_HOST);
  if (!created.ok) {
    throw new Error(created.failure.message);
  }
  return created.vm;
};

const shown = (vm: Vm, value: ValueRef): unknown => {
  switch (value.kind) {
    case "table":
      return "table";
    case "function":
      return ["function", vm.functionName(value.function)];
    default:
      return value;
  }
};

const named = (vm: Vm, variables: readonly Variable[] | null) =>
  (variables ?? []).map(({ name, value }) => [name, shown(vm, value)] as const);

const stackOf = (vm: Vm): Frames[] =>
  vm.threads().map(({ id, current }) => ({
    current,
    frames: vm.frames(id)!.map((frame, place) => ({
      ...frame,
      locals: named(vm, vm.variables({ kind: "frame", thread: id, frame: place })),
    })),
  }));

const isOver = ({ stop }: RunResult): boolean => stop.kind === "ended";

const step = (vm: Vm, at: number): RunResult => {
  const watches = at % UNCHECKED_EVERY === 0 ? "ignore" : "check";
  const ran = vm.run({ steps: 1, watches, recordExecuted: true, history: "skip" });
  if (ran.stop.kind === "choices") {
    vm.choose(0);
  }
  return ran;
};

const watchesMet = (program: Uint8Array): Watch[] => {
  const vm = vmOf(createVmUnderTest, program);
  const met = new Map<string, Watch>();
  for (const { name } of vm.variables({ kind: "globals" })!) {
    met.set(`.${name}`, { scope: null, name });
  }
  for (let steps = 0; steps < STEPS && !isOver(step(vm, steps)); steps += 1) {
    for (const { frames } of stackOf(vm)) {
      for (const { scope, locals } of frames) {
        for (const [name] of locals) {
          met.set(`${scope}.${name}`, { scope, name });
        }
      }
    }
  }
  return [...met.values()];
};

const steppedThrough = (create: CreateVm, program: Uint8Array, watches: readonly Watch[]) => {
  const vm = vmOf(create, program);
  vm.setWatches(watches);
  const stepped: unknown[] = [];
  for (let steps = 0; steps < STEPS; steps += 1) {
    const ran = step(vm, steps);
    const { stop, standing, breaks, executed, instructionStarts } = ran;
    stepped.push({ stop: stop.kind, standing, breaks, executed, instructionStarts, stack: stackOf(vm) });
    if (isOver(ran)) {
      break;
    }
  }
  return stepped;
};

const exempt = readExemptions(CORPUS_ROOT);

const sampled: readonly CaseRef[] = [...LISTED].flatMap(([area, names]) =>
  names
    .map((name) => ({ area, name }))
    .filter((ref) => hash32(caseIdOf(ref)) % SAMPLE_PARTS === SAMPLE_PART && !exempt.has(caseIdOf(ref)) && !KNOWN_TO_DIFFER.has(caseIdOf(ref)))
    .filter((ref) => readCase(CORPUS_ROOT, ref).marks.layer === "story"),
);

describe.skipIf(!WASM_DIR)(
  WASM_DIR ? "a debugger over the Rust VM and over the TypeScript VM" : `a debugger over the two VMs ${SKIPPED}`,
  () => {
    let createRustVm: CreateVm;

    beforeAll(async () => {
      createRustVm = surfaceOf(await loadRustVm(WASM_DIR!));
    });

    test("names each function value alike", () => {
      const program = new CaseProgram(new Map([[MAIN_FILE, NAMED_FUNCTIONS]])).whole;
      const [rust, typescript] = [createRustVm, createVmUnderTest].map((create) => {
        const vm = vmOf(create, program);
        return Object.fromEntries(named(vm, vm.variables({ kind: "globals" })));
      });

      expect(rust).toEqual(typescript);
      expect(rust).toMatchObject({
        where: ["function", "-> side"],
        mark: ["function", "-> side.mark"],
        private: ["function", "__helper"],
        method: ["function", "string.sub"],
        inline: ["function", null],
        nested: ["function", "outer.inner"],
      });
    });

    test("names the functions of a file that a run statement loads alike", () => {
      const program = new CaseProgram(RUNS_A_FILE).whole;
      const [rust, typescript] = [createRustVm, createVmUnderTest].map((create) => {
        const vm = vmOf(create, program);
        vm.run();
        return named(vm, vm.variables({ kind: "globals" }));
      });

      expect(rust).toEqual(typescript);
      expect(Object.fromEntries(rust!)).toMatchObject({
        greeting: ["function", "helper.greet"],
        inner: ["function", "helper.kept"],
      });
    });

    test("gives no name to a function that an update removed and to a table", () => {
      const source = new CaseProgram(
        new Map([[MAIN_FILE, KEEPS_FUNCTIONS]]),
        new Map([["edit", new Map([[MAIN_FILE, LOSES_FUNCTIONS]])]]),
      );
      const program = source.whole;
      const update = source.update(0, "edit");
      const [rust, typescript] = [createRustVm, createVmUnderTest].map((create) => {
        const vm = vmOf(create, program);
        vm.run();
        const globals = () => vm.variables({ kind: "globals" })!;
        const before = named(vm, globals());
        const list = globals().find(({ name }) => name === "list")!.value;
        const ofTable = list.kind === "table" ? vm.functionName(list.table) : "no table";
        const snapshot = vm.capture("keyframe");
        vm.setProgram(update);
        return { before, ofTable, restored: vm.restore(snapshot).ok, after: named(vm, globals()) };
      });

      expect(rust).toEqual(typescript);
      expect(rust).toMatchObject({ ofTable: null, restored: true });
      expect(rust!.before).toContainEqual(["cap", ["function", "make.inner"]]);
      expect(rust!.after.filter(([name]) => name !== "list")).toEqual(
        ["fn", "cap", "where", "mark"].map((name) => [name, ["function", null]]),
      );
    });

    test("keeps the watch of a scene's local on the Rust VM while the story is in a branch of the scene", () => {
      const program = new CaseProgram(new Map([[MAIN_FILE, ASSIGNS_IN_A_BRANCH]])).whole;
      const stops = [createRustVm, createVmUnderTest].map((create) => {
        const vm = vmOf(create, program);
        vm.setWatches([{ scope: "start", name: "x" }]);
        return [1, 2, 3].map(() => vm.run({ watches: "check" })).map(({ stop, breaks }) => [stop.kind, breaks.length]);
      });

      expect(stops[0]).toEqual([["beat", 0], ["breakpoint", 1], ["beat", 0]]);
      expect(stops[1]).toEqual([["beat", 0], ["beat", 0], ["ended", 0]]);
    });

    test.each(sampled.map((ref) => [caseIdOf(ref), ref] as const))("steps through %s alike", (_, ref) => {
      const program = packedProgram(ref);
      const watches = watchesMet(program);

      const [rust, typescript] = [createRustVm, createVmUnderTest].map((create) => steppedThrough(create, program, watches));
      rust!.forEach((stepped, at) => expect(stepped, `step ${at + 1}`).toEqual(typescript![at]));
      expect(rust!.length).toBe(typescript!.length);
    });
  },
);
