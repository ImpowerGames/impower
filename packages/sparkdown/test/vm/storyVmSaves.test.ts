import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "../../src/compiler/context/buildContextFromStory";
import { fixedHost } from "../engineUnderTest";
import { createVmUnderTest } from "../vmUnderTest";
import { expectFullerMetatablesKept, expectShownAsBefore, SAVED_DEFINITIONS } from "./savedDefinitions";
import { runToStop, script, vmOf } from "./storyVmHarness";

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

describe("the story VM's save operations over ProgramStory", () => {
  test("writes a save that another VM loads and plays on from", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const saved = vm.toSave("1.0");
    if (!saved.ok) throw new Error("no save");
    expect(saved.watched).toEqual([]);
    expect(vm.parseSave(saved.save)).toEqual({
      ok: true,
      header: expect.objectContaining({ engine: "program", gameVersion: "1.0" }),
    });
    expect(vm.checkSave(saved.save)).toEqual({ ok: true });

    const other = vm.sibling(fixedHost()).vm;
    const loaded = other.loadSave(saved.save);
    expect(loaded).toMatchObject({
      ok: true,
      chose: null,
      diagnostics: [],
      report: { exact: true, chosen: null, header: { gameVersion: "1.0" } },
    });
    expect(runToStop(other).texts).toEqual(["Second."]);
  });

  test("takes a recorded choice again when it loads the save written after it", () => {
    const { vm } = vmOf(STORY);
    runToStop(vm);
    vm.choose(1);
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const other = vm.sibling(fixedHost()).vm;
    const loaded = other.loadSave(saved.save);
    if (!loaded.ok) throw new Error("not loaded");
    expect(loaded.report.chosen).toBe("taken");
    expect(loaded.chose).toMatchObject({ index: 1 });
    expect(runToStop(other).texts).toEqual(["Leave", "Left."]);
  });

  test("leaves the story as it was when a host function throws while a load takes its choice again", () => {
    const story = script(
      "store gold = 1",
      "scene start",
      "  & spin()",
      "  choose",
      "    * Go",
      "      Gone.",
      "  end",
      "end",
      "",
      "function spin()",
      "  for i = 1, 2000 do",
      "  end",
      "end",
    );
    const source = vmOf(story).vm;
    source.setGlobal("gold", 2);
    runToStop(source);
    source.choose(0);
    const saved = source.toSave("");
    if (!saved.ok) throw new Error("no save");

    let loading = false;
    const { vm } = vmOf(
      story,
      {},
      fixedHost({
        progress: () => {
          if (loading) vm.standing();
        },
      }),
    );
    vm.setGlobal("gold", 97);
    vm.run({ steps: 1 });
    const standing = vm.standing();
    const history = vm.history();
    loading = true;
    expect(() => vm.loadSave(saved.save)).toThrow(/not re-entrant/);
    loading = false;
    expect(vm.global("gold")).toEqual({ ok: true, value: 97 });
    expect(vm.standing()).toEqual(standing);
    expect(vm.history()).toEqual(history);
  });

  test.each([
    ["before its line begins", 0, "ready"],
    ["inside its line", 1, "paused"],
  ] as const)("keeps the choice the story took, %s, when a load's choice replay throws", (_, steps, status) => {
    const story = script(
      "scene start",
      "  & spin()",
      "  choose",
      "    * Take left",
      "      Left.",
      "    * Take right",
      "      Right.",
      "  end",
      "end",
      "",
      "function spin()",
      "  for i = 1, 2000 do",
      "  end",
      "end",
    );
    const { vm: source } = vmOf(story);
    runToStop(source);
    source.choose(0);
    const incoming = source.toSave("");
    if (!incoming.ok) throw new Error("no save");

    let loading = false;
    const { vm } = vmOf(
      story,
      {},
      fixedHost({
        progress: () => {
          if (loading) vm.standing();
        },
      }),
    );
    runToStop(vm);
    vm.choose(1);
    if (steps > 0) {
      expect(vm.run({ steps }).stop.kind).toBe("stepLimit");
    }
    loading = true;
    expect(() => vm.loadSave(incoming.save)).toThrow(/not re-entrant/);
    loading = false;
    expect(vm.standing().status).toBe(status);
    const after = vm.toSave("");
    if (!after.ok) throw new Error("no save");
    expect(vmOf(story).vm.loadSave(after.save)).toMatchObject({ ok: true, chose: { index: 1 } });
  });

  test("refuses text that is not a save, and a save of a newer format", () => {
    const { vm } = vmOf(STORY);
    expect(vm.parseSave("not json")).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.loadSave('{"engine":"other","format":1}')).toMatchObject({
      ok: false,
      failure: { kind: "unreadable" },
    });
    expect(vm.checkSave('{"engine":"program","format":99}')).toMatchObject({
      ok: false,
      failure: { kind: "newerFormat", format: 99 },
    });
  });

  test("declines a save of a beat whose start a run did not keep", () => {
    const { vm } = vmOf(STORY);
    vm.run({ steps: 1, history: "skip" });
    expect(vm.toSave("")).toEqual({ ok: false, failure: { kind: "noBeatStart" } });
  });

  test("writes a save at a snapshot and leaves the story where it stands", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const snapshot = vm.captureBeat("keyframe");
    runToStop(vm);
    expect(vm.canSaveAt(snapshot)).toBe(true);
    const saved = vm.toSaveAt(snapshot, "", "beat");
    if (!saved.ok) throw new Error("no save");
    expect(vm.standing().status).toBe("choosing");
    const other = vm.sibling(fixedHost()).vm;
    expect(other.loadSave(saved.save).ok).toBe(true);
    expect(runToStop(other).texts).toEqual(["Second."]);
    expect(vm.toSaveAt(-1, "", "beat")).toEqual({ ok: false, failure: { kind: "staleSnapshot" } });
  });
});

describe("a save of the Rust VM that holds a library as a value", () => {
  test("gives the library's functions and constants under the variable, and is saved again as the library", () => {
    const { vm } = vmOf(
      script("store m = nil", "store n = nil", "scene start", "  One.", "  Two {m.floor(2.5)} {m.pi > 3} {m == n}.", "  Three.", "end"),
    );
    vm.run();
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const held = saved.save.replace('"m":"nil","n":"nil"', '"m":{"objid":901,"obj":{},"library":"math"},"n":{"objref":901}');
    expect(held).not.toBe(saved.save);

    expect(vm.loadSave(held).ok).toBe(true);
    const again = vm.toSave("");
    if (!again.ok) throw new Error("no save");
    expect(vm.run().stop).toMatchObject({ beat: { parts: [{ text: "Two 2 true true.\n" }] } });
    expect(again.save).toContain('"m":{"obj":{},"library":"math"}');
    expect(vm.loadSave(again.save).ok).toBe(true);
    expect(vm.run().stop).toMatchObject({ beat: { parts: [{ text: "Two 2 true true.\n" }] } });
  });
});

describe("a save that names a library there is none of", () => {
  test("is refused each time, and leaves the story as it stood", () => {
    const { vm } = vmOf(script("store m = nil", "scene start", "  One.", "  Two {m}.", "end"));
    vm.run();
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const standing = vm.standing();

    for (const library of ["maths", "math.floor", "__proto__", "math"]) {
      const held = saved.save.replace('"m":"nil"', `"m":{"objid":901,"obj":{},"library":"${library}"}`);
      if (library === "math") {
        expect(vm.loadSave(held).ok).toBe(true);
        continue;
      }
      const refused = { ok: false, failure: { kind: "unreadable", message: "The save names a library that this engine does not have." } };
      expect(vm.checkSave(held)).toEqual(refused);
      expect(vm.loadSave(held)).toEqual(refused);
      expect(vm.loadSave(held)).toEqual(refused);
      expect(vm.standing()).toEqual(standing);
    }
  });
});

describe("a save's function value that names nothing in the loaded program", () => {
  const SCENE = ["scene start", "  Beat 1.", "  Beat 2.", "end"];

  test("call and callTracked return it as a function, not as a scene reference", () => {
    const first = vmOf(script("store fn = helper", ...SCENE, "function helper()", "  return 1", "end")).vm;
    first.run();
    const saved = first.toSave("");
    if (!saved.ok) throw new Error("no save");
    const second = vmOf(script("store fn = nil", ...SCENE, "function get()", "  return fn", "end")).vm;
    expect(second.loadSave(saved.save).ok).toBe(true);
    expect(second.call("get", [])).toMatchObject({ ok: true, values: [null] });
    expect(second.callTracked("get", [])).toMatchObject({
      ok: true,
      values: [{ kind: "function", function: expect.any(Number) }],
    });
  });
});

test.each([["plain", ""], ["store", "store "]])("a load publishes the held definitions that the story published before the save, with %s fields", (_name, store) => {
  const { vm } = vmOf(
    script(
      `define weapon { ${store}power = 1, ${store}edge = { width = 1, length = 8 } }`,
      "define weapon.c { power = 25, edge { width = 24, length = 31 } }",
      "define soldier { store held = weapon.c }",
      "define soldier.x { held = weapon.c }",
      "define soldier.y { held = weapon.c }",
      "override soldier.x { held { power = 25 } }",
      "override soldier.y { held { edge { width = 161 } } }",
      "scene start",
      "  One.",
      "  & soldier.y.held.power = 9",
      "  Two.",
      "end",
    ),
  );
  vm.run();
  vm.run();
  const saved = vm.toSave("");
  if (!saved.ok) throw new Error("no save");
  const other = vm.sibling(fixedHost()).vm;
  expect(other.loadSave(saved.save)).toMatchObject({ ok: true });
  for (const story of [vm, other]) {
    const soldiers = buildDefinesContext(story.defines())["soldier"];
    expect(soldiers).toMatchObject({
      x: { held: { $type: "weapon", $name: "c", power: 25 } },
      y: { held: { $type: "weapon", $name: "c", edge: { width: 161 }, power: 9 } },
    });
    expect(JSON.stringify(soldiers)).not.toMatch(/length/);
    expect(JSON.stringify(soldiers!["x"])).not.toMatch(/edge/);
  }
});

test("a load publishes the blocks written in part that the story published before the save", () => {
  const { vm } = vmOf(
    script(
      "define item { store stats { strength = 3, luck = 5, deep { one = 1, two = 2 } } }",
      "define item.axe { stats { strength = 4 } }",
      "define item.bow as axe { stats { deep { one = 9 } } }",
      "scene start",
      "  One.",
      "  & item.axe.stats.luck = 6",
      "  Two.",
      "end",
    ),
  );
  vm.run();
  vm.run();
  const saved = vm.toSave("");
  if (!saved.ok) throw new Error("no save");
  const other = vm.sibling(fixedHost()).vm;
  expect(other.loadSave(saved.save)).toMatchObject({ ok: true });
  for (const story of [vm, other]) {
    const items = buildDefinesContext(story.defines())["item"]!;
    expect(items["axe"]).toHaveProperty("stats", { strength: 4, luck: 6, deep: { one: 1, two: 2 } });
    expect(items["bow"]).toHaveProperty("stats", { strength: 4, luck: 5, deep: { one: 9, two: 2 } });
  }
});

test("a block for the definition that the kind holds is published as the story reads it, also after a load", () => {
  const { vm } = vmOf(
    script(
      "define weapon { power = 1, speed = 5 }",
      "define weapon.axe { power = 4 }",
      "define weapon.bow { power = 29, speed = 7 }",
      "define soldier { held = weapon.axe }",
      "define soldier.kim { held { power = 9 } }",
      "function read()",
      "  local held = soldier.kim.held",
      "  return held['$type'], held['$name'], held.power, held.speed, held == soldier.held",
      "end",
      "scene start",
      "  One.",
      "  & soldier.held = weapon.bow",
      "  Two.",
      "end",
    ),
  );
  const seen = (story: typeof vm) => ({
    read: story.call("read", []),
    published: buildDefinesContext(story.defines())["soldier"]!["kim"],
  });
  const holding = (name: string, speed: number) => ({
    read: { ok: true, values: ["weapon", name, 9, speed, false] },
    published: { held: { $type: "weapon", $name: name, power: 9 } },
  });
  vm.run();
  expect(seen(vm)).toMatchObject(holding("axe", 5));
  vm.run();
  expect(seen(vm)).toMatchObject(holding("bow", 7));
  const saved = vm.toSave("");
  if (!saved.ok) throw new Error("no save");
  const other = vm.sibling(fixedHost()).vm;
  expect(other.loadSave(saved.save)).toMatchObject({ ok: true });
  expect(seen(other)).toMatchObject(holding("axe", 5));
  expect(seen(other).published).not.toHaveProperty("held.speed");
});

test("a load into a script whose block changes another field publishes the fields that the save changed", () => {
  const source = (block: string) =>
    script(
      "define weapon { store power = 1 }",
      'define weapon.axe { power = 4, wood = "yew", edge = { width = 2, length = 9 } }',
      "define soldier { store held = weapon.axe }",
      "define soldier.max { held = weapon.axe }",
      `override soldier.max { held { ${block} } }`,
      "scene start",
      "  One.",
      "end",
    );
  const { vm } = vmOf(source('wood = "elm"'));
  vm.run();
  const saved = vm.toSave("");
  if (!saved.ok) throw new Error("no save");
  for (const block of ['wood = "elm"', "power = 5", "power = 4", "edge { width = 7 }", "edge { width = 2 }", 'wood = "ash"']) {
    const other = vmOf(source(block)).vm;
    expect(other.loadSave(saved.save)).toMatchObject({ ok: true });
    for (const story of [vm, other]) {
      expect(buildDefinesContext(story.defines())["soldier"]).toHaveProperty(["max", "held"], { $type: "weapon", $name: "axe", wood: "elm" });
    }
  }
});

test.each([
  ["a table of the held definition that holds itself", ["soldier.max.held.edge.loop = soldier.max.held.edge"]],
  ["a table of the held definition that holds that definition", ["soldier.max.held.edge.loop = soldier.max.held"]],
  ["tables that hold themselves in the definition and in its changed copy", ["weapon.axe.edge.loop = weapon.axe.edge", "soldier.max.held.edge.loop = soldier.max.held.edge"]],
  ["a held definition that holds itself", ["soldier.max.held.me = soldier.max.held"]],
])("publishes %s once", (_name, writes) => {
  const { vm } = vmOf(
    script(
      "define weapon { edge = { width = 1 } }",
      "define weapon.axe { edge = { width = 2 } }",
      "define soldier { store held = weapon.axe }",
      "define soldier.max { held = weapon.axe }",
      "override soldier.max { held { edge { width = 7 } } }",
      "scene start",
      ...writes.map((write) => `  & ${write}`),
      "  One.",
      "end",
    ),
  );
  runToStop(vm);
  expect(buildDefinesContext(vm.defines())["soldier"]).toHaveProperty(["max", "held"], { $type: "weapon", $name: "axe", edge: { width: 7 } });
});

type Vm = ReturnType<typeof vmOf>["vm"];

const heldByMax = (vm: Vm) => buildDefinesContext(vm.defines())["soldier"]!["max"] as Record<string, unknown>;

const savedBy = (vm: Vm): string => {
  const saved = vm.toSave("");
  if (!saved.ok) throw new Error("no save");
  return saved.save;
};

const changedListIn = (save: string): unknown => JSON.parse(save).beats[0].variablesState.$soldier_max.obj.held.changed;

describe("a definition that several blocks changed", () => {
  test.each([
    ["store fields", "store "],
    ["plain fields", ""],
  ])("publishes and saves only the fields that the blocks give, with %s", (_name, store) => {
    const { vm } = vmOf(
      script(
        `define weapon { ${store}power = 1 }`,
        "define weapon.axe { power = 4, spare = weapon.bow }",
        'define weapon.bow { power = 2, wood = "yew" }',
        "define soldier { store held = weapon.axe }",
        "define soldier.max { held = weapon.axe }",
        "override soldier.max { held { spare = weapon.bow } }",
        'override soldier.max { held { spare { wood = "yew" } } }',
        "scene start",
        "  One.",
        "end",
      ),
    );
    vm.run();
    const save = savedBy(vm);
    const other = vm.sibling(fixedHost()).vm;
    expect(other.loadSave(save)).toMatchObject({ ok: true });
    for (const story of [vm, other]) {
      expect(heldByMax(story)["held"]).toEqual({ $type: "weapon", $name: "axe", spare: { wood: "yew" } });
      expect(changedListIn(savedBy(story))).toEqual([["spare", "wood"]]);
    }
  });
});

test.each(["nil", "5"])("a save made while a scene has %s in place of a changed table keeps the fields that the block gives", (value) => {
  const { vm } = vmOf(
    script(
      "define weapon { store power = 1 }",
      "define weapon.axe { power = 4, edge = { width = 2, length = 9 } }",
      "define soldier { store held = weapon.axe }",
      "define soldier.max { held = weapon.axe }",
      "override soldier.max { held { edge { width = 2 } } }",
      "scene start",
      `  & soldier.max.held.edge = ${value}`,
      "  One.",
      "  & soldier.max.held.edge = { width = 2, length = 9 }",
      "  Two.",
      "end",
    ),
  );
  vm.run();
  const other = vm.sibling(fixedHost()).vm;
  expect(other.loadSave(savedBy(vm))).toMatchObject({ ok: true });
  for (const story of [vm, other]) {
    story.run();
    expect(heldByMax(story)["held"]).toEqual({ $type: "weapon", $name: "axe", edge: { width: 2 } });
  }
});

test("a table that a block added to a held definition is published whole after a load into a script whose definition has one too", () => {
  const source = (axe: string) =>
    script(
      "define weapon { store power = 1 }",
      `define weapon.axe { ${axe} }`,
      "define soldier { store held = weapon.axe }",
      "define soldier.max { held = weapon.axe }",
      "override soldier.max { held { extra = { a = 1 } } }",
      "scene start",
      "  One.",
      "end",
    );
  const { vm } = vmOf(source("power = 4"));
  vm.run();
  const other = vmOf(source("power = 4, extra = { a = 1, b = 2 }")).vm;
  expect(other.loadSave(savedBy(vm))).toMatchObject({ ok: true });
  for (const story of [vm, other]) expect(heldByMax(story)["held"]).toEqual({ $type: "weapon", $name: "axe", extra: { a: 1 } });
});

test("a save from before held definitions is written again with the paths of its fields, not of a definition's name", () => {
  const { vm } = vmOf(
    script(
      "define weapon { store power = 1 }",
      "define weapon.axe { power = 4 }",
      "define weapon.bow { power = 2 }",
      "define soldier { store held = weapon.bow }",
      "define soldier.max { held = weapon.bow }",
      "override soldier.max { held { spare = weapon.axe, kit = { weapon.axe, { main = weapon.bow } } } }",
      "scene start",
      "  One.",
      "  Two.",
      "end",
    ),
  );
  vm.run();
  const paths = [["spare"], ["kit", "1"], ["kit", "2", "main"]];
  expect(changedListIn(savedBy(vm))).toEqual(paths);
  const before = readFileSync(new URL("../program/fixtures/program-save-pre-4443-block.json", import.meta.url), "utf-8");
  expect(vm.loadSave(before)).toMatchObject({ ok: true });
  expect(changedListIn(savedBy(vm))).toEqual(paths);
});

test.each(SAVED_DEFINITIONS)("a story that loads a save shows $what as the story that was saved did", (saved) => {
  expectShownAsBefore(saved, createVmUnderTest, createVmUnderTest);
});

test("a save that says nothing of a fuller metatable leaves it to an instance that has one", () => {
  expectFullerMetatablesKept(createVmUnderTest, createVmUnderTest);
});
