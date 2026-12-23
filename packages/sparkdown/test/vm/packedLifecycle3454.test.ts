import { describe, expect, test } from "vitest";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import { HEADER_WORDS, codeWords } from "../../src/program/ProgramChunk";
import { Op, opOf } from "../../src/program/ProgramInstructions";
import { rootChanges } from "../../src/program/rootChanges";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { createPackedStoryVm } from "../../src/ts-vm/storyVm/StoryVm";
import type { CreateVm, Vm } from "../../src/vm";
import { fixedHost } from "../engineUnderTest";
import { programSession, rootChunks } from "../program/programHarness";
import { packedVmBackend } from "../packedVmBackend";
import { positionAt } from "../textPositions";
import { runToStop, script } from "./storyVmHarness";

const STORY = script(
  "function boost()",
  "  return 2",
  "end",
  "store boosted = boost()",
  "store count = 1",
  "scene start",
  "  Count {count} at {boosted}.",
  "  & count = count + 1",
  "  Again {count}.",
  "end",
);

const createVm: CreateVm = createPackedStoryVm;

const created = (bytes: Uint8Array): Vm => {
  const made = createVm(bytes, fixedHost());
  if (!made.ok) {
    throw new Error(made.failure.message);
  }
  return made.vm;
};

const texts = (vm: Vm): string[] => runToStop(vm).texts;

const withLibraryCall = (root: ProgramRoot, name: number, op: number = Op.CallStd): ProgramRoot => {
  for (const chunk of rootChunks(root)) {
    for (let offset = 0; offset < codeWords(chunk); offset += 2) {
      if (opOf(chunk[HEADER_WORDS + offset]!) === op) {
        chunk[HEADER_WORDS + offset + 1] = name;
        return root;
      }
    }
  }
  throw new Error("The program calls no library function.");
};

const withUnknownLibraryCall = (root: ProgramRoot, op?: number): ProgramRoot => {
  const name = root.table.strings.indexOf("Again ");
  expect(name).toBeGreaterThanOrEqual(0);
  return withLibraryCall(root, name, op);
};

describe("the story VM's packed lifecycle", () => {
  test("constructs a VM over a packed program that plays as the program it was packed from", () => {
    const session = programSession(STORY);
    const vm = created(packProgram(session.root));
    expect(vm.global("boosted")).toEqual({ ok: true, value: 2 });
    expect(texts(vm)).toEqual(["Count 1 at 2.", "Again 2."]);
  });

  test("refuses bytes that are no packed program as malformed, an update included", () => {
    expect(createVm(new Uint8Array([1, 2, 3, 4]), fixedHost())).toMatchObject({
      ok: false,
      failure: { kind: "malformed" },
    });
    const session = programSession(STORY);
    const before = session.root;
    const update = packProgramUpdate(session.edit("Again {count}.", "Then {count}."), before);
    expect(createVm(update, fixedHost())).toMatchObject({ ok: false, failure: { kind: "malformed" } });
  });

  test("refuses a program that names a library function the VM does not have", () => {
    const root = withUnknownLibraryCall(programSession(script("scene start", "  {display(1)}", "  Again {1}.", "end")).root);
    expect(createVm(packProgram(root), fixedHost())).toEqual({
      ok: false,
      failure: { kind: "unknownFunction", name: "Again ", message: expect.any(String) },
    });
  });

  test("refuses a program that names an operator the VM does not have", () => {
    const session = programSession(script("store count = 1", "scene start", "  {count + 1}", "  Again {1}.", "end"));
    expect(createVm(packProgram(withUnknownLibraryCall(session.root, Op.Native)), fixedHost())).toMatchObject({
      ok: false,
      failure: { kind: "unknownFunction", name: "Again " },
    });
  });

  test("refuses a library call whose name lies outside the program's strings as malformed, an update included", () => {
    const session = programSession(script("scene start", "  Hi.", "end"));
    const before = session.root;
    const vm = created(packProgram(before));
    const after = withLibraryCall(session.edit("  Hi.", "  {display(1)}"), 999999);
    const refused = { ok: false, failure: { kind: "malformed", message: expect.any(String) } };
    expect(vm.setProgram(packProgramUpdate(after, before))).toEqual(refused);
    expect(createVm(packProgram(after), fixedHost())).toEqual(refused);
    expect(texts(vm)).toEqual(["Hi."]);
  });

  test("carries the declared globals across an update that changes no declaration and no function", () => {
    const session = programSession(STORY);
    const before = session.root;
    const vm = created(packProgram(before));
    vm.setGlobal("count", 9);
    const after = session.edit("Again {count}.", "Then {count}.");
    expect(vm.setProgram(packProgramUpdate(after, before))).toEqual({
      ok: true,
      declarations: "carried",
      diagnostics: [],
      conditions: [],
    });
    expect(vm.global("count")).toEqual({ ok: true, value: 9 });
    expect(texts(vm)).toEqual(["Count 9 at 2.", "Then 10."]);
  });

  test("runs the declarations again after an update that edits an initializer", () => {
    const session = programSession(STORY);
    const before = session.root;
    const vm = created(packProgram(before));
    vm.setGlobal("count", 9);
    const after = session.edit("store count = 1", "store count = 4");
    expect(vm.setProgram(packProgramUpdate(after, before))).toMatchObject({ ok: true, declarations: "rerun" });
    expect(vm.global("count")).toEqual({ ok: true, value: 4 });
  });

  test("runs the declarations again after an update that edits only a function they call", () => {
    const session = programSession(STORY);
    const before = session.root;
    const vm = created(packProgram(before));
    const after = session.edit("return 2", "return 7");
    expect(vm.setProgram(packProgramUpdate(after, before))).toMatchObject({ ok: true, declarations: "rerun" });
    expect(vm.global("boosted")).toEqual({ ok: true, value: 7 });
  });

  const TWO = script(
    "function first()",
    "  local x = 1",
    "  x = x + 10",
    "  x = x * 2",
    "  return x",
    "end",
    "function second()",
    "  local x = 1",
    "  x = x + 100",
    "  return x",
    "end",
    "store result = first()",
    "scene start",
    "  Result {result}.",
    "end",
  );

  test.each([
    { moved: "swapped inside a function", from: "  x = x + 10\n  x = x * 2\n", to: "  x = x * 2\n  x = x + 10\n", result: 12 },
    {
      moved: "moved from one function to another",
      from: "  x = x * 2\n  return x\nend\nfunction second()\n  local x = 1\n",
      to: "  return x\nend\nfunction second()\n  local x = 1\n  x = x * 2\n",
      result: 11,
    },
  ])("runs the declarations again when statements are $moved", ({ from, to, result }) => {
    const session = programSession(TWO);
    const before = session.root;
    const vm = created(packProgram(before));
    expect(vm.global("result")).toEqual({ ok: true, value: 22 });
    const after = session.edit(from, to);
    expect(session.compiler.lastProgramBuild!.declarationsChanged).toBe(true);
    expect(rootChanges(before, after).initializers).toBe(true);
    expect(vm.setProgram(packProgramUpdate(after, before))).toMatchObject({ ok: true, declarations: "rerun" });
    expect(vm.global("result")).toEqual({ ok: true, value: result });
  });

  test("applies updates one after another, each to the program the last one left", () => {
    const session = programSession(STORY);
    let previous = session.root;
    const vm = created(packProgram(previous));
    const edits: [string, string, "carried" | "rerun"][] = [
      ["Again {count}.", "Then {count}.", "carried"],
      ["return 2", "return 3", "rerun"],
      ["Then {count}.", "Last {count}.", "carried"],
    ];
    for (const [from, to, declarations] of edits) {
      const next = session.edit(from, to);
      expect(vm.setProgram(packProgramUpdate(next, previous))).toMatchObject({ ok: true, declarations });
      previous = next;
    }
    expect(texts(vm)).toEqual(["Count 1 at 3.", "Last 2."]);
  });

  test("runs the declarations again after an update that edits a function written inside a scene", () => {
    const session = programSession(
      script("store count = 1", "scene start", "  & pick = function() return 2 end", "  Hi.", "end", "store pick = nil"),
    );
    const before = session.root;
    const vm = created(packProgram(before));
    const after = session.edit("return 2", "return 3");
    expect(rootChanges(before, after).initializers).toBe(true);
    expect(vm.setProgram(packProgramUpdate(after, before))).toMatchObject({ ok: true, declarations: "rerun" });
  });

  test("takes a whole packed program as an update, and runs its declarations again", () => {
    const vm = created(packProgram(programSession(STORY).root));
    vm.setGlobal("count", 9);
    const other = programSession(STORY.replace("Again", "Then")).root;
    expect(vm.setProgram(packProgram(other))).toMatchObject({ ok: true, declarations: "rerun" });
    expect(texts(vm)).toEqual(["Count 1 at 2.", "Then 2."]);
  });

  test("compiles over a backend that drives its declaration VM through packed bytes", () => {
    const made: Vm[] = [];
    const compiler = new SparkdownCompiler(
      packedVmBackend((program, host, options) => {
        const result = createVm(program, host, options);
        if (result.ok) {
          made.push(result.vm);
        }
        return result;
      }),
    );
    const uri = "inmemory:///main.sd";
    compiler.configure({
      files: [{ uri, type: "script", name: "main", ext: "sd", text: STORY, version: 1, languageId: "sparkdown" }],
    });
    expect(compiler.compile({ textDocument: { uri } }).program.chunks).toBeDefined();
    const vm = compiler.chunkStore!.declarationVm!;
    expect(made).toContain(vm);
    expect(vm.global("boosted")).toEqual({ ok: true, value: 2 });
    const at = STORY.indexOf("return 2");
    const range = { start: positionAt(STORY, at), end: positionAt(STORY, at + "return 2".length) };
    compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [{ range, text: "return 7" }] });
    expect(compiler.compile({ textDocument: { uri } }).program.chunks).toBeDefined();
    expect(compiler.chunkStore!.declarationVm).toBe(vm);
    expect(vm.global("boosted")).toEqual({ ok: true, value: 7 });
  });

  test("refuses an update made from another program as wrongBase, and keeps the program it holds", () => {
    const session = programSession(STORY);
    const before = session.root;
    const vm = created(packProgram(before));
    const first = session.edit("Again {count}.", "Then {count}.");
    const second = session.edit("Then {count}.", "Last {count}.");
    expect(vm.setProgram(packProgramUpdate(second, first))).toMatchObject({
      ok: false,
      failure: { kind: "wrongBase" },
    });
    expect(texts(vm)).toEqual(["Count 1 at 2.", "Again 2."]);
  });

  test("refuses update bytes it cannot read as malformed", () => {
    const vm = created(packProgram(programSession(STORY).root));
    expect(vm.setProgram(new Uint8Array([9, 9, 9]))).toMatchObject({ ok: false, failure: { kind: "malformed" } });
    expect(vm.global("count")).toEqual({ ok: true, value: 1 });
  });

  test("refuses an update that names a library function the VM does not have, and still plays and updates", () => {
    const text = script("scene start", "  Hi.", "  Again {1}.", "end");
    const session = programSession(text);
    const other = programSession(text);
    const before = session.root;
    expect([...packProgram(other.root)]).toEqual([...packProgram(before)]);
    const vm = created(packProgram(before));
    const after = withUnknownLibraryCall(session.edit("  Hi.", "  {display(1)}"));
    expect(vm.setProgram(packProgramUpdate(after, before))).toMatchObject({
      ok: false,
      failure: { kind: "unknownFunction", name: "Again " },
    });
    expect(texts(vm)).toEqual(["Hi.", "Again 1."]);
    vm.reset();
    const base = other.root;
    const next = other.edit("  Hi.", "  Hello {2}.");
    expect(vm.setProgram(packProgramUpdate(next, base))).toMatchObject({ ok: true });
    vm.reset();
    expect(texts(vm)).toEqual(["Hello 2.", "Again 1."]);
  });

  test("counts the random draws and ambient reads its runs made", () => {
    const vm = created(packProgram(programSession(script("scene start", "  {math.random(1, 6)} {os.time()}", "end")).root));
    expect(vm.counts()).toEqual({ draws: 0, ambientReads: 0 });
    vm.run();
    const counted = vm.counts();
    expect(counted.draws).toBeGreaterThan(0);
    expect(counted.ambientReads).toBeGreaterThan(0);
  });
});
