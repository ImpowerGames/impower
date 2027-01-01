import { describe, expect, test } from "vitest";
import { runToStop, script, vmOf } from "./storyVmHarness";
import { plainText } from "../../src/display/storyParts";
import type { Vm } from "../../src/vm/Vm";
import type { DigestOptions } from "../../src/vm/VmSearch";

const STORY = script(
  "store open = true",
  "store n = 0",
  "scene start",
  "  if n > 0 then",
  "    Positive.",
  "  else",
  "    Zero.",
  "  end",
  "  choose",
  "    if open then",
  "      * Enter",
  "        Entered.",
  "    end",
  "    * Wait",
  "      Waited.",
  "  end",
  "end",
);

const LINES = script(
  "store n = 0",
  "scene start",
  "  One.",
  "  Two.",
  "  if n > 0 then",
  "    Positive.",
  "  else",
  "    Zero.",
  "  end",
  "  Three.",
  "  Four.",
  "  choose",
  "    * Go",
  "      Went.",
  "  end",
  "end",
);

const ifSite = (vm: ReturnType<typeof vmOf>["vm"]): number => {
  const stop = vm.run({ decisions: "pause" }).stop;
  if (stop.kind !== "decision") throw new Error(`stopped at ${stop.kind}`);
  expect(stop).toMatchObject({ value: false, raised: [] });
  return stop.site;
};

describe("the story VM's search operations over ProgramStory", () => {
  test("takes a verdict added between runs at the site it paused before", () => {
    const { vm } = vmOf(STORY);
    const site = ifSite(vm);
    const again = vm.run({ decisions: "pause" });
    expect(again.stop).toMatchObject({ kind: "decision", site });
    expect(again.steps).toBe(0);

    vm.extendDecisions([{ kind: "condition", site, value: true }]);
    const ran = vm.run({ decisions: "pause" });
    expect(ran.conditions).toContainEqual({ site, value: true });
    expect(ran.stop.kind === "beat" && plainText(ran.stop.beat.parts).trim()).toBe("Positive.");
    expect(vm.decisionCursors()).toEqual({
      taken: 1,
      conditions: [{ site, taken: 1 }],
      choices: [],
    });
  });

  test("crosses finished lines without stopping at beats, and still stops at a decision, a breakpoint, the step limit and a menu", () => {
    const probe = vmOf(LINES).vm;
    expect(probe.run({ decisions: "pause" }).stop.kind).toBe("beat");
    let fourth = probe.run({ recordExecuted: true });
    while (fourth.stop.kind !== "beat" || plainText(fourth.stop.beat.parts).trim() !== "Four.") {
      fourth = probe.run({ recordExecuted: true });
    }
    const target = fourth.executed[0]!;

    const { vm } = vmOf(LINES);
    const decision = vm.run({ stopAtBeats: false, decisions: "pause" });
    expect(decision.stop).toMatchObject({ kind: "decision", value: false });
    if (decision.stop.kind !== "decision") throw new Error("no decision");
    vm.extendDecisions([{ kind: "condition", site: decision.stop.site, value: false }]);

    const hit = vm.run({ stopAtBeats: false, decisions: "pause", breakpoints: [target] });
    expect(hit.stop.kind).toBe("breakpoint");
    expect(hit.conditions).toContainEqual({ site: decision.stop.site, value: false });
    expect(vm.standing()).toMatchObject({ status: "paused", previous: target });

    const limited = vm.run({ stopAtBeats: false, steps: 1 });
    expect(limited.stop.kind).toBe("stepLimit");
    expect(limited.steps).toBe(1);

    const menu = vm.run({ stopAtBeats: false });
    expect(menu.stop.kind).toBe("choices");
    if (menu.stop.kind !== "choices") throw new Error("no menu");
    expect(menu.stop.choices.map((choice) => plainText(choice.parts))).toEqual(["Go"]);
  });

  test("leaves the story ready after a step-limit stop on the instruction that finished a line", () => {
    const { vm } = vmOf(LINES);
    const statuses: string[] = [];
    while (statuses.at(-1) !== "ready" && statuses.length < 200) {
      const run = vm.run({ stopAtBeats: false, steps: 1 });
      expect(run.stop.kind).toBe("stepLimit");
      statuses.push(vm.standing().status);
    }
    expect(statuses.at(-1)).toBe("ready");
    expect(statuses).toContain("paused");

    const next = vm.run();
    expect(next.stop.kind === "beat" && plainText(next.stop.beat.parts).trim()).toBe("Two.");
  });

  test("pauses only before a site with no condition verdict waiting", () => {
    const probe = vmOf(STORY).vm;
    const site = ifSite(probe);
    const { vm } = vmOf(STORY);
    vm.setDecisions([{ kind: "condition", site, value: false }]);
    let stop = vm.run({ decisions: "pause" }).stop;
    const texts: string[] = [];
    while (stop.kind === "beat") {
      texts.push(plainText(stop.beat.parts).trim());
      stop = vm.run({ decisions: "pause" }).stop;
    }
    expect(texts).toEqual(["Zero."]);
    expect(stop).toMatchObject({ kind: "decision", value: true });
  });

  test("applies a menu verdict whenever its menu is showing, and consumes one that names no choice", () => {
    const { vm } = vmOf(STORY);
    const menu = runToStop(vm).last.stop;
    if (menu.kind !== "choices") throw new Error("no menu");
    const wait = menu.choices.find((choice) => plainText(choice.parts) === "Wait")!;

    vm.extendDecisions([{ kind: "choice", site: menu.site, choice: -5 }]);
    expect(vm.run().stop.kind).toBe("choices");
    expect(vm.decisionCursors().choices).toEqual([{ site: menu.site, taken: 1 }]);

    vm.extendDecisions([{ kind: "choice", site: menu.site, choice: wait.address }]);
    const chose = vm.run().stop;
    expect(chose).toMatchObject({ kind: "chose", site: menu.site, index: wait.index });
    expect(vm.standing().status).toBe("ready");
    expect(runToStop(vm).texts).toEqual(["Wait", "Waited."]);

    const ahead = vmOf(STORY).vm;
    ahead.setDecisions([{ kind: "choice", site: menu.site, choice: wait.address }]);
    const { last } = runToStop(ahead, {}, ["chose", "choices", "ended"]);
    expect(last.stop).toMatchObject({ kind: "chose", index: wait.index });
  });

  test("digests equal stories equally and different stories differently", () => {
    const { vm } = vmOf(STORY);
    vm.capture("keyframe");
    const first = vm.capture("delta");
    const same = vm.capture("delta");
    vm.setGlobal("n", 1);
    const changed = vm.capture("delta");
    expect(vm.snapshotDigest(first)).toBe(vm.snapshotDigest(same));
    expect(vm.snapshotDigest(first)).not.toBe(vm.snapshotDigest(changed));
    expect(vm.snapshotDigest(-1)).toBeNull();

    vm.setGlobal("n", 0);
    const zero = vm.capture("delta");
    vm.setGlobal("n", -0);
    const negative = vm.capture("delta");
    expect(vm.snapshotDigest(zero)).not.toBe(vm.snapshotDigest(negative));
  });

  const runToLine = (vm: Vm, line: string) => {
    let { stop } = vm.run();
    while (stop.kind !== "beat" || plainText(stop.beat.parts).trim() !== line) {
      expect(["choices", "ended", "faulted"]).not.toContain(stop.kind);
      stop = vm.run().stop;
    }
  };

  const picksOf = (after: readonly string[], captures = 0) => {
    const { vm } = vmOf(
      script(
        "store n = 0",
        "scene start",
        "  choose",
        "    * label a",
        "      First",
        "    * label b",
        "      Second",
        "  end",
        "  Settled.",
        ...after,
        "end",
        "scene other",
        "  -> start",
        "end",
      ),
    );
    runToStop(vm);
    const menu = vm.capture("keyframe");
    return [0, 1].map((option) => {
      vm.restore(menu);
      vm.choose(option);
      runToLine(vm, "Settled.");
      for (let i = 0; i < captures * option; i += 1) {
        vm.snapshotDigest(vm.capture("delta"));
      }
      const taken = vm.capture("delta");
      return (options?: DigestOptions) => vm.snapshotDigest(taken, options);
    });
  };
  const AHEAD: DigestOptions = { counts: "ahead", within: "start" };

  test.each([
    ["nothing more", ["  Done."]],
    ["another menu", ["  choose", "    * Go", "  end"]],
    ["a jump to another scene", ["  -> other"]],
  ])("a digest of the counts ahead leaves out a pick before %s", (_, after) => {
    const [first, second] = picksOf(after);
    expect(first!()).not.toBe(second!());
    expect(first!(AHEAD)).toBe(second!(AHEAD));
  });

  test("a digest of the counts ahead is equal however many snapshots lie between", () => {
    const [first, second] = picksOf(["  Done."], 150);
    expect(first!()).not.toBe(second!());
    expect(first!(AHEAD)).toBe(second!(AHEAD));
  });

  test.each([
    ["a line that shows its count", ["  Count {b}."]],
    ["a condition on its count", ["  if b > 0 then", "    Asked.", "  end"]],
    ["a jump back to its menu", ["  if n > 0 then", "    -> start", "  end"]],
  ])("a digest of the counts ahead keeps a pick before %s", (_, after) => {
    const [first, second] = picksOf(after);
    expect(first!(AHEAD)).not.toBe(second!(AHEAD));
  });

  test("a digest of the counts ahead keeps a pick where a tunnel goes on to a place in a variable", () => {
    const { vm } = vmOf(
      script(
        "scene start",
        "  local dest = -> asks",
        "  -> sub(dest) ->",
        "  Done.",
        "  branch sub(target)",
        "    choose",
        "      * label a",
        "        First",
        "      * label b",
        "        Second",
        "    end",
        "    Settled.",
        "    ->-> target",
        "  end",
        "  branch asks",
        "    if b > 0 then",
        "      Asked.",
        "    end",
        "  end",
        "end",
      ),
    );
    runToStop(vm);
    const menu = vm.capture("keyframe");
    const [first, second] = [0, 1].map((option) => {
      vm.restore(menu);
      vm.choose(option);
      runToLine(vm, "Settled.");
      return vm.snapshotDigest(vm.capture("delta"), AHEAD);
    });
    expect(first).not.toBe(second);
  });

  test("a digest of the counts ahead follows a jump to another scene unless the run stays within one", () => {
    const [first, second] = picksOf(["  -> other"]);
    expect(first!(AHEAD)).toBe(second!(AHEAD));
    expect(first!({ counts: "ahead" })).not.toBe(second!({ counts: "ahead" }));
  });
});
