import { describe, expect, it } from "vitest";
import {
  faithfulBudget,
  lastSearchStats,
  planRoute,
} from "../../src/route";
import { MultiValue, ObjectValue, StringValue } from "../../src/ts-vm/Value";
import {
  MAX_BRIDGED_KEYFRAMES,
  MAX_DELTA_DEPTH,
  ProgramSnapshots,
  programSnapshotDigest,
} from "../../src/ts-vm/ProgramSnapshots";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { countIdOf } from "../../src/program/ProgramSymbols";
import { chunkId } from "../../src/program/ProgramChunk";
import { testVm } from "../engineUnderTest";
import { compileScript, programSession, rootChunks } from "./programHarness";
import { storyOf } from "../tsVmInternals";

const story = (text: string) =>
  new ProgramStory(compileScript(text).program.chunks!);

const next = (s: ProgramStory, count: number): string[] => {
  const out: string[] = [];
  while (out.length < count && s.canContinue) {
    const text = s.Continue() ?? "";
    if (text.trim()) {
      out.push(text.trim());
    }
  }
  return out;
};

const global = (s: ProgramStory, name: string) =>
  s.variablesState.GetVariableWithName(name);

describe("random draws read the state a snapshot holds", () => {
  const RANDOM = [
    "store pool = { \"a\", \"b\", \"c\", \"d\", \"e\", \"f\", \"g\", \"h\", \"i\", \"j\" }",
    "",
    "",
    "",
    "scene start",
    "  First.",
    ...Array.from({ length: 6 }, (_, i) => [
      `  Number {math.random(1, 1000)} pick {pool:random()} ${i}.`,
      `  Shuffle {shuffle|"one"|"two"|"three"|"four"|"five"|"six"} ${i}.`,
    ]).flat(),
    "end",
    "",
  ].join("\n");

  it("draws again what it drew after a saved state is loaded back", () => {
    const s = story(RANDOM);
    expect(next(s, 1)).toEqual(["First."]);
    const saved = s.state.toJson();
    const first = next(s, 12);
    s.state.LoadJson(saved);
    expect(next(s, 12)).toEqual(first);
  });

  it("draws again what it drew from math.random, a shuffle and table:random() after an earlier beat's snapshot is restored", () => {
    const s = story(RANDOM);
    expect(next(s, 1)).toEqual(["First."]);
    const snapshot = s.capture();
    const first = next(s, 12);
    expect(new Set(first.filter((t) => t.startsWith("Number"))).size).toBe(6);
    expect(s.restore(snapshot)).toBe(true);
    expect(next(s, 12)).toEqual(first);
    expect(s.restore(snapshot)).toBe(true);
    expect(next(s, 12)).toEqual(first);
  });
});

describe("a save shares a closed cell between the closures that share it", () => {
  it("keeps the captured value and the sharing across a save", () => {
    const text = [
      "store inc = nil",
      "store get = nil",
      "",
      "",
      "",
      "scene start",
      "  local function make()",
      "    local n = 10",
      "    inc = function() n = n + 1 end",
      "    get = function() return n end",
      "  end",
      "  & make()",
      "  & inc()",
      "  Got {get()}.",
      "  & inc()",
      "  After {get()}.",
      "end",
      "",
    ].join("\n");
    const s = story(text);
    expect(next(s, 1)).toEqual(["Got 11."]);
    const saved = s.state.toJson();
    const loaded = story(text);
    loaded.state.LoadJson(saved);
    expect(next(loaded, 1)).toEqual(["After 12."]);
  });
});

const WRITES = [
  "store shared = { 1, 2, 3 }",
  "store other = nil",
  "store late = { x = 1 }",
  "store meta = { kind = \"meta\" }",
  "store frozen = { 1 }",
  "store cleared = { 1, 2, 3, 4 }",
  "store hits = 0",
  "store bump = nil",
  "store peek = nil",
  "",
  "",
  "",
  "scene start",
  "  & other = shared",
  "  local function cell()",
  "    local n = 0",
  "    bump = function() n = n + 1 end",
  "    peek = function() return n end",
  "  end",
  "  & cell()",
  "  First {#shared} {peek()}.",
  "  label again",
  "  & hits = hits + 1",
  "  & table.insert(shared, hits)",
  "  & bump()",
  "  Pass {hits} {#other} {peek()}.",
  "  & shared.extra = hits",
  "  & late.x = late.x + 1",
  "  & setmetatable(meta, { __index = shared })",
  "  if hits == 1 then",
  "    & table.freeze(frozen)",
  "  end",
  "  & table.clear(cleared)",
  "  Then {#cleared} {late.x} {meta[1]}.",
  "  if hits < 3 then",
  "    -> again",
  "  end",
  "  Done {hits} {peek()}.",
  "end",
  "",
].join("\n");

describe("a fork, a run and a restore", () => {
  it("leave the state identical to before, tables written through builtins included", () => {
    const s = story(WRITES);
    expect(next(s, 1)).toEqual(["First 3 0."]);
    s.capture();
    expect(next(s, 2)).toEqual(["Pass 1 4 1.", "Then 0 2 1."]);
    const before = s.state.toJson();
    const shared = global(s, "shared");
    const snapshot = s.capture();
    const run = next(s, 20);
    expect(run.at(-1)).toBe("Done 3 3.");
    expect(s.state.toJson()).not.toBe(before);
    expect(s.restore(snapshot)).toBe(true);
    expect(s.state.toJson()).toBe(before);
    expect(global(s, "shared")).toBe(shared);
    expect(global(s, "other")).toBe(shared);
    expect(next(s, 20)).toEqual(run);
  });

  it("puts back a table's frozen flag, metatable and length hints as the snapshot had them", () => {
    const s = story(WRITES);
    expect(next(s, 1)).toEqual(["First 3 0."]);
    const snapshot = s.capture();
    const meta = global(s, "meta") as ObjectValue;
    const frozen = global(s, "frozen") as ObjectValue;
    const cleared = global(s, "cleared") as ObjectValue;
    const hints = (t: ObjectValue) => {
      const map = t.value as any;
      return [map.__luauCapacity, map.__luauBoundary];
    };
    const clearedHints = hints(cleared);
    next(s, 2);
    expect(meta.metatable).not.toBeNull();
    expect(frozen.isFrozen).toBe(true);
    expect(cleared.value!.size).toBe(0);
    expect(hints(cleared)).not.toEqual(clearedHints);
    expect(s.restore(snapshot)).toBe(true);
    expect(meta.metatable).toBeNull();
    expect(frozen.isFrozen).toBe(false);
    expect(cleared.value!.size).toBe(4);
    expect(hints(cleared)).toEqual(clearedHints);
    expect(global(s, "meta")).toBe(meta);
  });

  it("restores a snapshot taken before a table's first write with its pristine content, in place", () => {
    const s = story(WRITES);
    const snapshot = s.capture();
    const shared = global(s, "shared") as ObjectValue;
    const entries = [...shared.value!.entries()];
    next(s, 4);
    expect(global(s, "other")).toBe(shared);
    expect(shared.value!.size).toBeGreaterThan(entries.length);
    expect(s.restore(snapshot)).toBe(true);
    expect(global(s, "shared")).toBe(shared);
    expect([...shared.value!.entries()]).toEqual(entries);
    expect(global(s, "other")?.toString()).not.toBe(shared.toString());
    expect(next(s, 1)).toEqual(["First 3 0."]);
    expect(global(s, "other")).toBe(shared);
  });

  it("forks as a delta that holds the changed count ids, globals and tables only", () => {
    const s = story(WRITES);
    const stats = s.snapshots.stats;
    expect(next(s, 1)).toEqual(["First 3 0."]);
    const keyframe = s.capture();
    expect(keyframe.keyframe).toBe(keyframe);
    expect(stats.keyframes).toBe(1);
    const globalsBefore = stats.globals;
    const countsBefore = stats.counts;
    expect(next(s, 1)).toEqual(["Pass 1 4 1."]);
    const fork = s.capture();
    expect(stats.keyframes).toBe(1);
    expect(stats.deltas).toBe(1);
    expect(fork.parent).toBe(keyframe);
    expect(fork.visits).toBeNull();
    const visited = [...s.state.visits.keys()].filter(
      (id) => s.state.visits[id] !== (keyframe.visits![id] ?? 0),
    );
    expect(visited.length).toBeGreaterThan(0);
    expect([...fork.countIds!].sort()).toEqual(visited.sort());
    expect([...fork.globals.keys()]).toEqual(["hits"]);
    expect([...fork.tables.keys()]).toEqual([global(s, "shared")]);
    expect(fork.cells.size).toBe(1);
    expect(stats.globals - globalsBefore).toBe(1);
    expect(stats.counts - countsBefore).toBe(visited.length);
    expect(s.restore(fork)).toBe(true);
    const sibling = s.capture();
    expect(sibling.parent).toBe(fork);
    expect(sibling.globals.size).toBe(0);
    expect(sibling.tables.size).toBe(0);
    expect(stats.keyframes).toBe(1);
  });
});

const sharing = (root: ProgramRoot, snapshots?: ProgramSnapshots) =>
  new ProgramStory(root, { snapshots });

describe("a checkpoint within a session", () => {
  const TEXT = [
    "store seen = 0",
    "",
    "",
    "",
    "scene start",
    "  One.",
    "  & seen = seen + 1",
    "  Two {seen}.",
    "  Three {start}.",
    "  Four.",
    "end",
    "",
  ].join("\n");

  it("taken before a compile, loads after it for every statement that was not emitted again, for an edit above and below it", () => {
    for (const [before, after, shown] of [
      ["  One.", "  Zero.\n  One.", ["Three 1.", "Four."]],
      ["  Four.", "  Four.\n  Five.", ["Three 1.", "Four.", "Five."]],
    ] as const) {
      const s = programSession(TEXT);
      const game = sharing(s.root);
      expect(next(game, 2)).toEqual(["One.", "Two 1."]);
      const checkpoint = game.captureBeat();
      const edited = s.edit(before, after);
      const resumed = sharing(edited, game.snapshots);
      expect(resumed.restore(checkpoint)).toBe(true);
      expect(next(resumed, 10)).toEqual(shown);
    }
  });

  it("whose position names a chunk the root no longer holds is translated through its saved form, and one it cannot place is reported unplaced and never run", () => {
    const s = programSession(TEXT);
    const game = sharing(s.root);
    expect(next(game, 2)).toEqual(["One.", "Two 1."]);
    const checkpoint = game.captureBeat();
    const edited = s.edit("  Three {start}.", "  Three again {start}.");
    const resumed = sharing(edited, game.snapshots);
    expect(resumed.canRestore(checkpoint)).toBe(true);
    expect(resumed.restore(checkpoint)).toBe(true);
    expect(next(resumed, 10)).toEqual(["Three again 1.", "Four."]);
    const gone = s.edit(
      ["  One.", "  & seen = seen + 1", "  Two {seen}.", "  Three again {start}.", "  Four."].join("\n"),
      "  Elsewhere.",
    );
    const b = programSession(
      ["store x = 1", "", "", "", "scene start", "  if x == 1 then", "    One.", "    Two.", "    Three.", "  end", "  After.", "end", ""].join("\n"),
    );
    const inBody = sharing(b.root);
    expect(next(inBody, 1)).toEqual(["One."]);
    const bodyCheckpoint = inBody.captureBeat();
    b.edit("  if x == 1 then", "  if x >= 1 then");
    const both = b.edit("    Two.", "    Two, edited.");
    const translated = sharing(both, inBody.snapshots);
    expect(translated.restore(bodyCheckpoint)).toBe(true);
    expect(next(translated, 10)).toEqual(["Two, edited.", "Three.", "After."]);
    const elsewhere = sharing(gone, game.snapshots);
    const before = elsewhere.state.toJson();
    const steps = elsewhere.stepCount;
    expect(elsewhere.canRestore(checkpoint)).toBe(false);
    expect(elsewhere.restore(checkpoint)).toBe(false);
    expect(elsewhere.state.toJson()).toBe(before);
    expect(elsewhere.stepCount).toBe(steps);
  });
});

describe("a reseed of the program table", () => {
  const TEXT = [
    "scene early",
    "  Early.",
    "end",
    "",
    "store target = -> there",
    "",
    "scene start",
    "  -> here",
    "end",
    "",
    "scene here",
    '  Here {here} {cycle|"a"|"b"}.',
    "  -> target",
    "end",
    "",
    "scene there",
    "  There {there} {here}.",
    "end",
    "",
  ].join("\n");

  it("leaves a running game's counts and symbol values reading the same through the remap", () => {
    const s = programSession(TEXT);
    const played = s.edit("scene early\n  Early.\nend\n\n", "");
    const game = sharing(played);
    expect(next(game, 10)).toEqual(["Here 1 a.", "There 1 1."]);
    expect(game.canContinue).toBe(false);
    const ended = game.capture();
    const counts = (story: ProgramStory, root: ProgramRoot) =>
      ["here", "there"].map((name) =>
        story.state.VisitCount(countIdOf(root.table, root.table.symbolIds.get(name)!)),
      );
    expect(counts(game, played)).toEqual([1, 1]);
    s.reseed();
    const reseeded = s.edit("  There {there}", "  There! {there}");
    expect(reseeded.generation).toBe(played.generation + 1);
    for (const name of ["here", "there"]) {
      expect(reseeded.table.symbolIds.get(name)).not.toBe(
        played.table.symbolIds.get(name),
      );
    }
    expect(counts(game, played)).toEqual([1, 1]);
    const after = sharing(reseeded, game.snapshots);
    expect(after.restore(ended)).toBe(true);
    expect(counts(after, reseeded)).toEqual([1, 1]);
    const target = after.variablesState.GetVariableWithName("target");
    after.ChoosePathString("here", true);
    expect(next(after, 10)).toEqual(["Here 2 b.", "There! 2 2."]);
    expect(after.variablesState.GetVariableWithName("target")).toBe(target);
  });

  it("gives no chunk id again, and no sequence id to another body, so a checkpoint from before it is translated through its saved form", () => {
    const s = programSession(TEXT.replace("scene early\n  Early.\nend\n\n", ""));
    const game = sharing(s.root);
    expect(next(game, 1)).toEqual(["Here 1 a."]);
    const checkpoint = game.captureBeat();
    s.reseed();
    const reseeded = s.edit("  There {there}", "  There! {there}");
    const chunks = (root: ProgramRoot) => rootChunks(root).map(chunkId);
    expect(Math.min(...chunks(reseeded))).toBeGreaterThan(Math.max(...chunks(s.root)));
    const body = (root: ProgramRoot, id: number) => {
      const row = root.sequence(id)!;
      return `${row.flow >= 0 ? root.table.symbols[row.flow] : row.uri}:${row.block}`;
    };
    for (const row of reseeded.sequences()) {
      if (s.root.sequence(row.id)) {
        expect(body(reseeded, row.id)).toBe(body(s.root, row.id));
      }
    }
    const resumed = sharing(reseeded, game.snapshots);
    expect(resumed.restore(checkpoint)).toBe(true);
    expect(next(resumed, 10)).toEqual(["There! 1 1."]);
  });
});

describe("a route search on the program engine", () => {
  const BRANCHES = [
    "store a = 0",
    "store t = { x = 0 }",
    "",
    "",
    "",
    "scene start",
    "  Begin.",
    "  if a == 0 then",
    "    & t.x = t.x + 1",
    "    Left.",
    "  else",
    "    Right.",
    "  end",
    "  if t.x > 0 then",
    "    Up.",
    "  else",
    "    Down.",
    "  end",
    "  choose",
    "    * [one]",
    "      & a = a + 1",
    "    * [two]",
    "  end",
    "  if a > 0 then",
    "    More.",
    "  end",
    "  if t.x == 1 then",
    "    Same.",
    "  end",
    "  End.",
    "end",
    "",
  ].join("\n");

  it("forks snapshots that are deltas, restoring one for each node it expands", () => {
    const root = compileScript(BRANCHES).program.chunks!;
    const { vm } = testVm(root);
    const before = { ...storyOf(vm).snapshots.stats };
    const nodes = faithfulBudget.nodes;
    faithfulBudget.nodes = 0;
    let plan;
    try {
      plan = planRoute(vm, root, "start", 2 ** 40, { maxNodes: 2000 });
    } finally {
      faithfulBudget.nodes = nodes;
    }
    const stats = storyOf(vm).snapshots.stats;
    expect(plan).toBeNull();
    expect(lastSearchStats.endReason).toBe("exhausted");
    expect(lastSearchStats.nodesExpanded).toBeGreaterThan(5);
    expect(lastSearchStats.forkSitesSkipped).toBeGreaterThan(0);
    expect(stats.keyframes - before.keyframes).toBe(2);
    expect(stats.deltas - before.deltas).toBeGreaterThan(5);
    expect(
      stats.globals - before.globals - storyOf(vm).variablesState.globalEntries.size,
    ).toBeLessThan(stats.deltas - before.deltas);
    expect(stats.restores - before.restores).toBe(lastSearchStats.nodesExpanded);
    expect(stats.wholeRestores - before.wholeRestores).toBe(0);
  });
});

describe("snapshots along a long run", () => {
  it("restore any earlier snapshot as it was, across the keyframe a long chain takes", () => {
    const s = story(WRITES.replace("if hits < 3 then", "if hits < 40 then"));
    const taken: { snapshot: ReturnType<ProgramStory["capture"]>; json: string }[] = [];
    while (s.canContinue) {
      s.Continue();
      taken.push({ snapshot: s.capture(), json: s.state.toJson() });
    }
    expect(taken.length).toBeGreaterThan(MAX_DELTA_DEPTH + 10);
    const keyframes = taken.filter(({ snapshot }) => snapshot.keyframe === snapshot);
    expect(keyframes.length).toBeGreaterThan(1);
    for (const { snapshot } of keyframes) expect(snapshot.parent).toBeNull();
    const order = taken.map((_, i) => (i * 37) % taken.length);
    for (const i of order) {
      expect(s.restore(taken[i]!.snapshot)).toBe(true);
      expect(s.state.toJson()).toBe(taken[i]!.json);
    }
  });
});

describe("the digest and restores a route search reads", () => {
  const TWO_TABLES = [
    "store a = { x = 0 }",
    "store b = { x = 0 }",
    "store pick = 0",
    "",
    "",
    "",
    "scene start",
    "  Begin.",
    "  if pick == 0 then",
    "    & a.x = 1",
    "  else",
    "    & b.x = 1",
    "  end",
    "  Same {a.x + b.x}.",
    "  Then {a.x}.",
    "end",
    "",
  ].join("\n");

  const forcing = (verdict: boolean) => ({
    forceCondition: () => verdict,
    forceChoice: () => null,
    willForceCondition: () => true,
    willForceChoice: () => false,
    saveSnapshot: () => ({ conditionPointer: {}, choicePointer: {} }),
  });

  it("reads a table the keyframe reached by its identity, so two arrivals that wrote two tables apart differ", () => {
    const s = story(TWO_TABLES);
    expect(next(s, 1)).toEqual(["Begin."]);
    const keyframe = s.capture(true);
    const arrive = (verdict: boolean) => {
      expect(s.restore(keyframe)).toBe(true);
      s.simulator = forcing(verdict);
      expect(next(s, 1)).toEqual(["Same 1."]);
      s.simulator = null;
      return programSnapshotDigest(s.capture());
    };
    const left = arrive(true);
    const right = arrive(false);
    expect(right).not.toBe(left);
    expect(arrive(true)).toBe(left);
    arrive(false);
    expect(next(s, 1)).toEqual(["Then 0."]);
  });

  it("restores a sibling's fork from a descendant of it by what changed between them, never whole", () => {
    const s = story(WRITES);
    const stats = s.snapshots.stats;
    expect(next(s, 1)).toEqual(["First 3 0."]);
    const fork = s.capture(true);
    const json = s.state.toJson();
    const before = stats.wholeRestores;
    for (let i = 0; i < 3; i += 1) {
      expect(s.restore(fork)).toBe(true);
      expect(s.state.toJson()).toBe(json);
      next(s, 2);
      s.capture();
      next(s, 1);
      s.capture();
    }
    expect(s.restore(fork)).toBe(true);
    expect(s.state.toJson()).toBe(json);
    expect(stats.wholeRestores).toBe(before);
  });

  it("restores a fork across the keyframe a long run took after it by what changed since, never whole", () => {
    const s = story(WRITES.replace("if hits < 3 then", "if hits < 40 then"));
    const stats = s.snapshots.stats;
    expect(next(s, 1)).toEqual(["First 3 0."]);
    const fork = s.capture();
    const json = s.state.toJson();
    const keyframes = stats.keyframes;
    const before = stats.wholeRestores;
    while (stats.keyframes === keyframes && s.canContinue) {
      next(s, 1);
      s.capture();
    }
    expect(stats.keyframes).toBe(keyframes + 1);
    next(s, 2);
    s.capture();
    expect(s.restore(fork)).toBe(true);
    expect(s.state.toJson()).toBe(json);
    expect(stats.wholeRestores).toBe(before);
  });

  it("restores a fork whole once more keyframes than it bridges were taken after it, and by what changed while it bridges them", () => {
    const run = (keyframesAfter: number) => {
      const s = story(WRITES.replace("if hits < 3 then", "if hits < 40 then"));
      const stats = s.snapshots.stats;
      expect(next(s, 1)).toEqual(["First 3 0."]);
      const fork = s.capture();
      const json = s.state.toJson();
      for (let i = 0; i < keyframesAfter; i += 1) {
        next(s, 1);
        s.capture(true);
      }
      next(s, 1);
      const before = stats.wholeRestores;
      expect(s.restore(fork)).toBe(true);
      expect(s.state.toJson()).toBe(json);
      return stats.wholeRestores - before;
    };
    expect(run(MAX_BRIDGED_KEYFRAMES)).toBe(0);
    expect(run(MAX_BRIDGED_KEYFRAMES + 1)).toBe(1);
  });
});

describe("snapshots across engines, aliases and keyframes", () => {
  it("takes a delta holding every count after restoring a snapshot of an older table generation, so the counts it remapped stay remapped", () => {
    const text = [
      "scene early",
      "  Early.",
      "end",
      "",
      "scene start",
      "  -> here",
      "end",
      "",
      "scene here",
      "  Here {here}.",
      "end",
      "",
    ].join("\n");
    const s = programSession(text);
    const played = s.edit("scene early\n  Early.\nend\n\n", "");
    const game = sharing(played);
    expect(next(game, 10)).toEqual(["Here 1."]);
    const ended = game.capture();
    s.reseed();
    const reseeded = s.edit("  Here {here}.", "  Here! {here}.");
    expect(reseeded.table.symbolIds.get("here")).not.toBe(
      played.table.symbolIds.get("here"),
    );
    const after = sharing(reseeded, game.snapshots);
    expect(after.restore(ended)).toBe(true);
    const visits = () =>
      after.state.VisitCount(
        countIdOf(reseeded.table, reseeded.table.symbolIds.get("here")!),
      );
    expect(visits()).toBe(1);
    const mark = after.capture();
    expect(mark.parent).toBe(ended);
    expect(mark.visits).not.toBeNull();
    after.ChoosePathString("here", true);
    expect(next(after, 10)).toEqual(["Here! 2."]);
    expect(visits()).toBe(2);
    const twice = after.capture();
    expect(twice.parent).toBe(mark);
    expect(twice.visits).toBeNull();
    const whole = after.snapshots.stats.wholeRestores;
    expect(after.restore(mark)).toBe(true);
    expect(visits()).toBe(1);
    expect(after.restore(twice)).toBe(true);
    expect(visits()).toBe(2);
    expect(after.snapshots.stats.wholeRestores).toBe(whole);
    const third = sharing(reseeded, game.snapshots);
    expect(third.restore(twice)).toBe(true);
    expect(
      third.state.VisitCount(countIdOf(reseeded.table, reseeded.table.symbolIds.get("here")!)),
    ).toBe(2);
  });

  it("reads one table two globals hold apart from two tables that hold the same, both made since the keyframe", () => {
    const text = [
      "store a = nil",
      "store b = nil",
      "",
      "",
      "",
      "scene start",
      "  Begin.",
      "  if true then",
      "    & a = { x = 0 }",
      "    & b = a",
      "  else",
      "    & a = { x = 0 }",
      "    & b = { x = 0 }",
      "  end",
      "  Same.",
      "  & a.x = 1",
      "  Then {b.x}.",
      "end",
      "",
    ].join("\n");
    const forcing = (verdict: boolean) => ({
      forceCondition: () => verdict,
      forceChoice: () => null,
      willForceCondition: () => true,
      willForceChoice: () => false,
      saveSnapshot: () => ({ conditionPointer: {}, choicePointer: {} }),
    });
    const s = story(text);
    expect(next(s, 1)).toEqual(["Begin."]);
    const keyframe = s.capture(true);
    const arrive = (verdict: boolean) => {
      expect(s.restore(keyframe)).toBe(true);
      s.simulator = forcing(verdict);
      expect(next(s, 1)).toEqual(["Same."]);
      s.simulator = null;
      return programSnapshotDigest(s.capture());
    };
    const shared = arrive(true);
    expect(next(s, 1)).toEqual(["Then 1."]);
    const apart = arrive(false);
    expect(next(s, 1)).toEqual(["Then 0."]);
    expect(apart).not.toBe(shared);
    expect(arrive(true)).toBe(shared);
  });

  it("restores forward across a keyframe the run took, by the keys written between, never whole", () => {
    const s = story(WRITES.replace("if hits < 3 then", "if hits < 40 then"));
    const stats = s.snapshots.stats;
    expect(next(s, 1)).toEqual(["First 3 0."]);
    expect(s.capture().depth).toBe(0);
    let before = s.capture();
    expect(before.depth).toBe(1);
    let after = before;
    while (after.keyframe !== after) {
      before = after;
      next(s, 1);
      after = s.capture();
    }
    const json = s.state.toJson();
    const whole = stats.wholeRestores;
    expect(s.restore(before)).toBe(true);
    expect(s.restore(after)).toBe(true);
    expect(s.state.toJson()).toBe(json);
    expect(stats.wholeRestores).toBe(whole);
  });
});

describe("the digest of two arrivals from one keyframe", () => {
  const forcing = (verdict: boolean) => ({
    forceCondition: () => verdict,
    forceChoice: () => null,
    willForceCondition: () => true,
    willForceChoice: () => false,
    saveSnapshot: () => ({ conditionPointer: {}, choicePointer: {} }),
  });

  const arrivals = (text: string) => {
    const s = story(text);
    expect(next(s, 1)).toEqual(["Begin."]);
    const keyframe = s.capture(true);
    const arrive = (verdict: boolean) => {
      expect(s.restore(keyframe)).toBe(true);
      s.simulator = forcing(verdict);
      expect(next(s, 1)).toEqual(["Same."]);
      s.simulator = null;
      return programSnapshotDigest(s.capture());
    };
    return { s, arrive };
  };

  it("reads a table whose key was removed and set again apart, since its keys now iterate in another order", () => {
    const { s, arrive } = arrivals(
      [
        "store t = { a = 1, b = 2 }",
        "store k = nil",
        "",
        "",
        "",
        "scene start",
        "  Begin.",
        "  if true then",
        "    & t.a = nil",
        "    & t.a = 1",
        "  end",
        "  Same.",
        "  & k = next(t)",
        "  Then {k}.",
        "end",
        "",
      ].join("\n"),
    );
    const moved = arrive(true);
    expect(next(s, 1)).toEqual(["Then b."]);
    const kept = arrive(false);
    expect(next(s, 1)).toEqual(["Then a."]);
    expect(moved).not.toBe(kept);
    expect(arrive(true)).toBe(moved);
  });

  it("reads the same for a table made and then written since the keyframe, on each arrival", () => {
    const { s, arrive } = arrivals(
      [
        "store t = nil",
        "",
        "",
        "",
        "scene start",
        "  Begin.",
        "  if true then",
        "    & t = { x = 0 }",
        "    & t.x = 1",
        "  end",
        "  Same.",
        "  Then {t.x}.",
        "end",
        "",
      ].join("\n"),
    );
    const first = arrive(true);
    expect(arrive(true)).toBe(first);
    expect(next(s, 1)).toEqual(["Then 1."]);
  });

  it("reads the same for one new table two tables the keyframe reached share, whichever took it first", () => {
    const { s, arrive } = arrivals(
      [
        "store left = { x = 0 }",
        "store right = { x = 0 }",
        "",
        "",
        "",
        "scene start",
        "  Begin.",
        "  if true then",
        "    & left.x = { v = 7 }",
        "    & right.x = left.x",
        "  else",
        "    & right.x = { v = 7 }",
        "    & left.x = right.x",
        "  end",
        "  Same.",
        "  & right.x.v = 8",
        "  Then {left.x.v}.",
        "end",
        "",
      ].join("\n"),
    );
    const leftFirst = arrive(true);
    expect(next(s, 1)).toEqual(["Then 8."]);
    const rightFirst = arrive(false);
    expect(next(s, 1)).toEqual(["Then 8."]);
    expect(rightFirst).toBe(leftFirst);
  });

  it("reads tuples whose strings would join to the same text apart", () => {
    const s = story(["", "", "scene start", "  Begin.", "  End.", "end", ""].join("\n"));
    expect(next(s, 1)).toEqual(["Begin."]);
    s.capture(true);
    const digestWith = (values: string[]) => {
      s.state.PushEvaluationStack(new MultiValue(values.map((v) => new StringValue(v))));
      const digest = programSnapshotDigest(s.capture());
      s.state.PopEvaluationStack();
      return digest;
    };
    expect(digestWith(["a,StringValue:b"])).not.toBe(digestWith(["a", "b"]));
    expect(digestWith(["a", "b"])).toBe(digestWith(["a", "b"]));
  });

  it("of a snapshot holding a table made since the keyframe stays as it was after the table is written", () => {
    const { s } = arrivals(
      [
        "store t = nil",
        "",
        "",
        "",
        "scene start",
        "  Begin.",
        "  & t = { x = 0 }",
        "  Made.",
        "  & t.x = 1",
        "  Written {t.x}.",
        "end",
        "",
      ].join("\n"),
    );
    expect(next(s, 1)).toEqual(["Made."]);
    const snapshot = s.capture();
    const before = programSnapshotDigest(snapshot);
    expect(next(s, 1)).toEqual(["Written 1."]);
    s.capture();
    expect(programSnapshotDigest(snapshot)).toBe(before);
  });
});

describe("a capture after an edit", () => {
  const TABLES = 12;
  const TEXT = [
    ...Array.from({ length: TABLES }, (_, i) => `store t${i} = { x = 0 }`),
    "store seen = 0",
    "",
    "",
    "",
    "scene start",
    "  One.",
    ...Array.from({ length: TABLES }, (_, i) => `  & t${i}.x = 1`),
    "  & seen = seen + 1",
    "  Two {seen}.",
    "  & t0.x = t0.x + 1",
    "  Three {t0.x}.",
    "  & seen = seen + 1",
    "  Four {seen} {start}.",
    "  Five.",
    "end",
    "",
  ].join("\n");

  const played = () => {
    const s = programSession(TEXT);
    const game = sharing(s.root);
    expect(next(game, 2)).toEqual(["One.", "Two 1."]);
    const checkpoint = game.captureBeat();
    return { s, game, checkpoint };
  };

  const resumedAfterEdit = ({ reseeds } = { reseeds: false }) => {
    const { s, game, checkpoint } = played();
    const before = s.root.generation;
    if (reseeds) {
      s.reseed();
    }
    const edited = s.edit("  Five.", "  Five, edited.");
    expect(edited.generation > before).toBe(reseeds);
    const resumed = sharing(edited, game.snapshots);
    expect(resumed.restore(checkpoint)).toBe(true);
    return { edited, resumed, checkpoint };
  };

  it.each([
    { generation: "the same generation", reseeds: false },
    { generation: "a newer generation", reseeds: true },
  ])(
    "chains to the checkpoint restored from before an edit into $generation and records only the tables written since, walking none",
    ({ reseeds }) => {
      const { checkpoint, resumed } = resumedAfterEdit({ reseeds });
      expect(checkpoint.keyframe).toBe(checkpoint);
      const stats = resumed.snapshots.stats;
      const before = { ...stats };
      expect(next(resumed, 1)).toEqual(["Three 2."]);
      const delta = resumed.capture();
      expect(stats.keyframes - before.keyframes).toBe(0);
      expect(stats.walked - before.walked).toBe(0);
      expect(stats.tables - before.tables).toBe(1);
      expect(delta.parent).toBe(checkpoint);
      expect(delta.keyframe).toBe(checkpoint);
      expect([...delta.tables.keys()]).toEqual([global(resumed, "t0")]);
      resumed.capture(true);
      expect(stats.walked - before.walked).toBeGreaterThan(1);
    },
  );

  it("restores, saves and loads to the same state as a whole capture taken at the same point", () => {
    const { edited, resumed } = resumedAfterEdit();
    expect(next(resumed, 1)).toEqual(["Three 2."]);
    const delta = resumed.capture();
    const json = resumed.state.toJson();
    const whole = resumed.capture(true);
    expect(whole.keyframe).toBe(whole);
    const deltaSave = resumed.saveOfSnapshot(delta);
    const wholeSave = resumed.saveOfSnapshot(whole);
    expect(deltaSave).not.toBeNull();
    expect(deltaSave).toBe(wholeSave);
    expect(next(resumed, 2)).toEqual(["Four 2 1.", "Five, edited."]);
    for (const snapshot of [delta, whole, delta]) {
      expect(resumed.restore(snapshot)).toBe(true);
      expect(resumed.state.toJson()).toBe(json);
    }
    for (const save of [deltaSave!, wholeSave!]) {
      const loaded = sharing(edited);
      loaded.loadSave(save);
      expect(next(loaded, 10)).toEqual(["Four 2 1.", "Five, edited."]);
    }
  });

  it("saves the same after the edit from a chained capture as a save written before the edit loads to", () => {
    const { s, game, checkpoint } = played();
    const saved = game.saveOfSnapshot(checkpoint)!;
    const edited = s.edit("  Five.", "  Five, edited.");
    const resumed = sharing(edited, game.snapshots);
    expect(resumed.restore(checkpoint)).toBe(true);
    const delta = resumed.capture();
    expect(delta.parent).toBe(checkpoint);
    const loaded = sharing(edited);
    loaded.loadSave(saved);
    expect(resumed.saveOfSnapshot(delta)).toBe(loaded.saveOfSnapshot(loaded.capture()));
    expect(next(loaded, 10)).toEqual(["Three 2.", "Four 2 1.", "Five, edited."]);
    expect(resumed.restore(delta)).toBe(true);
    expect(next(resumed, 10)).toEqual(["Three 2.", "Four 2 1.", "Five, edited."]);
  });

  it("restores by keys while both ends stay after the edit, and whole once the path between them crosses back over it", () => {
    const { checkpoint, resumed } = resumedAfterEdit();
    const stats = resumed.snapshots.stats;
    expect(next(resumed, 1)).toEqual(["Three 2."]);
    const first = resumed.capture();
    const firstJson = resumed.state.toJson();
    expect(next(resumed, 1)).toEqual(["Four 2 1."]);
    const later = resumed.capture();
    expect(later.parent).toBe(first);
    const laterJson = resumed.state.toJson();
    let whole = stats.wholeRestores;
    expect(resumed.restore(first)).toBe(true);
    expect(resumed.state.toJson()).toBe(firstJson);
    expect(resumed.restore(later)).toBe(true);
    expect(resumed.state.toJson()).toBe(laterJson);
    expect(stats.wholeRestores).toBe(whole);
    expect(resumed.restore(checkpoint)).toBe(true);
    expect(stats.wholeRestores).toBe(whole + 1);
    expect(next(resumed, 1)).toEqual(["Three 2."]);
    const again = resumed.capture();
    expect(again.parent).toBe(checkpoint);
    whole = stats.wholeRestores;
    expect(resumed.restore(later)).toBe(true);
    expect(resumed.state.toJson()).toBe(laterJson);
    expect(stats.wholeRestores).toBe(whole + 1);
    expect(resumed.restore(again)).toBe(true);
    expect(resumed.state.toJson()).toBe(firstJson);
    expect(next(resumed, 10)).toEqual(["Four 2 1.", "Five, edited."]);
  });

  it("chains across a second edit, restoring the counts of each generation through its own table", () => {
    const EARLY = "scene early\n  Early.\nend\n\n";
    const s = programSession(TEXT.replace("scene start", `${EARLY}scene start`));
    const game = sharing(s.root);
    expect(next(game, 2)).toEqual(["One.", "Two 1."]);
    const checkpoint = game.captureBeat();
    const once = s.edit(EARLY, "");
    const resumed = sharing(once, game.snapshots);
    expect(resumed.restore(checkpoint)).toBe(true);
    expect(next(resumed, 1)).toEqual(["Three 2."]);
    const delta = resumed.capture();
    expect(delta.parent).toBe(checkpoint);
    s.reseed();
    const twice = s.edit("  Five.", "  Five, edited twice.");
    expect(twice.generation).toBeGreaterThan(once.generation);
    const startId = (root: ProgramRoot) =>
      countIdOf(root.table, root.table.symbolIds.get("start")!);
    expect(startId(twice)).not.toBe(startId(once));
    const again = sharing(twice, game.snapshots);
    expect(again.restore(delta)).toBe(true);
    const chained = again.capture();
    expect(chained.parent).toBe(delta);
    expect(chained.keyframe).toBe(checkpoint);
    const json = again.state.toJson();
    expect(next(again, 10)).toEqual(["Four 2 1.", "Five, edited twice."]);
    expect(again.restore(chained)).toBe(true);
    expect(again.state.toJson()).toBe(json);
    expect(next(again, 10)).toEqual(["Four 2 1.", "Five, edited twice."]);
  });

  it.each([
    { generation: "the same generation", reseeds: false },
    { generation: "a newer generation", reseeds: true },
  ])(
    "saves a history that spans an edit into $generation the same from chained captures as from whole ones, each beat loading back",
    ({ reseeds }) => {
      const s = programSession(TEXT);
      const game = sharing(s.root);
      game.keepBeatSnapshots = true;
      expect(next(game, 2)).toEqual(["One.", "Two 1."]);
      const checkpoint = game.captureBeat();
      const before = s.root.generation;
      if (reseeds) {
        s.reseed();
      }
      const edited = s.edit("  Five.", "  Five, edited.");
      expect(edited.generation > before).toBe(reseeds);
      const resumed = new ProgramStory(edited, { snapshots: game.snapshots, history: game.history });
      resumed.keepBeatSnapshots = true;
      const saveAfter = (whole: boolean) => {
        expect(resumed.restore(checkpoint)).toBe(true);
        const captured = ["Three 2.", "Four 2 1."].map((text) => {
          const snapshot = resumed.capture(whole);
          expect(next(resumed, 1)).toEqual([text]);
          return snapshot;
        });
        return { captured, save: resumed.toSave() };
      };
      const chained = saveAfter(false);
      expect(chained.captured[0]!.parent?.id).toBe(checkpoint.id);
      expect(chained.captured.every((snapshot) => snapshot.keyframe === checkpoint.keyframe)).toBe(true);
      const whole = saveAfter(true);
      expect(whole.captured.every((snapshot) => snapshot.keyframe === snapshot)).toBe(true);
      expect(chained.save).toBe(whole.save);

      const loaded = sharing(edited);
      loaded.loadSave(chained.save);
      const beats = loaded.history.records.map((record) => record.snapshot);
      expect(beats.length).toBeGreaterThan(3);
      const rest = ["Two 1.", "Three 2.", "Four 2 1.", "Five, edited."];
      for (let back = 1; back <= rest.length; back += 1) {
        expect(loaded.restore(beats[beats.length - back]!)).toBe(true);
        expect(next(loaded, 10)).toEqual(rest.slice(-back));
      }
    },
  );

  it("digests two arrivals from one chained capture alike, and apart when only a count differs", () => {
    const { resumed } = resumedAfterEdit();
    const start = resumed.capture();
    const startId = countIdOf(resumed.root.table, resumed.root.table.symbolIds.get("start")!);
    const arrive = (bump: boolean) => {
      expect(resumed.restore(start)).toBe(true);
      expect(next(resumed, 1)).toEqual(["Three 2."]);
      if (bump) {
        resumed.state.SetCount(startId, resumed.state.VisitCount(startId) + 5, null);
      }
      return programSnapshotDigest(resumed.capture());
    };
    const plain = arrive(false);
    expect(arrive(false)).toBe(plain);
    const bumped = arrive(true);
    expect(bumped).not.toBe(plain);
    expect(arrive(true)).toBe(bumped);
  });

  const forcing = (verdict: boolean) => ({
    forceCondition: () => verdict,
    forceChoice: () => null,
    willForceCondition: () => true,
    willForceChoice: () => false,
    saveSnapshot: () => ({ conditionPointer: {}, choicePointer: {} }),
  });

  it.each([
    {
      made: "a table",
      stores: ["store item = nil"],
      before: ["  & item = { x = 0 }"],
      left: ["    & item.x = 1"],
      right: ["    & item.x = 2"],
      after: [],
      shown: "{item.x}",
      outcomes: ["1", "2"],
    },
    {
      made: "a closed cell",
      stores: ["store inc = nil", "store get = nil"],
      before: [
        "  local function make()",
        "    local n = 0",
        "    inc = function(d) n = n + d end",
        "    get = function() return n end",
        "  end",
        "  & make()",
      ],
      left: ["    & inc(1)"],
      right: ["    & inc(2)"],
      after: [],
      shown: "{get()}",
      outcomes: ["1", "2"],
    },
    {
      made: "a table another global comes to alias",
      stores: ["store a = nil", "store b = nil"],
      before: ["  & a = { x = 0 }"],
      left: ["    & b = a"],
      right: ["    & b = { x = 0 }"],
      after: ["  & a.x = 7"],
      shown: "{b.x}",
      outcomes: ["7", "0"],
    },
    {
      made: "a table written and then replaced",
      stores: ["store item = nil"],
      before: ["  & item = { x = 1 }"],
      left: ["    & item.x = 2", "    & item = { x = 2 }"],
      right: ["    & item.x = 1"],
      after: [],
      shown: "{item.x}",
      outcomes: ["2", "1"],
    },
  ])(
    "digests two arrivals that change $made made between the keyframe and the edit apart, as it does from a whole capture",
    ({ stores, before, left, right, after, shown, outcomes }) => {
      const text = [
        ...stores,
        "",
        "",
        "",
        "scene start",
        "  Begin.",
        ...before,
        "  Mid.",
        "  if true then",
        ...left,
        "  else",
        ...right,
        "  end",
        "  Same.",
        ...after,
        `  Then ${shown}.`,
        "end",
        "",
      ].join("\n");
      const s = programSession(text);
      const game = sharing(s.root);
      expect(next(game, 1)).toEqual(["Begin."]);
      const keyframe = game.capture(true);
      const edited = s.edit(`  Then ${shown}.`, `  Then! ${shown}.`);
      const resumed = sharing(edited, game.snapshots);
      expect(resumed.restore(keyframe)).toBe(true);
      expect(next(resumed, 1)).toEqual(["Mid."]);
      const chained = resumed.capture();
      expect(chained.parent).toBe(keyframe);
      const whole = resumed.capture(true);
      const arrive = (from: typeof chained, verdict: boolean) => {
        expect(resumed.restore(from)).toBe(true);
        resumed.simulator = forcing(verdict);
        expect(next(resumed, 1)).toEqual(["Same."]);
        resumed.simulator = null;
        const digest = programSnapshotDigest(resumed.capture());
        expect(next(resumed, 1)).toEqual([`Then! ${verdict ? outcomes[0] : outcomes[1]}.`]);
        return digest;
      };
      for (const from of [whole, chained]) {
        const first = arrive(from, true);
        const second = arrive(from, false);
        expect(second).not.toBe(first);
        expect(arrive(from, true)).toBe(first);
        expect(arrive(from, false)).toBe(second);
      }
    },
  );
});
