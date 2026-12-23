import { describe, expect, test } from "vitest";
import { testVm } from "../engineUnderTest";
import { MAIN_URI } from "../program/programHarness";
import { runToStop, script, vmOf } from "./storyVmHarness";
import { plainText } from "../../src/display/storyParts";
import { storyOf } from "../tsVmInternals";

const MENU = script(
  "store gold = 3",
  "scene start",
  "  Hello.",
  "  choose",
  "    * Pay",
  "      Paid.",
  "    * Leave",
  "      Left.",
  "  end",
  "  fin",
  "end",
  "",
  "function double(n)",
  "  return n * 2",
  "end",
);

describe("the story VM's running operations over ProgramStory", () => {
  test("stands at its beginning when constructed and plays a beat, a menu, a choice and an ending", () => {
    const { vm, diagnostics } = vmOf(MENU);
    expect(diagnostics).toEqual([]);
    expect(vm.standing()).toMatchObject({ status: "ready", untouched: true, callDepth: 1 });

    const hello = vm.run().stop;
    expect(hello.kind === "beat" && plainText(hello.beat.parts).trim()).toBe("Hello.");
    const first = vm.run();
    expect(first.stop).toMatchObject({ kind: "choices", caption: null });
    if (first.stop.kind !== "choices") throw new Error("no menu");
    expect(first.stop.choices.map((choice) => [choice.index, plainText(choice.parts)])).toEqual([
      [0, "Pay"],
      [1, "Leave"],
    ]);
    expect(vm.standing().status).toBe("choosing");
    expect(vm.run().stop.kind).toBe("choices");

    expect(vm.choose(2)).toEqual({ ok: false, failure: { kind: "noSuchChoice", choices: 2 } });
    expect(vm.choose(1)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("ready");

    const { texts, last } = runToStop(vm);
    expect(texts).toEqual(["Leave", "Left."]);
    expect(last.stop).toMatchObject({ kind: "ended", ending: "fin", tunnelReturn: false });
    expect(vm.standing().status).toBe("stopped");
    expect(vm.run().stop).toEqual({
      kind: "ended",
      ending: null,
      last: null,
      address: null,
      tunnelReturn: false,
    });
    expect(vm.choose(0)).toEqual({ ok: false, failure: { kind: "noMenu" } });
  });

  test("ends with the tags a line wrote after the last line end as its last beat", () => {
    const { vm } = vmOf(script("scene start", "  Content.", "  # closing tag", "  fin", "end"));
    expect(vm.run().stop).toMatchObject({ kind: "beat", beat: { parts: [{ kind: "text", text: "Content.\n" }] } });
    const ended = runToStop(vm).last.stop;
    expect(ended).toMatchObject({ kind: "ended", ending: "fin" });
    expect(ended.kind === "ended" ? ended.last : null).toEqual({
      parts: [],
      tags: [expect.stringMatching(/^\s*closing tag\s*$/)],
      display: [],
    });
  });

  test("pauses at a step limit and goes on with the line in the next run", () => {
    const { vm } = vmOf(MENU);
    const limited = vm.run({ steps: 1 });
    expect(limited.stop.kind).toBe("stepLimit");
    expect(limited.steps).toBe(1);
    expect(vm.standing().status).toBe("paused");
    expect(vm.run({ steps: 0 }).steps).toBe(1);
    expect(runToStop(vm).last.stop.kind).toBe("choices");
  });

  test("starts at a flow, at an address and at the beginning, each beginning a turn", () => {
    const { vm } = vmOf(MENU);
    expect(vm.start({ kind: "flow", name: "nowhere" })).toEqual({
      ok: false,
      failure: { kind: "unknownFlow", name: "nowhere" },
    });
    expect(vm.start({ kind: "address", address: 1e9 })).toEqual({
      ok: false,
      failure: { kind: "unknownAddress", address: 1e9 },
    });
    expect(vm.standing().untouched).toBe(true);

    expect(vm.start({ kind: "flow", name: "start" })).toEqual({ ok: true, diagnostics: [], conditions: [], skipped: [] });
    expect(vm.standing().untouched).toBe(false);
    const at = vm.standing().at;
    expect(at).not.toBeNull();
    expect(runToStop(vm).texts).toEqual(["Hello."]);

    expect(vm.start({ kind: "address", address: at! }).ok).toBe(true);
    expect(runToStop(vm).texts).toEqual(["Hello."]);

    expect(vm.start({ kind: "beginning" }).ok).toBe(true);
    expect(runToStop(vm).last.stop.kind).toBe("choices");
  });

  test("begins a turn at every start, whatever its target", () => {
    const { vm } = vmOf(script("scene start", "  Turn {count.turns()}.", "end"));
    const at = vm.standing().at!;
    const turnAfter = (target: Parameters<typeof vm.start>[0]) => {
      expect(vm.start(target).ok).toBe(true);
      return runToStop(vm).texts[0];
    };
    expect(turnAfter({ kind: "flow", name: "start" })).toBe("Turn 1.");
    expect(turnAfter({ kind: "address", address: at })).toBe("Turn 2.");
    expect(turnAfter({ kind: "beginning" })).toBe("Turn 3.");
  });

  test("starts from a preset's values under its seed and lists what it skipped", () => {
    const { vm } = vmOf(MENU);
    const started = vm.start(
      { kind: "beginning" },
      {
        seed: 7,
        values: [
          { key: "store:gold", value: 10 },
          { key: "visits:start", value: "many" },
          { key: "store:silver", value: 1 },
          { key: "local:0:x", value: 1 },
        ],
      },
    );
    expect(started).toEqual({
      ok: true,
      diagnostics: [],
      conditions: [],
      skipped: [
        { key: "visits:start", reason: "wrongType" },
        { key: "store:silver", reason: "unknownKey" },
        { key: "local:0:x", reason: "unknownKey" },
      ],
    });
    expect(vm.global("gold")).toEqual({ ok: true, value: 10 });
    expect(vm.saveValues().values).toContainEqual({ key: "seed", value: 7 });
  });

  test("resets the story to its declared values under a seed", () => {
    const { vm } = vmOf(MENU);
    vm.setGlobal("gold", 9);
    expect(vm.standing().untouched).toBe(false);
    expect(vm.reset(3)).toEqual({ diagnostics: [], conditions: [] });
    expect(vm.global("gold")).toEqual({ ok: true, value: 3 });
    expect(vm.standing()).toMatchObject({ status: "ready", untouched: true });
    expect(vm.saveValues().values).toContainEqual({ key: "seed", value: 3 });
  });

  test("reseeds an untouched story, which then draws when started as a story reset under that seed", () => {
    const drawing = script("scene start", "  Drew {math.random(1, 1000)}.", "  Drew {math.random(1, 1000)}.", "end");
    const draws = (vm: ReturnType<typeof vmOf>["vm"]) => {
      expect(vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
      return runToStop(vm, {}, ["ended"]).texts;
    };
    const { vm } = vmOf(drawing);
    expect(vm.reseed(5)).toEqual({ ok: true });
    expect(vm.standing()).toMatchObject({ status: "ready", untouched: true });
    const reseeded = draws(vm);
    expect(vm.reseed(5)).toEqual({ ok: false, failure: { kind: "touched" } });
    vm.reset(5);
    expect(draws(vm)).toEqual(reseeded);
    vm.reset(6);
    expect(draws(vm)).not.toEqual(reseeded);
  });

  test("declines to reseed a story ended before it ran, which a reset would place at its beginning", () => {
    const { vm } = vmOf(MENU);
    vm.end();
    expect(vm.standing()).toMatchObject({ status: "stopped", untouched: false });
    expect(vm.reseed(5)).toEqual({ ok: false, failure: { kind: "touched" } });
    vm.reset(5);
    expect(vm.standing()).toMatchObject({ status: "ready", untouched: true });
  });

  test("reports the decision conditions the declarations evaluate, wherever they run", () => {
    const { vm, root } = vmOf(
      script(
        "function pick(value)",
        "  if value then",
        "    return 1",
        "  end",
        "  return 0",
        "end",
        "store flag = pick(true)",
        "scene start",
        "  Flag {flag}.",
        "end",
      ),
    );
    const taken = [{ site: expect.any(Number), value: true }];
    expect(testVm(root).conditions).toEqual(taken);
    expect(vm.reset(3).conditions).toEqual(taken);
    vm.setGlobal("flag", 0);
    expect(vm.start({ kind: "beginning" }, { seed: 4, values: [] })).toMatchObject({ ok: true, conditions: taken });
    const { texts, last } = runToStop(vm);
    expect(texts).toEqual(["Flag 1."]);
    expect(last.conditions).toEqual([]);
  });

  test("ends where it stands, keeping its values", () => {
    const { vm } = vmOf(MENU);
    vm.run({ steps: 1 });
    vm.end();
    expect(vm.standing()).toMatchObject({ status: "stopped", at: null, callDepth: 1 });
    expect(vm.global("gold")).toEqual({ ok: true, value: 3 });
    expect(vm.run().stop).toMatchObject({ kind: "ended", ending: null });
  });

  test("calls a function to its return, refuses one inside a line and reports one that raises", () => {
    const { vm } = vmOf(
      script(
        "scene start",
        "  Hello.",
        "end",
        "",
        "function double(n)",
        "  return n * 2",
        "end",
        "",
        "function broken()",
        '  error("no")',
        "end",
        "",
        "function pair()",
        "  return 1, 2",
        "end",
      ),
    );
    expect(vm.hasFunction("double")).toBe(true);
    expect(vm.hasFunction("missing")).toBe(false);
    expect(vm.call("missing", [])).toEqual({ ok: false, failure: { kind: "unknownFunction" } });
    expect(vm.call("double", [21])).toMatchObject({ ok: true, values: [42], diagnostics: [] });
    expect(vm.call("pair", [])).toMatchObject({ ok: true, values: [1, 2] });

    vm.run({ steps: 1 });
    expect(vm.call("double", [1])).toEqual({ ok: false, failure: { kind: "paused" } });
    vm.run();

    const raised = vm.call("broken", []);
    expect(raised.ok).toBe(false);
    if (raised.ok || raised.failure.kind !== "raised") throw new Error("not raised");
    expect(raised.failure.diagnostics.at(-1)).toMatchObject({ severity: "error" });
    expect(vm.standing().status).toBe("stopped");
  });

  test("calls a scene that offers choices without adding them to the menu the story shows", () => {
    const { vm } = vmOf(
      script(
        "scene start",
        "  choose",
        "    * Main option",
        "      Main body.",
        "  end",
        "end",
        "",
        "scene side",
        "  choose",
        "    * Side option",
        "      Side body.",
        "  end",
        "end",
      ),
    );
    const showing = runToStop(vm).last.stop;
    expect(showing.kind).toBe("choices");
    expect(vm.call("side", [])).toMatchObject({ ok: true });
    expect(vm.run().stop).toEqual(showing);
  });

  test("ends a story that runs out, one that raises an error, and one whose library function never returns", () => {
    const out = vmOf(script("scene start", "  Only line.", "end")).vm;
    const ran = runToStop(out);
    expect(ran.last.stop).toMatchObject({ kind: "ended", ending: "out" });

    const failing = vmOf(script("scene start", "  {error('boom')}", "end")).vm;
    const failed = runToStop(failing).last;
    expect(failed.stop).toMatchObject({ kind: "ended", ending: "error", address: null });
    expect(failed.diagnostics.map((diagnostic) => diagnostic.severity)).toEqual(["error"]);

    const looping = vmOf(
      script(
        "scene start",
        "  {table.sort({3, 2, 1}, function(a, b) while true do end return a < b end)}",
        "end",
      ),
    ).vm;
    const overran = looping.run({ callbackSteps: 50 });
    expect(overran.stop).toMatchObject({ kind: "ended", ending: "error" });
    expect(overran.diagnostics.at(-1)).toMatchObject({ severity: "error" });
  });

  test("divides a run's lists where runs of one instruction divide them", () => {
    const source = script(
      "store t = {3, 1, 2}",
      "store held = nil",
      "store v = nil",
      "store n = 0",
      "",
      "function less(a, b)",
      "  return a < b",
      "end",
      "",
      "function deep(k)",
      "  local ok = pcall(function()",
      "    if k > 0 then",
      "      deep(k - 1)",
      "    end",
      "    held(t, function(a, b)",
      "      local joined = __unjoined()",
      "      local missing = nil",
      "      return missing.name",
      "    end)",
      "  end)",
      "  n = n + 1",
      "  return ok",
      "end",
      "",
      "scene start",
      "  & held = table.sort",
      "  & held({2, 1}, less)",
      "  & v = setmetatable({}, { __add = less })",
      "  & deep(2)",
      "  & local joined = __unjoined()",
      "  Shown {n}.",
      "  & held = less",
      "  & held(1, 2)",
      "  for i, x in ipairs(t) do",
      "    n = n + x",
      "  end",
      "  -> aside ->",
      "  & local again = __unjoined()",
      "  & n = missing.name",
      "  Never.",
      "end",
      "",
      "scene aside",
      "  & n = n + 1",
      "  ->->",
      "end",
    );
    const whole = vmOf(source).vm;
    const single = vmOf(source).vm;
    let ended = false;
    let shared = 0;
    let raised = 0;
    while (!ended) {
      const run = whole.run({ recordExecuted: true });
      const { executed, diagnostics } = run.instructionStarts;
      const alone: { executed: readonly number[]; diagnostics: readonly string[] }[] = [];
      let stop;
      do {
        const one = single.run({ steps: 1, recordExecuted: true });
        expect(one.instructionStarts).toEqual({ executed: [0], diagnostics: [0] });
        alone.push({ executed: one.executed, diagnostics: one.diagnostics.map(({ message }) => message) });
        shared += one.executed.length > 1 ? 1 : 0;
        raised += one.diagnostics.length;
        stop = one.stop;
      } while (stop.kind === "stepLimit");
      expect(
        executed.map((start, index) => ({
          executed: run.executed.slice(start, executed[index + 1]),
          diagnostics: run.diagnostics.slice(diagnostics[index], diagnostics[index + 1]).map(({ message }) => message),
        })),
      ).toEqual(alone);
      expect(stop).toEqual(run.stop);
      ended = run.stop.kind === "ended";
    }
    expect(shared).toBeGreaterThan(1);
    expect(raised).toBeGreaterThan(3);
  });

  test("leaves the starts empty unless the run lists what it executed", () => {
    const none = { executed: [], diagnostics: [] };
    const { vm } = vmOf(MENU);
    expect(vm.run().instructionStarts).toEqual(none);
    vm.run();
    expect(vm.run({ recordExecuted: true }).instructionStarts).toEqual(none);
  });

  test("stops at the call-depth limit and lists the stack", () => {
    const { vm } = vmOf(
      script(
        "scene start",
        "  {deep(3)}",
        "end",
        "",
        "function deep(n)",
        "  if n > 0 then",
        "    return deep(n - 1)",
        "  end",
        "  return 0",
        "end",
      ),
    );
    const limited = vm.run({ callDepth: 2 });
    expect(limited.stop.kind).toBe("depthLimit");
    expect(vm.standing()).toMatchObject({ status: "paused" });
    expect(vm.standing().callDepth).toBeGreaterThan(2);
    expect(vm.stack().length).toBe(vm.standing().callDepth);
  });

  test("binds a start's arguments to the parameters of the scene it stands in, and an empty list leaves them nil", () => {
    const lines = ["store a = 5", "scene start", "  Top.", "end", "", "scene s(a)", "  First {a}.", "end"];
    const { vm, root } = vmOf(script(...lines));
    const first = root.addressAt(MAIN_URI, lines.indexOf("  First {a}."), {});
    expect(first).toBeDefined();
    expect(vm.start({ kind: "address", address: first!, args: [10] }).ok).toBe(true);
    expect(runToStop(vm).texts).toEqual(["First 10."]);
    expect(vm.start({ kind: "address", address: first!, args: [] }).ok).toBe(true);
    const { texts, last } = runToStop(vm);
    expect(texts).toEqual(["First nil."]);
    expect(last.diagnostics).toEqual([]);
  });

  test("reports the script's errors in a run's result while an error handler for direct callers is set, and hands that handler the errors of a direct run", () => {
    const { vm } = vmOf(script("scene start", '  & error("boom")', "  After.", "end"));
    const handled: string[] = [];
    storyOf(vm).onError = (message) => {
      handled.push(message);
    };
    const { last } = runToStop(vm);
    expect(last.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
      expect.stringContaining("boom"),
    ]);
    expect(handled).toEqual([]);
    expect(storyOf(vm).onError).not.toBeNull();

    vm.reset();
    while (storyOf(vm).canContinue) {
      storyOf(vm).Continue();
    }
    expect(handled).toEqual([expect.stringContaining("boom")]);
  });
});
