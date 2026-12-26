import { describe, expect, test, vi } from "vitest";
import { fixedHost, testVm } from "../engineUnderTest";
import { programSession } from "../program/programHarness";
import { rootOf, runToStop, script, vmOf } from "./storyVmHarness";
import { vmBackendUnderTest } from "../vmUnderTest";

const tableOf = (vm: ReturnType<typeof vmOf>["vm"], name: string): number => {
  const value = vm.variables({ kind: "globals" })!.find((variable) => variable.name === name)!.value;
  if (value.kind !== "table") throw new Error(`${name} is not a table`);
  return value.table;
};

describe("the story VM's surface at its boundaries over ProgramStory", () => {
  test("stops with left before an instruction outside the scene a run stays within", () => {
    const { vm } = vmOf(
      script("scene start", "  Here.", "  -> elsewhere", "end", "scene elsewhere", "  There.", "end"),
    );
    const { texts, last } = runToStop(vm, { within: "start" }, ["left", "ended"]);
    expect(texts).toEqual(["Here."]);
    expect(last.stop).toEqual({ kind: "left", scene: "elsewhere" });
    expect(vm.standing().status).toBe("paused");
    expect(vm.run({ within: "start" })).toMatchObject({ stop: { kind: "left" }, steps: 0 });
    expect(runToStop(vm).texts).toEqual(["There."]);
  });

  test("loads a snapshot captured inside a line into that line", () => {
    const { vm } = vmOf(script("scene start", "  First {1 + 1} line.", "  Second.", "end"));
    vm.run({ steps: 1 });
    const paused = vm.capture("keyframe");
    expect(runToStop(vm).texts).toEqual(["First 2 line.", "Second."]);
    expect(vm.loadSnapshot(paused)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("paused");
    expect(runToStop(vm).texts).toEqual(["First 2 line.", "Second."]);
  });

  test("returns the snapshot it holds when a beat capture asks for a keyframe of an unchanged story", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const first = vm.captureBeat("keyframe");
    expect(vm.captureBeat("keyframe")).toBe(first);
    expect(vm.captureBeat("delta")).toBe(first);
  });

  test("names the flow of a snapshot's position that a replaced program no longer holds", () => {
    const session = programSession(
      script("scene start", "  -> side", "end", "scene side", "  Line A.", "  Line B.", "end"),
    );
    const { vm } = testVm(session.root);
    vm.run({ steps: 2 });
    const inside = vm.capture("keyframe");
    vmBackendUnderTest.update(vm, session.edit("  Line A.\n  Line B.\n", "  Other.\n"));
    expect(vm.restore(inside, "exact")).toEqual({
      ok: false,
      failure: { kind: "unplaced", flow: "side" },
    });
  });

  test("keeps the host's own field when a restore puts back a table the story wrote", () => {
    const { vm } = vmOf(script("store hud = {coins = 2}", "scene start", "  Hello.", "end"));
    const before = vm.capture("keyframe");
    const hud = tableOf(vm, "hud");
    expect(vm.setEntry(hud, "coins", 9)).toEqual({ ok: true });
    expect(vm.setHostField(["hud", "loading"], true)).toEqual({ ok: true });
    expect(vm.restore(before)).toEqual({ ok: true });
    expect(vm.global("hud")).toEqual({ ok: true, value: { coins: 2, loading: true } });
    expect(vm.setHostField(["hud", "loading"], null)).toEqual({ ok: true });
    expect(vm.restore(before)).toEqual({ ok: true });
    expect(vm.global("hud")).toEqual({ ok: true, value: { coins: 2 } });
  });

  test("copies an own __proto__ key in and out as an entry", () => {
    const { vm } = vmOf(script("store bag = {}", "scene start", "  Hello.", "end"));
    const map = JSON.parse('{"__proto__":{"x":1},"y":2}');
    expect(vm.setGlobal("bag", map)).toEqual({ ok: true });
    const read = vm.global("bag");
    if (!read.ok) throw new Error("no bag");
    expect(Object.getPrototypeOf(read.value)).toBe(Object.prototype);
    expect(Object.hasOwn(read.value as object, "__proto__")).toBe(true);
    expect(JSON.stringify(read.value)).toBe('{"__proto__":{"x":1},"y":2}');
  });

  test("reads a save header whose format is not a number as unreadable", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const odd = '{"engine":"program","format":{"toString":0}}';
    expect(vm.parseSave(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.checkSave(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.loadSave(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.loadSaveValues(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
  });

  test("answers null for a position or a key in a form it cannot read", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const at = vm.standing().at!;
    expect(vm.savedInstruction(at + 1_000)).toBeNull();
    expect(vm.placeSavedInstruction('{"l":[null],"f":"start"}')).toBeNull();
    expect(vm.placeSavedInstruction('{"l":[[0,"x"]],"f":"start"}')).toBeNull();
    expect(vm.placeSavedStatement('{"st":{"levels":[null]}}')).toBeNull();
    expect(vm.placeSavedStatement('{"st":{"levels":[{}]}}')).toBeNull();
    expect(vm.placeSavedKey("form:{")).toBeNull();
    expect(vm.placeSavedKey('form:{"forms":null}')).toBeNull();
    expect(vm.applySaveValues([{ key: "form:{", value: 1 }]).skipped).toEqual([
      { key: "form:{", reason: "unknownKey" },
    ]);
  });

  test("checks each save value against the story as the changes before it left it", () => {
    const story = script("store bag = {coins = 2}", "scene start", "  Hello.", "end");
    const { vm } = vmOf(story);
    expect(
      vm.applySaveValues([
        { key: "store:bag", value: 0 },
        { key: "store:bag.coins", value: 9 },
      ]).skipped,
    ).toEqual([{ key: "store:bag.coins", reason: "unknownKey" }]);
    expect(vm.global("bag")).toEqual({ ok: true, value: 0 });

    const preset = vmOf(story).vm;
    const started = preset.start(
      { kind: "beginning" },
      {
        seed: 1,
        values: [
          { key: "store:bag.coins", value: 9 },
          { key: "store:bag", value: 0 },
        ],
      },
    );
    expect(started).toMatchObject({ ok: true, skipped: [{ key: "store:bag.coins", reason: "unknownKey" }] });
    expect(preset.global("bag")).toEqual({ ok: true, value: 0 });
  });

  test("records a table field a save value or a preset writes in the changed set", () => {
    const story = script("store bag = {coins = 2}", "scene start", "  Hello.", "end");
    const { vm } = vmOf(story);
    vm.trackChanges("on");
    const bag = tableOf(vm, "bag");
    expect(vm.applySaveValues([{ key: "store:bag.coins", value: 9 }]).skipped).toEqual([]);
    expect(vm.takeChanges().tables).toEqual([bag]);

    const preset = vmOf(story).vm;
    preset.trackChanges("on");
    const presetBag = tableOf(preset, "bag");
    expect(
      preset.start({ kind: "beginning" }, { seed: 0, values: [{ key: "store:bag.coins", value: 9 }] }),
    ).toMatchObject({ ok: true, skipped: [] });
    expect(preset.global("bag")).toEqual({ ok: true, value: { coins: 9 } });
    expect(preset.takeChanges().tables).toEqual([presetBag]);
  });

  test("leaves the story where it stands when it writes a save of a snapshot", () => {
    const { vm } = vmOf(script("store hud = {coins = 2}", "scene start", "  Hello.", "end"));
    const keyframe = vm.capture("keyframe");
    expect(vm.setEntry(tableOf(vm, "hud"), "coins", 9)).toEqual({ ok: true });
    vm.capture("delta");
    expect(vm.setHostField(["hud", "loading"], true)).toEqual({ ok: true });
    expect(vm.toSaveAt(keyframe, "", "beat").ok).toBe(true);
    expect(vm.global("hud")).toEqual({ ok: true, value: { coins: 9, loading: true } });
    expect(vm.toSave("").ok).toBe(true);
    expect(vm.captureBeat("keyframe")).toBeGreaterThan(0);
    expect(vm.global("hud")).toEqual({ ok: true, value: { coins: 9, loading: true } });
  });

  test("writes a declared table's anchor in a save after a restore of a snapshot taken before a reset", () => {
    const { vm } = vmOf(script("store hud = {coins = 2}", "scene start", "  Hello.", "  Bye.", "end"));
    const anchored = () => {
      const saved = vm.toSave("");
      if (!saved.ok) throw new Error("no save");
      return JSON.stringify(JSON.parse(saved.save)).includes('"anchor":"[\\"hud\\"]"');
    };
    vm.run();
    const before = vm.capture("keyframe");
    expect(anchored()).toBe(true);
    vm.reset();
    expect(vm.restore(before, "exact")).toEqual({ ok: true });
    expect(anchored()).toBe(true);
    expect(runToStop(vm).texts).toEqual(["Bye."]);
  });

  describe("rebuilds a define's unsaved fields on a load after a restore brought back the declarations an edit carried", () => {
    const GUIDE = script(
      "define guide {",
      "  store mood = 1",
      '  title = "calm"',
      "}",
      "",
      "-> start",
      "scene start",
      "  Before.",
      "  Restored {guide.title}.",
      '  & guide.title = "stern"',
      "  After.",
      "end",
    );
    const titleOf = (vm: ReturnType<typeof testVm>["vm"]) => {
      const guide = vm.global("guide");
      if (!guide.ok || !guide.value || typeof guide.value !== "object") throw new Error(JSON.stringify(guide));
      return (guide.value as Record<string, unknown>)["title"];
    };
    const carriedAfterWrite = () => {
      const session = programSession(GUIDE);
      const { vm } = testVm(session.root);
      vm.run();
      const saved = vm.toSave("");
      if (!saved.ok) throw new Error("no save");
      runToStop(vm);
      expect(titleOf(vm)).toBe("stern");
      expect(vmBackendUnderTest.update(vm, session.edit("After.", "After edited."))).toMatchObject({
        ok: true,
        declarations: "carried",
      });
      return { vm, saved: saved.save };
    };

    test("after a reset", () => {
      const { vm, saved } = carriedAfterWrite();
      const snapshot = vm.capture("keyframe");
      vm.reset();
      expect(vm.restore(snapshot, "exact")).toEqual({ ok: true });
      expect(vm.loadSave(saved).ok).toBe(true);
      expect(titleOf(vm)).toBe("calm");
    });

    test("after a load", () => {
      const { vm, saved } = carriedAfterWrite();
      const snapshot = vm.capture("keyframe");
      expect(vm.loadSave(saved).ok).toBe(true);
      expect(titleOf(vm)).toBe("calm");
      expect(vm.restore(snapshot, "exact")).toEqual({ ok: true });
      expect(titleOf(vm)).toBe("stern");
      expect(vm.loadSave(saved).ok).toBe(true);
      expect(titleOf(vm)).toBe("calm");
    });

    test("after a load that failed and rolled back", () => {
      const { vm, saved } = carriedAfterWrite();
      const broken = JSON.parse(saved);
      broken.beats[0].variablesState = {
        ...broken.beats[0].variablesState,
        bad: { anchor: '["guide"]', obj: { mood: 50 }, mt: null },
      };
      expect(vm.loadSaveValues(JSON.stringify(broken)).ok).toBe(false);
      expect(vm.loadSave(saved).ok).toBe(true);
      expect(titleOf(vm)).toBe("calm");
    });
  });

  test("refuses in checkSave a save that loadSave would refuse while decoding it", () => {
    const { vm } = vmOf(script("store gold = 1", "scene start", "  Hello.", "  Bye.", "end"));
    vm.run();
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const save = JSON.parse(saved.save);
    for (const beat of save.beats) {
      beat.evalStack = null;
    }
    const broken = JSON.stringify(save);
    const loaded = vm.sibling(fixedHost()).vm.loadSave(broken);
    expect(loaded.ok).toBe(false);
    const before = vm.standing();
    expect(vm.checkSave(broken)).toMatchObject({ ok: false, failure: { kind: loaded.ok ? "" : loaded.failure.kind } });
    expect(vm.standing()).toEqual(before);
    expect(vm.checkSave(saved.save)).toEqual({ ok: true });
    expect(runToStop(vm).texts).toEqual(["Bye."]);
  });

  test("captures the stopped story after end, not the story before it", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const ready = vm.captureBeat("keyframe");
    vm.end();
    const ended = vm.captureBeat("keyframe");
    expect(ended).not.toBe(ready);
    expect(vm.restore(ended)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("stopped");
  });

  test("keeps a loaded snapshot's line in the history record the load made", () => {
    const { vm } = vmOf(script("scene start", "  First {1 + 1} line.", "  Second.", "end"));
    vm.run({ steps: 1 });
    const paused = vm.capture("keyframe");
    expect(vm.loadSnapshot(paused)).toEqual({ ok: true });
    const record = vm.history()[0]!.snapshot;
    runToStop(vm);
    expect(vm.restore(record)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("paused");
    expect(runToStop(vm).texts).toEqual(["First 2 line.", "Second."]);
  });

  test("stands paused after a run left the scene before it began a line", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const left = vm.run({ within: "elsewhere" });
    expect(left).toMatchObject({ stop: { kind: "left", scene: "start" }, steps: 0 });
    expect(vm.standing().status).toBe("paused");
    expect(vm.call("missing", [])).toEqual({ ok: false, failure: { kind: "unknownFunction" } });
    const outside = vm.capture("keyframe");
    expect(runToStop(vm).texts).toEqual(["Hello."]);
    expect(vm.restore(outside)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("paused");
    expect(runToStop(vm).texts).toEqual(["Hello."]);
  });

  test("keeps a string key that only looks like a table reference", () => {
    const { vm } = vmOf(script("store hud = {}", "scene start", "  Hello.", "end"));
    expect(vm.setGlobal("hud", { "__tableid:author-key": 7, normal: 2 })).toEqual({ ok: true });
    expect(vm.global("hud")).toEqual({ ok: true, value: { "__tableid:author-key": 7, normal: 2 } });
    expect(vm.entries(tableOf(vm, "hud"))!.map((entry) => entry.key).sort()).toEqual([
      "__tableid:author-key",
      "normal",
    ]);
    expect(vm.setGlobal("hud", { "__tableid:1": 7, normal: 2 })).toEqual({ ok: true });
    expect(vm.global("hud")).toEqual({ ok: true, value: { normal: 2 } });
  });

  test("names an instruction only by the address of its first word", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "  Bye.", "end"));
    const at = vm.standing().at!;
    expect(vm.savedInstruction(at + 0.5)).toBeNull();
    expect(vm.savedInstruction(at + 1)).toBeNull();
    expect(vm.start({ kind: "address", address: at + 1 })).toEqual({
      ok: false,
      failure: { kind: "unknownAddress", address: at + 1 },
    });
    const saved = vm.savedInstruction(at)!;
    expect(vm.placeSavedInstruction(saved.replace(/"o":\d+/, '"o":1'))).toBeNull();
    expect(vm.placeSavedInstruction(saved)).toBe(at);
    const form = JSON.parse(saved);
    form.l[0][0] = "not a block";
    expect(vm.placeSavedInstruction(JSON.stringify(form))).toBeNull();
  });

  test("writes a save and a keyframe of a paused line without erasing the host's fields", () => {
    const paused = () => {
      const { vm } = vmOf(script("store hud = {coins = 2}", "scene start", "  Hello.", "end"));
      const hud = tableOf(vm, "hud");
      vm.capture("keyframe");
      expect(vm.setEntry(hud, "coins", 5)).toEqual({ ok: true });
      expect(vm.run({ steps: 1 }).stop.kind).toBe("stepLimit");
      expect(vm.snapshotNeeds(vm.captureBeat("delta"))!.length).toBeGreaterThan(0);
      expect(vm.setEntry(hud, "coins", 9)).toEqual({ ok: true });
      vm.capture("delta");
      expect(vm.setHostField(["hud", "loading"], true)).toEqual({ ok: true });
      return vm;
    };
    const saving = paused();
    expect(saving.toSave("").ok).toBe(true);
    expect(saving.global("hud")).toEqual({ ok: true, value: { coins: 9, loading: true } });
    const promoting = paused();
    expect(promoting.snapshotNeeds(promoting.captureBeat("keyframe"))).toEqual([]);
    expect(promoting.global("hud")).toEqual({ ok: true, value: { coins: 9, loading: true } });
  });

  test("checks and refuses saves without erasing the host's fields or replacing the held snapshot", () => {
    const marked = () => {
      const { vm } = vmOf(script("store hud = {coins = 2}", "scene start", "  Hello.", "end"));
      vm.capture("keyframe");
      expect(vm.setEntry(tableOf(vm, "hud"), "coins", 9)).toEqual({ ok: true });
      vm.capture("delta");
      const saved = vm.toSave("");
      if (!saved.ok) throw new Error("no save");
      const beat = vm.captureBeat("keyframe");
      expect(vm.setHostField(["hud", "loading"], true)).toEqual({ ok: true });
      return { vm, save: saved.save, beat };
    };
    const checked = marked();
    expect(JSON.parse(checked.save).beats[0].variablesState.hud.anchor).toBeTypeOf("string");
    expect(checked.vm.checkSave(checked.save)).toEqual({ ok: true });
    expect(checked.vm.global("hud")).toEqual({ ok: true, value: { coins: 9, loading: true } });
    expect(checked.vm.captureBeat("keyframe")).toBe(checked.beat);

    for (const operation of ["checkSave", "loadSave", "loadSaveValues"] as const) {
      const { vm, save, beat } = marked();
      const written = JSON.parse(save);
      written.beats[0].variablesState.hud = { ...written.beats[0].variablesState.hud, obj: { coins: 50 }, mt: null };
      expect(vm[operation](JSON.stringify(written)).ok).toBe(false);
      expect(vm.global("hud")).toEqual({ ok: true, value: { coins: 9, loading: true } });
      expect(vm.captureBeat("keyframe")).toBe(beat);
      expect(runToStop(vm).texts).toEqual(["Hello."]);
    }
  });

  test("ends a paused line so that a save or a capture holds the stopped story", () => {
    const { vm } = vmOf(script("scene start", "  First {1 + 1} line.", "end"));
    vm.run({ steps: 1 });
    const before = vm.captureBeat("delta");
    vm.end();
    const ended = vm.captureBeat("delta");
    expect(ended).not.toBe(before);
    expect(vm.restore(ended)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("stopped");
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const other = vm.sibling(fixedHost()).vm;
    expect(other.loadSave(saved.save).ok).toBe(true);
    expect(other.standing().status).toBe("stopped");
  });

  test("keeps a ready snapshot ready and captures a left stop as paused inside its line", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const ready = vm.captureBeat("keyframe");
    expect(vm.run({ within: "elsewhere" }).stop.kind).toBe("left");
    expect(vm.captureBeat("keyframe")).toBe(ready);
    const outside = vm.capture("keyframe");
    expect(outside).not.toBe(ready);
    expect(vm.restore(ready)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("ready");
    expect(vm.restore(outside)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("paused");
  });

  test("declines a call once a run has left the scene, since the story then stands inside its line", () => {
    const { vm } = vmOf(
      script("scene start", "  Hello.", "end", "", "function answer()", "  return 42", "end"),
    );
    expect(vm.call("answer", [])).toMatchObject({ ok: true, values: [42] });
    expect(vm.run({ within: "elsewhere" }).stop.kind).toBe("left");
    expect(vm.call("answer", [])).toEqual({ ok: false, failure: { kind: "paused" } });
    expect(vm.callTracked("answer", [])).toEqual({ ok: false, failure: { kind: "paused" } });
  });

  test("restores a beat capture taken after a left stop to the start of its beat", () => {
    const { vm } = vmOf(script("scene start", "  First {1 + 1} line.", "end"));
    const first = vm.standing().at;
    expect(vm.run({ within: "elsewhere" }).stop.kind).toBe("left");
    vm.capture("keyframe");
    vm.run({ steps: 2 });
    const beat = vm.captureBeat("delta");
    expect(vm.restore(beat)).toEqual({ ok: true });
    expect(vm.standing()).toMatchObject({ status: "ready", at: first });
    expect(runToStop(vm).texts).toEqual(["First 2 line."]);
  });

  test("keeps the site of a showing menu when a function is called", () => {
    const { vm } = vmOf(
      script(
        "scene start",
        "  choose",
        "    * Pay",
        "      Paid.",
        "    * Leave",
        "      Left.",
        "  end",
        "end",
        "",
        "function answer()",
        "  local total = 0",
        "  for i = 1, 3 do",
        "    total = total + i",
        "  end",
        "  return 42",
        "end",
      ),
    );
    const menu = runToStop(vm).last.stop;
    if (menu.kind !== "choices") throw new Error("no menu");
    expect(vm.call("answer", [])).toMatchObject({ ok: true, values: [42] });
    expect(vm.run().stop).toMatchObject({ kind: "choices", site: menu.site });
    vm.extendDecisions([{ kind: "choice", site: menu.site, choice: menu.choices[1]!.address }]);
    expect(vm.run().stop).toMatchObject({ kind: "chose", index: 1 });
  });

  test("writes through the exact key an entry gave", () => {
    const { vm } = vmOf(script("store bag = {}", "scene start", "  Hello.", "end"));
    expect(vm.setGlobal("bag", { "01": "leading", "1": "canonical" })).toEqual({ ok: true });
    const bag = tableOf(vm, "bag");
    const leading = vm.entries(bag)!.find((entry) => entry.value.kind === "value" && entry.value.value === "leading")!;
    expect(leading.key).toBe("01");
    expect(vm.setEntry(bag, leading.key, "changed")).toEqual({ ok: true });
    expect(vm.global("bag")).toEqual({ ok: true, value: { "01": "changed", "1": "canonical" } });
  });

  test("copies a map that only names a closure field as a map", () => {
    const { vm } = vmOf(script("store bag = {}", "scene start", "  Hello.", "end"));
    expect(vm.setGlobal("bag", { __closure_fn: "author data", n: 5 })).toEqual({ ok: true });
    expect(vm.global("bag")).toEqual({ ok: true, value: { __closure_fn: "author data", n: 5 } });
  });

  test("reads a save header whose versions are not text as unreadable", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const odd = '{"engine":"program","format":1,"gameVersion":{"toString":0}}';
    expect(vm.parseSave(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.checkSave(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.loadSave(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.loadSaveValues(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
  });

  test("captures a keyframe first after checking a save on a story never captured", () => {
    const story = script("store gold = 1", "scene start", "  Hello.", "end");
    const writer = vmOf(story).vm;
    writer.run();
    const saved = writer.toSave("");
    if (!saved.ok) throw new Error("no save");
    const { vm } = vmOf(story);
    expect(vm.checkSave(saved.save)).toEqual({ ok: true });
    expect(vm.snapshotNeeds(vm.capture("delta"))).toEqual([]);
  });

  test("counts in a run only the draws its own story made", () => {
    const inner = vmOf(script("scene start", "  Hello.", "end", "", "function roll()", "  return math.random(1, 6)", "end")).vm;
    let innerDraws = 0;
    const { vm } = vmOf(
      script("scene start", "  {spin()}", "end", "", "function spin()", "  for i = 1, 2000 do", "  end", "end"),
      {},
      fixedHost({
        progress: () => {
          const rolled = inner.call("roll", []);
          innerDraws += rolled.ok ? rolled.draws : 0;
        },
      }),
    );
    const run = vm.run();
    expect(innerDraws).toBeGreaterThan(0);
    expect(run.draws).toBe(0);
  });
  test("keeps the site of a restored menu", () => {
    const { vm } = vmOf(
      script("scene start", "  choose", "    * Pay", "      Paid.", "    * Leave", "      Left.", "  end", "end"),
    );
    const shown = runToStop(vm, { recordExecuted: true }).last;
    const menu = shown.stop;
    if (menu.kind !== "choices") throw new Error("no menu");
    expect(menu.site).toBe(shown.executed.at(-1));
    const at = vm.capture("keyframe");
    vm.choose(0);
    runToStop(vm);
    expect(vm.restore(at)).toEqual({ ok: true });
    expect(vm.run().stop).toMatchObject({ kind: "choices", site: menu.site });
    vm.extendDecisions([{ kind: "choice", site: menu.site, choice: menu.choices[1]!.address }]);
    expect(vm.run().stop).toMatchObject({ kind: "chose", index: 1 });
  });

  test("reads and writes a global, not a local that shadows it", () => {
    const { vm } = vmOf(
      script(
        "store n = 1",
        "store bag = {field = 1}",
        "scene start",
        "  local n = 9",
        "  local bag = {field = 5}",
        "  Here {n}.",
        "end",
      ),
    );
    const shadowed = () =>
      vm.variables({ kind: "frame", thread: 0, frame: vm.frames(0)!.length - 1 })?.some((local) => local.name === "bag");
    while (!shadowed()) {
      vm.run({ steps: 1 });
    }
    expect(vm.global("n")).toEqual({ ok: true, value: 1 });
    expect(vm.setHostField(["bag", "field"], 2)).toEqual({ ok: true });
    expect(vm.global("bag")).toEqual({ ok: true, value: { field: 2 } });
  });

  test("captures a beat afresh when the story stands paused on a ready snapshot and kept no beat start", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const ready = vm.captureBeat("keyframe");
    expect(vm.run({ within: "elsewhere", history: "skip" })).toMatchObject({ stop: { kind: "left" }, steps: 0 });
    const paused = vm.captureBeat("delta");
    expect(paused).not.toBe(ready);
    expect(vm.snapshotDigest(paused)).not.toBe(vm.snapshotDigest(ready));
    expect(vm.restore(paused)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("paused");
    expect(vm.restore(ready)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("ready");
  });

  test("runs the declarations once at construction, under the host's seed", () => {
    const logged = vi.fn();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const story = script("store draw = math.random(1, 1000000)", "store shown = print(draw)", "scene start", "  Hi.", "end");
      const root = rootOf(story);
      vi.setSystemTime(1_000);
      const first = testVm(root, {}, fixedHost({ unixTime: () => 1_700_000_000, log: logged })).vm;
      expect(logged).toHaveBeenCalledTimes(1);
      logged.mockClear();
      vi.setSystemTime(2_000_000_000_000);
      const second = testVm(root, {}, fixedHost({ unixTime: () => 1_700_000_000, log: logged })).vm;
      expect(logged).toHaveBeenCalledTimes(1);
      expect(second.global("draw")).toEqual(first.global("draw"));
    } finally {
      vi.useRealTimers();
    }
  });

  test("copies a table whose closure field holds no function as a map", () => {
    const { vm } = vmOf(script("store bag = {}", "scene start", "  Hello.", "end"));
    const value = { __closure_fn: "data", __closure_upvals: {}, __closure_user_arity: 0, count: 5 };
    expect(vm.setGlobal("bag", value)).toEqual({ ok: true });
    expect(vm.global("bag")).toEqual({ ok: true, value });
  });

  test("frees a released base once the last snapshot that needs it is released", () => {
    const { vm } = vmOf(script("store gold = 1", "scene start", "  Hello.", "end"));
    const base = vm.capture("keyframe");
    vm.setGlobal("gold", 2);
    const delta = vm.capture("delta");
    expect(vm.snapshotNeeds(delta)).toEqual([base]);
    vm.releaseSnapshot(base);
    expect(vm.snapshotNeeds(base)).toEqual([]);
    expect(vm.restore(delta)).toEqual({ ok: true });
    vm.releaseSnapshot(delta);
    expect(vm.snapshotNeeds(delta)).toBeNull();
    expect(vm.snapshotNeeds(base)).toBeNull();
  });

  test("counts in a run only the clock reads its own story made", () => {
    const inner = vmOf(script("scene start", "  Hello.", "end", "", "function tick()", "  return os.clock()", "end")).vm;
    let innerReads = 0;
    const { vm } = vmOf(
      script("scene start", "  {spin()}", "end", "", "function spin()", "  for i = 1, 2000 do", "  end", "end"),
      {},
      fixedHost({
        progress: () => {
          const ticked = inner.call("tick", []);
          innerReads += ticked.ok ? ticked.ambientReads : 0;
        },
      }),
    );
    const run = vm.run();
    expect(innerReads).toBeGreaterThan(0);
    expect(run.ambientReads).toBe(0);
  });
});
