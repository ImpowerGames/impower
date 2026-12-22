import { describe, expect, test } from "vitest";
import type { Argument, ValueRef } from "../../src/vm";
import { testCompiler, testVm } from "../engineUnderTest";
import { programSession } from "../program/programHarness";
import { runToStop, script, vmOf } from "./storyVmHarness";
import { vmBackendUnderTest } from "../vmUnderTest";

const STORY = script(
  "store score = 0",
  "store bag = {coins = 1}",
  "store sealed = table.freeze({a = 1})",
  "const LIMIT = 3",
  "scene start",
  "  & score = score + 1",
  "  Line one.",
  "  & score = score + 0",
  "  Line two {helper(4)}.",
  "end",
  "",
  "function helper(x)",
  "  local y = x",
  "  return y",
  "end",
);

const tableOf = (vm: ReturnType<typeof vmOf>["vm"], name: string): number => {
  const value = vm.variables({ kind: "globals" })!.find((variable) => variable.name === name)!.value;
  if (value.kind !== "table") throw new Error(`${name} is not a table`);
  return value.table;
};

const functionNamesOf = (vm: ReturnType<typeof vmOf>["vm"], wanted: readonly string[]) =>
  Object.fromEntries(
    vm.variables({ kind: "globals" })!.flatMap((variable) =>
      wanted.includes(variable.name) && variable.value.kind === "function"
        ? [[variable.name, vm.functionName(variable.value.function)]]
        : [],
    ),
  );

describe("the story VM's debug operations over ProgramStory", () => {
  test("stops after an instruction at a breakpoint and reports what it hit", () => {
    const { vm } = vmOf(STORY);
    const executed = vmOf(STORY).vm.run({ recordExecuted: true }).executed;
    const target = executed[2]!;
    const hit = vm.run({ breakpoints: [target] });
    expect(hit.stop.kind).toBe("breakpoint");
    expect(hit.breaks).toEqual([{ kind: "address", address: target }]);
    expect(vm.standing()).toMatchObject({ status: "paused", previous: target });
  });

  test("stops on every assignment to a watched global, an equal number included", () => {
    const { vm } = vmOf(STORY);
    vm.setWatches([{ scope: null, name: "score" }]);
    const first = vm.run({ watches: "check" });
    expect(first.stop.kind).toBe("breakpoint");
    expect(first.breaks).toEqual([{ kind: "write", watch: 0 }]);
    expect(vm.global("score")).toEqual({ ok: true, value: 1 });
    const { last } = runToStop(vm, { watches: "check" }, ["breakpoint", "ended"]);
    expect(last.stop.kind).toBe("breakpoint");
    expect(vm.global("score")).toEqual({ ok: true, value: 1 });
    expect(runToStop(vm).last.stop.kind).toBe("ended");
  });

  test("lists threads, frames and variables, and changes a variable", () => {
    const { vm } = vmOf(STORY);
    expect(vm.threads()).toEqual([{ id: 0, current: true }]);
    const frames = vm.frames(0)!;
    expect(frames.length).toBeGreaterThan(0);
    expect(frames[0]).toMatchObject({ kind: "tunnel" });
    expect(vm.frames(99)).toBeNull();
    expect(vm.variables({ kind: "frame", thread: 99, frame: 0 })).toBeNull();
    expect(vm.variables({ kind: "globals" })!.find((variable) => variable.name === "score")).toEqual({
      name: "score",
      value: { kind: "value", value: 0 },
    });

    expect(vm.setVariable({ kind: "globals" }, "score", 4)).toEqual({ ok: true });
    expect(vm.global("score")).toEqual({ ok: true, value: 4 });
    expect(vm.setVariable({ kind: "globals" }, "nothing", 1)).toEqual({
      ok: false,
      failure: { kind: "unknownVariable" },
    });
    expect(vm.setVariable({ kind: "globals" }, "LIMIT", 1)).toEqual({
      ok: false,
      failure: { kind: "constant" },
    });
    expect(vm.setVariable({ kind: "frame", thread: 0, frame: 9 }, "y", 1)).toEqual({
      ok: false,
      failure: { kind: "noSuchFrame" },
    });
  });

  test("lists a closure's captured variable on the first line of a `<-` thread started while an inner local shadows it", () => {
    const story = script(
      "store get = nil",
      "scene start",
      '  & local x = "outer"',
      "  & get = function() return x end",
      "  do",
      '    local x = "inner"',
      "    <- side",
      "  end",
      "  done",
      "end",
      "scene side",
      "  Side {get()}.",
      "  done",
      "end",
    );
    const executed = vmOf(story).vm.run({ recordExecuted: true }).executed;
    const { vm } = vmOf(story);
    const listed: unknown[] = [];
    for (const address of executed) {
      if (vm.run({ breakpoints: [address] }).stop.kind !== "breakpoint") {
        break;
      }
      const thread = vm.threads().find((each) => each.current)!.id;
      vm.frames(thread)!.forEach((frame, index) => {
        if (frame.kind === "function") {
          const x = vm.variables({ kind: "frame", thread, frame: index })!.find((local) => local.name === "x");
          if (x) listed.push(x.value);
        }
      });
    }
    expect(listed.length).toBeGreaterThan(0);
    expect(listed).toEqual(listed.map(() => ({ kind: "value", value: "outer" })));
  });

  test("writes one entry of a table, refusing a frozen table, a NaN key and a stale id", () => {
    const { vm } = vmOf(STORY);
    const bag = tableOf(vm, "bag");
    expect(vm.setEntry(bag, "coins", 5)).toEqual({ ok: true });
    expect(vm.setEntry(bag, 1, "first")).toEqual({ ok: true });
    expect(vm.global("bag")).toEqual({ ok: true, value: { coins: 5, "1": "first" } });
    expect(vm.setEntry(bag, "coins", null)).toEqual({ ok: true });
    expect(vm.setEntry(bag, Number.NaN, 1)).toEqual({ ok: false, failure: { kind: "nanKey" } });
    expect(vm.setEntry(tableOf(vm, "sealed"), "a", 2)).toEqual({ ok: false, failure: { kind: "frozen" } });
    vm.reset(1);
    expect(vm.setEntry(bag, "coins", 1)).toEqual({ ok: false, failure: { kind: "staleTable" } });
  });

  test("names a function value as the author writes a reference to it", () => {
    const { vm } = vmOf(
      script(
        "store where = -> side",
        "store spot = -> side.spot",
        "store secret = -> __secret",
        "store hidden = -> side.__spot",
        "store helped = helper",
        "store private = __helper",
        "store floor = math.floor",
        "store text = tostring",
        "store method = (\"\").sub",
        "store list = {1, 2}",
        "scene start",
        "  Line.",
        "end",
        "",
        "scene side",
        "  branch spot",
        "    Spot.",
        "  end",
        "  branch __spot",
        "    Hidden spot.",
        "  end",
        "end",
        "",
        "scene __secret",
        "  Secret.",
        "end",
        "",
        "function helper()",
        "  return 17",
        "end",
        "",
        "function __helper()",
        "  return 19",
        "end",
        "",
        "function inline()",
        "  return function(n) return n end",
        "end",
        "",
        "function captured(k)",
        "  return function() return k end",
        "end",
        "",
        "function nested()",
        "  function inner()",
        "    return 1",
        "  end",
        "  return inner",
        "end",
        "",
        "function localFunction()",
        "  local function lf()",
        "    return 2",
        "  end",
        "  return lf",
        "end",
        "",
        "function field()",
        "  local t = {}",
        "  function t.m()",
        "    return 3",
        "  end",
        "  return t.m",
        "end",
      ),
    );
    const globals = new Map(vm.variables({ kind: "globals" })!.map((variable) => [variable.name, variable.value]));
    const nameOf = (ref: ValueRef | undefined): string | null => {
      if (ref?.kind !== "function") throw new Error(`not a function: ${JSON.stringify(ref)}`);
      return vm.functionName(ref.function);
    };
    const returned = (name: string, args: Argument[] = []): string | null => {
      const called = vm.callTracked(name, args);
      if (!called.ok) throw new Error(`${name} failed: ${called.failure.kind}`);
      return nameOf(called.values[0]);
    };
    expect(
      Object.fromEntries(
        ["where", "spot", "secret", "hidden", "helped", "private", "floor", "text", "method"].map((name) => [
          name,
          nameOf(globals.get(name)),
        ]),
      ),
    ).toEqual({
      where: "-> side",
      spot: "-> side.spot",
      secret: "-> __secret",
      hidden: "-> side.__spot",
      helped: "helper",
      private: "__helper",
      floor: "math.floor",
      text: "tostring",
      method: "string.sub",
    });
    expect({
      inline: returned("inline"),
      captured: returned("captured", [{ kind: "value", value: 1 }]),
      nested: returned("nested"),
      localFunction: returned("localFunction"),
      field: returned("field"),
    }).toEqual({
      inline: null,
      captured: null,
      nested: "nested.inner",
      localFunction: "localFunction.lf",
      field: null,
    });
    const list = globals.get("list");
    expect(list?.kind === "table" ? vm.functionName(list.table) : "not a table").toBeNull();
    const helped = globals.get("helped")!;
    vm.reset(1);
    expect(helped.kind === "function" ? vm.functionName(helped.function) : "not a function").toBeNull();
  });

  test("names a function a run file declares after the file", () => {
    const files = [
      {
        uri: "file:///C:/proj/main.sd",
        text: script("store g = nil", "store s = nil", "store c = nil", "scene start", '  run "helper"', "  Line.", "  done", "end"),
      },
      {
        uri: "file:///C:/proj/helper.luau",
        text: script(
          "function greet()",
          "  return 1",
          "end",
          "local function inner()",
          "  return 2",
          "end",
          "local k = 10",
          "local function cap()",
          "  return k",
          "end",
          "g = greet",
          "s = inner",
          "c = cap",
        ),
      },
    ];
    const compiler = testCompiler();
    compiler.configure({
      files: files.map((file) => ({
        uri: file.uri,
        type: "script",
        name: file.uri.split("/").pop()!.replace(/\.[^.]+$/, ""),
        ext: file.uri.endsWith(".luau") ? "luau" : "sd",
        text: file.text,
        version: 1,
        languageId: "sparkdown",
      })) as never,
    });
    const { vm } = testVm(compiler.compile({ textDocument: { uri: files[0]!.uri } }).program.chunks!);
    vm.run();
    const names = Object.fromEntries(
      vm.variables({ kind: "globals" })!.flatMap((variable) =>
        ["g", "s", "c"].includes(variable.name) && variable.value.kind === "function"
          ? [[variable.name, vm.functionName(variable.value.function)]]
          : [],
      ),
    );
    expect(names).toEqual({ g: "helper.greet", s: "helper.inner", c: "helper.cap" });
  });

  test("gives no name to a function a save carried after the program removed it", () => {
    const { vm: saving } = vmOf(
      script(
        "store fn = helper",
        "store cap = nil",
        "store anon = nil",
        "scene start",
        "  & cap = makeCap(5)",
        "  & anon = function() return 2 end",
        "  Beat 1.",
        "  Beat 2.",
        "end",
        "",
        "function helper()",
        "  return 1",
        "end",
        "",
        "function makeCap(k)",
        "  local function inner()",
        "    return k",
        "  end",
        "  return inner",
        "end",
      ),
    );
    saving.run();
    const saved = saving.toSave("");
    if (!saved.ok) throw new Error(`toSave failed: ${saved.failure.kind}`);
    const { vm } = vmOf(
      script("store fn = nil", "store cap = nil", "store anon = nil", "scene start", "  Beat 1.", "  Beat 2.", "end"),
    );
    expect(vm.loadSave(saved.save).ok).toBe(true);
    const names = Object.fromEntries(
      vm.variables({ kind: "globals" })!.flatMap((variable) =>
        ["fn", "cap", "anon"].includes(variable.name) && variable.value.kind === "function"
          ? [[variable.name, vm.functionName(variable.value.function)]]
          : [],
      ),
    );
    expect(names).toEqual({ fn: null, cap: null, anon: null });
  });

  test("gives no name to a function, closure or flow reference an update removed", () => {
    const initial = script(
      "store fn = nil",
      "store cap = nil",
      "store where = nil",
      "store spot = nil",
      "store mark = nil",
      "scene start",
      "  & fn = helper",
      "  & cap = makeCap(5)",
      "  & where = -> side",
      "  & spot = -> side.spot",
      "  & mark = -> side.mark",
      "  Beat 1.",
      "  Beat 2.",
      "end",
      "",
      "scene side",
      "  branch spot",
      "    Spot.",
      "  end",
      "  label mark",
      "  Mark.",
      "end",
      "",
      "function helper()",
      "  return 1",
      "end",
      "",
      "function makeCap(k)",
      "  local function inner()",
      "    return k",
      "  end",
      "  return inner",
      "end",
    );
    const session = programSession(initial);
    const { vm } = testVm(session.root);
    vm.run();
    const wanted = ["fn", "cap", "where", "spot", "mark"];
    expect(functionNamesOf(vm, wanted)).toEqual({
      fn: "helper",
      cap: "makeCap.inner",
      where: "-> side",
      spot: "-> side.spot",
      mark: "-> side.mark",
    });
    const snapshot = vm.capture("keyframe");
    vmBackendUnderTest.update(
      vm,
      session.edit(
        initial,
        script(
          "store fn = nil",
          "store cap = nil",
          "store where = nil",
          "store spot = nil",
          "store mark = nil",
          "scene start",
          "  Beat 1.",
          "  Beat 2.",
          "end",
        ),
      ),
    );
    expect(vm.restore(snapshot).ok).toBe(true);
    expect(functionNamesOf(vm, wanted)).toEqual({ fn: null, cap: null, where: null, spot: null, mark: null });
  });

  test("returns a function or flow reference an update removed as a function from call and callTracked", () => {
    const getters = ["function getFn()", "  return fn", "end", "", "function getWhere()", "  return where", "end"];
    const kept = ["store fn = nil", "store where = nil", "scene start", "  Beat 1.", "  Beat 2.", "end", "", ...getters];
    const initial = script(
      "store fn = nil",
      "store where = nil",
      "scene start",
      "  & fn = helper",
      "  & where = -> side",
      "  Beat 1.",
      "  Beat 2.",
      "end",
      "",
      "scene side",
      "  Side.",
      "end",
      "",
      "function helper()",
      "  return 1",
      "end",
      "",
      ...getters,
    );
    const session = programSession(initial);
    const { vm } = testVm(session.root);
    vm.run();
    expect(vm.call("getWhere", [])).toMatchObject({ ok: true, values: ["-> side"] });
    const snapshot = vm.capture("keyframe");
    vmBackendUnderTest.update(vm, session.edit(initial, script(...kept)));
    expect(vm.restore(snapshot).ok).toBe(true);
    const asFunction = { ok: true, values: [{ kind: "function", function: expect.any(Number) }] };
    expect(vm.call("getFn", [])).toMatchObject({ ok: true, values: [null] });
    expect(vm.callTracked("getFn", [])).toMatchObject(asFunction);
    expect(vm.call("getWhere", [])).toMatchObject({ ok: true, values: [null] });
    expect(vm.callTracked("getWhere", [])).toMatchObject(asFunction);
  });

  test("gives no name to a function of a run file an update stopped running", () => {
    const main = (text: string, version: number) => ({
      uri: "file:///C:/proj/main.sd",
      type: "script",
      name: "main",
      ext: "sd",
      text,
      version,
      languageId: "sparkdown",
    });
    const compiler = testCompiler();
    compiler.configure({
      files: [
        main(script("store g = nil", "store c = nil", "scene start", '  run "helper"', "  Beat 1.", "  Beat 2.", "end"), 1),
        {
          uri: "file:///C:/proj/helper.luau",
          type: "script",
          name: "helper",
          ext: "luau",
          text: script("function greet()", "  return 1", "end", "local k = 10", "local function cap()", "  return k", "end", "g = greet", "c = cap"),
          version: 1,
          languageId: "sparkdown",
        },
      ] as never,
    });
    const { vm } = testVm(compiler.compile({ textDocument: { uri: "file:///C:/proj/main.sd" } }).program.chunks!);
    vm.run();
    expect(functionNamesOf(vm, ["g", "c"])).toEqual({ g: "helper.greet", c: "helper.cap" });
    const snapshot = vm.capture("keyframe");
    compiler.updateFile({
      file: main(script("store g = nil", "store c = nil", "scene start", "  Beat 1.", "  Beat 2.", "end"), 2),
    } as never);
    vmBackendUnderTest.update(vm, compiler.compile({ textDocument: { uri: "file:///C:/proj/main.sd" } }).program.chunks!);
    expect(vm.restore(snapshot).ok).toBe(true);
    expect(functionNamesOf(vm, ["g", "c"])).toEqual({ g: null, c: null });
  });
});
