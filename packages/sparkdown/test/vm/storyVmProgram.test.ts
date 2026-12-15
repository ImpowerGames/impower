import { describe, expect, test } from "vitest";
import { fixedHost, testVm } from "../engineUnderTest";
import { programSession } from "../program/programHarness";
import { rootOf, runToStop, script, vmOf } from "./storyVmHarness";

const STORY = script(
  "store count = 1",
  "scene start",
  "  Count {count}.",
  "  & count = count + 1",
  "  Again {count}.",
  "end",
);

describe("the story VM's program operations over ProgramStory", () => {
  test("reports what the declarations raised, at the declaration and the global it belongs to", () => {
    const drawing = vmOf(script("store pick = math.random(1, 1000000)", "scene start", "  Hi.", "end")).vm;
    const pickUnder = (seed: number) => {
      drawing.reset(seed);
      const pick = drawing.global("pick");
      if (!pick.ok) throw new Error("no pick");
      return pick.value;
    };
    const target = pickUnder(1000);
    const compileSeeds = Array.from({ length: 100 }, (_, seed) => pickUnder(seed));
    expect(compileSeeds).not.toContain(target);
    const { vm, diagnostics } = vmOf(
      script(
        "store pick = math.random(1, 1000000)",
        `store broken = pick == ${target} and error("drawn") or 1`,
        "scene start",
        "  Hi.",
        "end",
      ),
    );
    expect(diagnostics).toEqual([]);
    const reset = vm.reset(1000).diagnostics;
    expect(reset).toHaveLength(1);
    expect(reset[0]).toMatchObject({ severity: "error", global: 0 });
    expect(reset[0]!.message).toContain("drawn");
    expect(reset[0]!.declaration).toBeGreaterThanOrEqual(0);
    expect(vm.global("pick")).toEqual({ ok: true, value: target });
  });

  test("gives a sibling its own story over the same program", () => {
    const { vm } = vmOf(STORY);
    vm.setGlobal("count", 5);
    const snapshot = vm.capture("keyframe");
    const created = vm.sibling(fixedHost());
    expect(created.ok).toBe(true);
    const sibling = created.vm;
    expect(sibling.global("count")).toEqual({ ok: true, value: 1 });
    expect(sibling.canRestore(snapshot)).toBe(false);
    expect(runToStop(sibling).texts).toEqual(["Count 1.", "Again 2."]);
    expect(vm.global("count")).toEqual({ ok: true, value: 5 });
  });

  test("carries the declared globals into a program that changes no declaration, and runs them again otherwise", () => {
    const session = programSession(STORY);
    const { vm } = testVm(session.root);
    vm.setGlobal("count", 9);
    expect(vm.setProgramRoot(session.edit("Again {count}.", "Then {count}."))).toEqual({
      ok: true,
      declarations: "carried",
      diagnostics: [],
      conditions: [],
    });
    expect(vm.standing().untouched).toBe(false);
    expect(vm.global("count")).toEqual({ ok: true, value: 9 });
    expect(runToStop(vm).texts).toEqual(["Count 9.", "Then 10."]);

    expect(vm.setProgramRoot(session.edit("store count = 1", "store count = 4"))).toMatchObject({
      ok: true,
      declarations: "rerun",
    });
    expect(vm.standing()).toMatchObject({ status: "ready", untouched: true });
    expect(vm.global("count")).toEqual({ ok: true, value: 4 });
  });

  test("declines a packed update, since programs are handed to it by reference", () => {
    const { vm } = vmOf(STORY);
    expect(vm.setProgram(new Uint8Array())).toMatchObject({ ok: false, failure: { kind: "malformed" } });
    expect(vm.global("count")).toEqual({ ok: true, value: 1 });
  });

  test("seeds a story from the host's clock when no seed is given", () => {
    const at = (unixTime: number) =>
      testVm(rootOf(STORY), {}, fixedHost({ unixTime: () => unixTime })).vm.saveValues().values.find(
        (value) => value.key === "seed",
      )?.value;
    expect(at(1_700_000_000)).toBe(at(1_700_000_000));
    const days = [0, 1, 2, 3, 4, 5].map((day) => at(1_700_000_000 + day * 86_400));
    expect(new Set(days).size).toBeGreaterThan(1);
  });

  test("tells the host it is still running once in every 1,024 instructions, at the instruction it runs", () => {
    const heard: (number | null)[] = [];
    const { vm } = vmOf(
      script("scene start", "  {spin()}", "end", "", "function spin()", "  for i = 1, 2000 do", "  end", "end"),
      {},
      fixedHost({ progress: (at) => heard.push(at) }),
    );
    heard.length = 0;
    const { steps, executed } = vm.run({ recordExecuted: true });
    expect(steps).toBeGreaterThan(4 * 1024);
    expect(executed).toHaveLength(steps);
    const expected = Array.from({ length: Math.floor(steps / 1024) }, (_, k) => executed[1024 * k + 1023]);
    expect(heard).toEqual(expected);
  });

  test("tells only its own host of the declarations it runs while another VM is constructed inside them", () => {
    const root = rootOf(
      script("store hits = spin()", "scene start", "  Ready.", "end", "", "function spin()", "  for i = 1, 2000 do", "  end", "  return 1", "end"),
    );
    const alone: (number | null)[] = [];
    testVm(root, {}, fixedHost({ progress: (at) => alone.push(at) }));
    expect(alone.length).toBeGreaterThan(0);
    const outer: (number | null)[] = [];
    const nested: (number | null)[] = [];
    testVm(
      root,
      {},
      fixedHost({
        progress: (at) => {
          if (outer.push(at) === 1) {
            testVm(root, {}, fixedHost({ progress: (inner) => nested.push(inner) }));
          }
        },
      }),
    );
    expect(outer).toEqual(alone);
    expect(nested).toEqual(alone);
  });

  test("throws when a host function calls the VM that is calling it", () => {
    let vmRef: { standing(): unknown } | null = null;
    const thrown: unknown[] = [];
    const host = fixedHost({
      progress: () => {
        try {
          vmRef?.standing();
        } catch (error) {
          thrown.push(error);
        }
      },
    });
    const { vm } = vmOf(
      script("scene start", "  {spin()}", "end", "", "function spin()", "  for i = 1, 2000 do", "  end", "end"),
      {},
      host,
    );
    vmRef = vm;
    vm.run();
    expect(thrown.length).toBeGreaterThan(0);
  });

  test("runs the declarations again when the compile says the code they run changed, though the two roots match", () => {
    const session = programSession(
      script(
        "function boost()",
        "  return 2",
        "end",
        "store boosted = boost()",
        "scene start",
        "  Boosted {boosted}.",
        "end",
      ),
    );
    const { vm } = testVm(session.root);
    expect(vm.global("boosted")).toEqual({ ok: true, value: 2 });
    const edited = session.edit("return 2", "return 7");
    expect(vm.setProgramRoot(edited, { initializersChanged: true })).toMatchObject({
      ok: true,
      declarations: "rerun",
    });
    expect(vm.global("boosted")).toEqual({ ok: true, value: 7 });
  });

  test("reports the conditions of declarations an update runs again, and lets a waiting verdict decide them as a reset does", () => {
    const session = programSession(
      script(
        "function pick(value)",
        "  if value then",
        "    return 1",
        "  end",
        "  return 0",
        "end",
        "store flag = pick(true)",
        "store other = 1",
        "scene start",
        "  Flag {flag}.",
        "end",
      ),
    );
    const { vm } = testVm(session.root);
    const natural = vm.reset(1).conditions;
    expect(natural).toEqual([{ site: expect.any(Number), value: true }]);
    const site = natural[0]!.site;

    vm.setDecisions([{ kind: "condition", site, value: false }]);
    expect(vm.reset(1).conditions).toEqual([{ site, value: false }]);
    expect(vm.global("flag")).toEqual({ ok: true, value: 0 });

    expect(vm.setProgramRoot(session.edit("store other = 1", "store other = 2"))).toEqual({
      ok: true,
      declarations: "rerun",
      diagnostics: [],
      conditions: [{ site, value: true }],
    });
    expect(vm.global("flag")).toEqual({ ok: true, value: 1 });

    vm.setDecisions([{ kind: "condition", site, value: false }]);
    expect(vm.setProgramRoot(session.edit("store other = 2", "store other = 3"))).toMatchObject({
      declarations: "rerun",
      conditions: [{ site, value: false }],
    });
    expect(vm.global("flag")).toEqual({ ok: true, value: 0 });
    expect(vm.decisionCursors().taken).toBe(1);

    expect(vm.setProgramRoot(session.edit("  Flag {flag}.", "  Flagged {flag}."))).toEqual({
      ok: true,
      declarations: "carried",
      diagnostics: [],
      conditions: [],
    });
  });
});
