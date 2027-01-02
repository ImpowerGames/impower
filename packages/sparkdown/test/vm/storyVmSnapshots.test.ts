import { describe, expect, test, vi } from "vitest";
import { runToStop, script, vmOf } from "./storyVmHarness";
import { storyVmOf } from "../tsVmInternals";
import { testVm } from "../engineUnderTest";
import { programSession } from "../program/programHarness";

const STORY = script(
  "store gold = 1",
  "scene start",
  "  First.",
  "  & gold = 2",
  "  Second.",
  "  choose",
  "    * Pay",
  "      Paid.",
  "    * Leave",
  "      Left.",
  "  end",
  "  fin",
  "end",
);

describe("the story VM's snapshot operations over ProgramStory", () => {
  test("restores a snapshot in place and in the status it was captured in", () => {
    const { vm } = vmOf(STORY);
    vm.run({ steps: 1 });
    expect(vm.standing().status).toBe("paused");
    const paused = vm.capture("keyframe");
    expect(runToStop(vm).texts).toEqual(["First.", "Second."]);
    expect(vm.global("gold")).toEqual({ ok: true, value: 2 });

    expect(vm.canRestore(paused)).toBe(true);
    expect(vm.restore(paused)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("paused");
    expect(vm.global("gold")).toEqual({ ok: true, value: 1 });
    expect(runToStop(vm).texts).toEqual(["First.", "Second."]);
  });

  test("captures a delta that needs the keyframe before it, and refuses a released snapshot", () => {
    const { vm } = vmOf(STORY);
    const keyframe = vm.capture("keyframe");
    vm.run();
    const delta = vm.capture("delta");
    expect(vm.snapshotNeeds(keyframe)).toEqual([]);
    expect(vm.snapshotNeeds(delta)).toContain(keyframe);
    expect(vm.snapshotsSize([keyframe, delta])).toBeGreaterThan(vm.snapshotsSize([keyframe])! - 1);

    vm.releaseSnapshot(delta);
    expect(vm.snapshotNeeds(delta)).toBeNull();
    expect(vm.restore(delta)).toEqual({ ok: false, failure: { kind: "staleSnapshot" } });
    expect(vm.snapshotsSize([delta])).toBeNull();
    expect(vm.canRestore(delta)).toBe(false);
    expect(vm.restore(keyframe)).toEqual({ ok: true });
  });

  test("refuses a released snapshot once a reset empties the history that kept it", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const beat = vm.captureBeat("delta");
    expect(vm.history().some((record) => record.snapshot === beat)).toBe(true);
    vm.releaseSnapshot(beat);
    expect(vm.canRestore(beat)).toBe(true);
    vm.reset(1);
    expect(vm.history()).toEqual([]);
    expect(vm.canRestore(beat)).toBe(false);
    expect(vm.restore(beat)).toEqual({ ok: false, failure: { kind: "staleSnapshot" } });
  });

  test("refuses a released id taken from the history once a reset empties the history", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const recorded = vm.history().at(-1)!.snapshot;
    vm.releaseSnapshot(recorded);
    expect(vm.canRestore(recorded)).toBe(true);
    vm.reset(1);
    expect(vm.canRestore(recorded)).toBe(false);
  });

  test("keeps a released beat that is captured again, under the same id, after a reset", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const beat = vm.captureBeat("delta");
    vm.releaseSnapshot(beat);
    expect(vm.captureBeat("delta")).toBe(beat);
    vm.reset(1);
    expect(vm.restore(beat)).toEqual({ ok: true });
    expect(vm.captureBeat("delta")).toBe(beat);
  });

  test("records the beat history with the choices taken from each menu", () => {
    const { vm } = vmOf(STORY);
    const menu = runToStop(vm).last.stop;
    if (menu.kind !== "choices") throw new Error("no menu");
    const beat = vm.captureBeat("delta");
    expect(vm.captureBeat("delta")).toBe(beat);
    vm.choose(0);
    runToStop(vm);
    const history = vm.history();
    expect(history.length).toBeGreaterThan(1);
    expect(history.some((record) => record.decisions.includes(menu.choices[0]!.address))).toBe(true);
    expect(history.every((record) => typeof record.snapshot === "number")).toBe(true);
    const at = history[0]!;
    expect(vm.restore(at.snapshot)).toEqual({ ok: true });
    expect(runToStop(vm).texts[0]).toBe("First.");
  });

  describe("a snapshot of a menu's beat, after a choice was made from that menu", () => {
    const pastTheChoice = () => {
      const { vm } = vmOf(STORY);
      const stop = runToStop(vm).last.stop;
      if (stop.kind !== "choices") throw new Error("no menu");
      const [pay, leave] = stop.choices.map((choice) => choice.address) as [number, number];
      const menu = vm.captureBeat("delta");
      vm.choose(0);
      const chosen = vm.captureBeat("delta");
      runToStop(vm);
      return { vm, pay, leave, menu, chosen };
    };
    type Vm = ReturnType<typeof pastTheChoice>["vm"];

    const saved = (result: { ok: boolean; save?: string }) => {
      if (!result.ok) throw new Error("not saved");
      return result.save!;
    };
    const decided = (save: string): number[] =>
      JSON.parse(save).beats.flatMap((beat: any) => beat.decisions.map((d: any) => d.a.ch[2]));
    const taken = (vm: Vm) => vm.history().flatMap((record) => record.decisions);

    test("keeps the choice on its beat when a rewind restores it, until another choice replaces it", () => {
      const { vm, menu, pay, leave } = pastTheChoice();
      expect(vm.restore(menu)).toEqual({ ok: true });
      expect(taken(vm)).toEqual([pay]);
      expect(runToStop(vm).last.stop.kind).toBe("choices");
      vm.choose(1);
      expect(taken(vm)).toEqual([leave]);
      expect(runToStop(vm).texts).toEqual(["Leave", "Left."]);
      const save = saved(vm.toSave(""));
      expect(decided(save)).toEqual([1]);
      const resumed = vmOf(STORY).vm;
      expect(resumed.loadSave(save)).toMatchObject({ ok: true });
      expect(taken(resumed)).toEqual([leave]);
    });

    test("is saved as reached with only what came before it, wherever the story stands and whichever choice was made since", () => {
      const { vm, menu, chosen, pay } = pastTheChoice();
      const reached = (snapshot: number) => saved(vm.toSaveAt(snapshot, "", "reached"));
      const past = [reached(menu), reached(chosen)];
      expect(past.map(decided)).toEqual([[], [0]]);
      vm.restore(menu, "exact");
      expect([reached(menu), reached(chosen)]).toEqual(past);
      runToStop(vm);
      vm.choose(1);
      runToStop(vm);
      expect([reached(menu), reached(chosen)]).toEqual(past);
      const atMenu = vmOf(STORY).vm;
      expect(atMenu.loadSave(past[0]!)).toMatchObject({ ok: true, chose: null });
      expect(runToStop(atMenu).last.stop.kind).toBe("choices");
      const afterPay = vmOf(STORY).vm;
      expect(afterPay.loadSave(past[1]!)).toMatchObject({ ok: true, report: { chosen: "taken" } });
      expect(taken(afterPay)).toEqual([pay]);
      expect(runToStop(afterPay).texts).toEqual(["Pay", "Paid."]);
    });

    for (const kind of ["delta", "keyframe"] as const) {
      test(`every snapshot is saved as reached with the same text whatever is played after it (${kind})`, () => {
        const { vm } = vmOf(STORY);
        const kept: { at: string; snapshot: number; save: string }[] = [];
        const reached = (snapshot: number) => saved(vm.toSaveAt(snapshot, "", "reached"));
        const take = (at: string) => {
          for (const snapshot of [vm.capture(kind), vm.captureBeat(kind)]) {
            expect(vm.canSaveAt(snapshot)).toBe(true);
            kept.push({ at, snapshot, save: reached(snapshot) });
          }
        };
        const check = () => {
          expect(kept.filter(({ snapshot, save }) => reached(snapshot) !== save).map(({ at }) => at)).toEqual([]);
        };
        take("the start");
        while (vm.standing().status !== "choosing") {
          vm.run();
          take(vm.standing().status);
          check();
        }
        vm.choose(0);
        take("the choice");
        runToStop(vm);
        check();
        for (const { snapshot } of [...kept].reverse()) {
          for (const placement of ["exact", "translated"] as const) {
            expect(vm.restore(snapshot, placement)).toEqual({ ok: true });
            runToStop(vm);
            check();
            if (vm.standing().status === "choosing") {
              vm.choose(1);
              runToStop(vm);
              check();
            }
          }
        }
      });
    }

    test("is saved in play with the choice its beat records", () => {
      const { vm, menu } = pastTheChoice();
      expect(decided(saved(vm.toSaveAt(menu, "", "beat")))).toEqual([0]);
      expect(decided(saved(vm.toSaveAt(menu, "", "history")))).toEqual([0]);
      vm.restore(menu);
      expect(decided(saved(vm.toSaveAt(menu, "", "beat")))).toEqual([0]);
    });
  });

  test("loads a snapshot as its save would load, refusing one after a choice", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const loaded = vm.capture("keyframe");
    runToStop(vm);
    expect(vm.loadSnapshot(loaded)).toEqual({ ok: true });
    expect(vm.history()).toHaveLength(1);
    expect(runToStop(vm).texts).toEqual(["Second."]);
    vm.choose(0);
    const after = vm.captureBeat("delta");
    expect(vm.loadSnapshot(after)).toEqual({ ok: false, failure: { kind: "unloadable" } });
    expect(vm.loadSnapshot(-1)).toEqual({ ok: false, failure: { kind: "staleSnapshot" } });
  });

  test("gives a released snapshot that nothing needs a new id when the same story is captured again", () => {
    const { vm } = vmOf(STORY);
    expect(vm.history()).toEqual([]);
    const first = vm.captureBeat("delta");
    vm.releaseSnapshot(first);
    const again = vm.captureBeat("delta");
    expect(again).not.toBe(first);
    expect(vm.canRestore(first)).toBe(false);
    expect(vm.canRestore(again)).toBe(true);
  });

  test("resolves a beat's snapshot id from the history while its snapshot is still held, after the beat is replaced by a keyframe and many others are captured", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    vm.run();
    const historyId = vm.history().at(-1)!.snapshot;
    const held = storyVmOf(vm).programSnapshotOf(historyId)!;
    const promoted = vm.captureBeat("keyframe");
    expect(promoted).not.toBe(historyId);
    for (let i = 0; i < 1100; i += 1) {
      vm.capture("keyframe");
    }
    expect(storyVmOf(vm).programSnapshotOf(historyId)).toBe(held);
    expect(vm.snapshotNeeds(historyId)).not.toBeNull();
    expect(vm.loadSnapshot(historyId)).toEqual({ ok: true });
  });

  test("counts a menu's choice runs in the size of a snapshot taken at the menu", () => {
    const sizeAtMenu = (option: string) => {
      const { vm } = vmOf(script("scene start", "  choose", `    * ${option}`, "      Done.", "  end", "end"));
      expect(runToStop(vm).last.stop.kind).toBe("choices");
      const snapshot = vm.capture("keyframe");
      expect(storyVmOf(vm).programSnapshotOf(snapshot)!.positional.choices).toHaveLength(1);
      return vm.snapshotsSize([snapshot])!;
    };
    expect(sizeAtMenu(`<b>${"y".repeat(4000)}</b>`) - sizeAtMenu("<b>y</b>")).toBeGreaterThanOrEqual(4 * 3999);
  });
});

describe("the size of snapshots asked for within a budget", () => {
  const WIDE = 2000;

  const HOLDING = script(
    "store bag = {}",
    "store spare = {}",
    "store gold = 1",
    "function counter()",
    "  local n = 0",
    "  return function()",
    "    n = n + 1",
    "    return n",
    "  end",
    "end",
    "store count = nil",
    "scene start",
    "  & count = counter()",
    "  First.",
    "  & bag.first = { name = 'one' }",
    "  & count()",
    "  Second.",
    `  & bag.first.name = string.rep('y', ${WIDE})`,
    "  & count()",
    "  Third.",
    "  & spare = bag",
    "  & bag = { again = spare }",
    "  & spare.loop = bag",
    "  Fourth.",
    "  & table.clear(spare)",
    "  Fifth.",
    "  & gold = 2",
    "  Sixth.",
    "  fin",
    "end",
  );

  const nextBeat = (vm: ReturnType<typeof vmOf>["vm"]): boolean => {
    for (let guard = 0; guard < 100; guard += 1) {
      const kind = vm.run().stop.kind;
      if (kind === "beat" || kind === "ended") {
        return kind === "beat";
      }
    }
    throw new Error("The story did not reach a beat within 100 runs.");
  };

  test("counts no more tables at a beat as the snapshots already listed grow in number", () => {
    const interval = 50;
    const beats = interval * 6;
    const { vm } = vmOf(
      script(
        "store payload = {}",
        "scene start",
        ...Array.from({ length: beats }, (_, i) => [
          `  & payload = { name = "table ${i}", inner = { at = ${i} } }`,
          `  Beat ${i}.`,
        ]).flat(),
        "  fin",
        "end",
      ),
    );
    const counting = vi.spyOn(storyVmOf(vm).story.snapshots, "pristineTable");
    const held: number[] = [];
    const counted = Array.from({ length: beats / interval }, () => {
      let tables = 0;
      for (let beat = 0; beat < interval; beat += 1) {
        expect(nextBeat(vm)).toBe(true);
        held.push(vm.captureBeat(held.length % interval === 0 ? "keyframe" : "delta"));
        const before = counting.mock.calls.length;
        vm.snapshotsSize(held, Infinity);
        tables += counting.mock.calls.length - before;
      }
      return tables;
    });
    const early = counted[1]!;
    const late = counted.at(-1)!;
    expect(early).toBeGreaterThan(0);
    expect(late, `${early} tables were counted over ${interval} beats early in the run and ${late} later`).toBeLessThanOrEqual(early);
  });

  test("answers at least the estimate while the story changes what the snapshots hold", () => {
    const { vm } = vmOf(HOLDING);
    const held: number[] = [];
    while (nextBeat(vm)) {
      held.push(vm.captureBeat(held.length % 3 === 0 ? "keyframe" : "delta"));
      const size = vm.snapshotsSize(held)!;
      expect(vm.snapshotsSize(held, Infinity), `after beat ${held.length}`).toBeGreaterThanOrEqual(size);
      expect(vm.snapshotsSize(held, 0), `after beat ${held.length}`).toBe(size);
    }
    expect(held).toHaveLength(6);
  });

  test("counts what the host writes into a table the snapshots hold", () => {
    const { vm } = vmOf(HOLDING);
    nextBeat(vm);
    const held = [vm.captureBeat("keyframe")];
    const before = vm.snapshotsSize(held, Infinity)!;
    expect(vm.setHostField(["bag", "label"], "x".repeat(WIDE))).toEqual({ ok: true });
    const after = vm.snapshotsSize(held, Infinity)!;
    expect(after - before).toBeGreaterThanOrEqual(WIDE * 2);
    expect(after).toBeGreaterThanOrEqual(vm.snapshotsSize(held)!);
  });

  test("counts what a restore puts back into a table the snapshots hold", () => {
    const { vm } = vmOf(HOLDING);
    const held: number[] = [];
    for (let beat = 0; beat < 5; beat += 1) {
      nextBeat(vm);
      held.push(vm.captureBeat("delta"));
    }
    vm.snapshotsSize(held, Infinity);
    for (const snapshot of [...held].reverse()) {
      expect(vm.restore(snapshot)).toEqual({ ok: true });
      expect(vm.snapshotsSize(held, Infinity)).toBeGreaterThanOrEqual(vm.snapshotsSize(held)!);
    }
  });

  test("answers for the listed snapshots after one is taken out of the list, and declines a stale one", () => {
    const { vm } = vmOf(HOLDING);
    const held: number[] = [];
    for (let beat = 0; beat < 5; beat += 1) {
      nextBeat(vm);
      held.push(vm.captureBeat("delta"));
    }
    vm.snapshotsSize(held, Infinity);
    const fewer = held.slice(0, 2);
    expect(vm.snapshotsSize(fewer, Infinity)).toBe(vm.snapshotsSize(fewer));
    const loose = vm.capture("keyframe");
    expect(vm.snapshotsSize([...held, loose], Infinity)).not.toBeNull();
    vm.releaseSnapshot(loose);
    expect(vm.snapshotsSize([...held, loose], Infinity)).toBeNull();
    expect(vm.snapshotsSize(held, Infinity)).toBe(vm.snapshotsSize(held));
  });

  test("declines a released snapshot once the history that kept it moves on", () => {
    const { vm } = vmOf(HOLDING, { rewindBeats: 2, saveHistory: 2 });
    nextBeat(vm);
    const first = vm.captureBeat("keyframe");
    nextBeat(vm);
    const second = vm.captureBeat("keyframe");
    vm.releaseSnapshot(first);
    expect(vm.snapshotsSize([first, second], Infinity)).not.toBeNull();
    for (let beat = 0; beat < 4; beat += 1) {
      nextBeat(vm);
    }
    expect(vm.history().some((record) => record.snapshot === first)).toBe(false);
    expect(vm.snapshotsSize([first, second], Infinity)).toBeNull();
  });

  const afterAnEdit = (asked: "before the edit" | "after the edit") => {
    const session = programSession(
      script(
        "store bag = {}",
        "function grow()",
        `  bag.label = string.rep('x', ${WIDE})`,
        "end",
        "scene start",
        "  First.",
        "  fin",
        "end",
      ),
    );
    const { vm } = testVm(session.root);
    const held = [vm.capture("keyframe")];
    const ask = () => vm.snapshotsSize(held, Infinity)!;
    let before = asked === "before the edit" ? ask() : 0;
    expect(storyVmOf(vm).setProgramRoot(session.edit("First.", "Changed."))).toMatchObject({
      ok: true,
      declarations: "carried",
    });
    if (asked === "after the edit") {
      before = ask();
    }
    expect(vm.call("grow", [])).toMatchObject({ ok: true });
    return { grown: ask() - before, short: vm.snapshotsSize(held)! - ask() };
  };

  test.each(["before the edit", "after the edit"] as const)(
    "counts what a carried table gains after an edit of the program, when last asked %s",
    (asked) => {
      const { grown, short } = afterAnEdit(asked);
      expect(grown).toBeGreaterThanOrEqual(WIDE * 2);
      expect(short).toBeLessThanOrEqual(0);
    },
  );
});
