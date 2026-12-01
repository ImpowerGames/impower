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
    const drawn = vmOf(script("store pick = math.random(1, 1000000)", "scene start", "  Hi.", "end"));
    const pick = drawn.vm.global("pick");
    if (!pick.ok) throw new Error("no pick");
    const { vm, diagnostics } = vmOf(
      script(
        "store pick = math.random(1, 1000000)",
        `store broken = pick == ${pick.value} and error("drawn") or 1`,
        "scene start",
        "  Hi.",
        "end",
      ),
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({ severity: "error", global: 0 });
    expect(diagnostics[0]!.message).toContain("drawn");
    expect(diagnostics[0]!.declaration).toBeGreaterThanOrEqual(0);
    expect(vm.global("pick")).toEqual(pick);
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

  test("tells the host it is still running once in every 1,024 instructions", () => {
    const heard: (number | null)[] = [];
    const { vm } = vmOf(
      script("scene start", "  {spin()}", "end", "", "function spin()", "  for i = 1, 2000 do", "  end", "end"),
      {},
      fixedHost({ progress: (at) => heard.push(at) }),
    );
    heard.length = 0;
    const { steps } = vm.run();
    expect(steps).toBeGreaterThan(4 * 1024);
    expect(heard.length).toBeGreaterThanOrEqual(Math.floor(steps / 1024));
    expect(heard.length).toBeLessThanOrEqual(Math.floor(steps / 1024) + 1);
    expect(heard.every((at) => at !== null && at >= 0)).toBe(true);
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
});
