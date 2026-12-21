import type { StoryVm } from "@impower/sparkdown/src/program/storyVm/StoryVm";
import { describe, expect, it } from "vitest";
import { buildChunksFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { keyedStateOf } from "@impower/sparkdown/src/program/ProgramSnapshots";
import { ProgramStory } from "@impower/sparkdown/src/program/ProgramStory";
import { Game } from "../../src/game/core/classes/Game";

const MAIN = "file:///local/main.sd";

const scriptFiles = (texts: Record<string, string>) =>
  Object.entries(texts).map(([uri, text]) => ({
    uri,
    type: "script",
    name: uri.split("/").at(-1)!.split(".")[0]!,
    ext: "sd",
    text,
    version: 1,
    languageId: "sparkdown",
  }));

function compiler(texts: Record<string, string>) {
  const c = new SparkdownCompiler();
  c.configure({
    files: scriptFiles(texts) as never,
    seedBuiltinsIntoStory: true,
  });
  return {
    compiler: c,
    compile() {
      const program = c.compile({ textDocument: { uri: MAIN } }).program;
      return { program };
    },
  };
}

function createGame(
  program: SparkProgram,
  config: Record<string, unknown> = {},
) {
  return new Game({
    now: () => 0,
    setTimeout: (handler: Function) => {
      handler();
      return 0;
    },
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
    program,
    startFrom: { file: MAIN, line: FIRST_LINE },
    ...config,
  } as never);
}

function drive(game: Game, start = true) {
  let finished = false;
  game.connection.connectOutput((message) => {
    if ((message as { method?: string }).method === "game/finished") {
      finished = true;
    }
  });
  const flushed: string[] = [];
  const interpreter = game.module.interpreter;
  const flush = interpreter.flush.bind(interpreter);
  interpreter.flush = () => {
    const instructions = flush();
    if (instructions) {
      flushed.push(JSON.stringify(instructions));
    }
    return instructions;
  };
  const at: number[] = [];
  const checkpoint = game.checkpoint.bind(game);
  game.checkpoint = () => {
    checkpoint();
    at[game.checkpoints.length - 1] = flushed.length;
  };
  if (start) {
    game.start();
  }
  let lastChoices = false;
  for (let turns = 0; !finished && turns < 5000; turns += 1) {
    const last = flushed.at(-1);
    lastChoices = Boolean(last && JSON.parse(last).choices?.length);
    if (lastChoices) {
      game.chosePathToContinue(0);
    } else {
      game.clickedToContinue();
    }
  }
  return { flushed, at, finished };
}

const FIXTURE = buildChunksFixture({ scenes: 4, linesPerScene: 60, thenLines: 160 });
const TEXTS = {
  [MAIN]: FIXTURE.files.get("main.sd")!,
  "file:///local/scripts/characters.sd": FIXTURE.files.get("scripts/characters.sd")!,
};
const FIRST_LINE =
  TEXTS[MAIN].split("\n").findIndex((line: string) => line.startsWith("scene ")) + 1;

describe("the checkpoints of a game on the program engine", () => {
  it("are snapshots, a keyframe every base interval beats and deltas between", () => {
    const { program } = compiler(TEXTS).compile();
    expect(program.chunks).toBeDefined();
    const game = createGame(program, { checkpointBaseInterval: 10 });
    const run = drive(game);
    expect(run.finished).toBe(true);
    expect(game.story).toBeInstanceOf(ProgramStory);
    const store = game.checkpoints;
    expect(store.length).toBeGreaterThan(80);
    expect(store.stats.keyframes).toBe(Math.ceil(store.length / 10));
    for (let i = 0; i < store.length; i += 1) {
      const snapshot = (game.vm as StoryVm).programSnapshotOf(store.snapshotAt(i)!.snapshot)!;
      expect(snapshot.keyframe === snapshot).toBe(i % 10 === 0);
    }
  });

  it("hold the changed count ids only, and do not grow with the number of beats replayed", () => {
    const { program } = compiler(TEXTS).compile();
    const game = createGame(program, { checkpointBaseInterval: 50 });
    drive(game);
    const store = game.checkpoints;
    const snapshots = Array.from(
      { length: store.length },
      (_, i) => (game.vm as StoryVm).programSnapshotOf(store.snapshotAt(i)!.snapshot)!,
    );
    const sizes: number[] = [];
    snapshots.forEach((snapshot, i) => {
      if (snapshot.keyframe === snapshot) {
        return;
      }
      const before = keyedStateOf(snapshots[i - 1]!);
      const after = keyedStateOf(snapshot);
      const changed: number[] = [];
      for (let id = 0; id < after.visits.length; id += 1) {
        if (
          after.visits[id] !== (before.visits[id] ?? 0) ||
          after.turns[id] !== (before.turns[id] ?? -0x80000000)
        ) {
          changed.push(id);
        }
      }
      expect([...snapshot.countIds!].sort((a, b) => a - b)).toEqual(changed);
      sizes.push(
        snapshot.countIds!.length +
          snapshot.globals.size +
          snapshot.tables.size +
          snapshot.cells.size +
          snapshot.positional.frames +
          snapshot.positional.output.length,
      );
    });
    const third = Math.floor(sizes.length / 3);
    const early = Math.max(...sizes.slice(0, third));
    const late = Math.max(...sizes.slice(-third));
    expect(sizes.length).toBeGreaterThan(80);
    expect(late).toBeLessThanOrEqual(early * 2);
    expect(late).toBeLessThan(40);
  });

  it("each load into a fresh game, which saves again as it was and continues as the game did", () => {
    const { program } = compiler(TEXTS).compile();
    const game = createGame(program, { checkpointBaseInterval: 7 });
    const run = drive(game);
    const store = game.checkpoints;
    for (let i = 0; i < store.length; i += Math.ceil(store.length / 12)) {
      const save = store.getJson(i)!;
      expect(JSON.parse(JSON.parse(save).story).engine).toBe("program");
      const again = compiler(TEXTS).compile();
      const fresh = createGame(again.program);
      fresh.start();
      expect(fresh.load(save)).toBe(true);
      expect(fresh.save()).toBe(save);
      const rest = drive(fresh, false);
      expect(rest.flushed).toEqual(run.flushed.slice(run.at[i]));
    }
  });

  it("write the executed record durably, which a program whose chunk ids differ places", () => {
    const { program } = compiler(TEXTS).compile();
    const game = createGame(program, { checkpointBaseInterval: 7 });
    drive(game);
    const EXTRA = ["scene EXTRA", "  Extra one.", "  Extra two.", "end", ""];
    const shifted = { ...TEXTS, [MAIN]: [...EXTRA, TEXTS[MAIN]].join("\n") };
    const lineText = (texts: Record<string, string>, location: any) =>
      texts[location.uri]!.split("\n")[location.range.start.line];
    const executed = (g: Game) =>
      (g as any)._runtimeState.pathsExecutedThisFrame.toArray() as unknown[];
    const store = game.checkpoints;
    const ran = Array.from({ length: store.length }, (_, i) => i).filter(
      (i) => JSON.parse(JSON.parse(store.getJson(i)!).runtime).pathsExecutedThisFrame.length > 0,
    );
    expect(ran.length).toBeGreaterThan(2);
    const mid = ran[Math.floor(ran.length / 2)]!;
    expect(game.restoreCheckpoint(mid)).toBe(true);
    expect(executed(game).length).toBeGreaterThan(0);
    const saves = [game.save(), store.getJson(mid)!];
    for (const save of saves) {
      const runtime = JSON.parse(JSON.parse(save).runtime);
      expect(runtime.pathsExecutedThisFrame.length).toBeGreaterThan(0);
      const same = compiler(TEXTS).compile();
      const here = createGame(same.program);
      here.start();
      expect(here.load(save)).toBe(true);
      const other = compiler(shifted).compile();
      const there = createGame(other.program);
      there.start();
      expect(there.load(save)).toBe(true);
      const hereAt = here.getLastExecutedDocumentLocation();
      const thereAt = there.getLastExecutedDocumentLocation();
      expect(hereAt).not.toBeNull();
      expect(thereAt).not.toBeNull();
      expect(thereAt!.range.start.line - hereAt!.range.start.line).toBe(
        thereAt!.uri === MAIN ? EXTRA.length : 0,
      );
      expect(lineText(shifted, thereAt)).toBe(lineText(TEXTS, hereAt));
      expect(executed(there).length).toBe(runtime.pathsExecutedThisFrame.length);
      expect(executed(here).length).toBe(runtime.pathsExecutedThisFrame.length);
      expect(executed(there)).not.toEqual(executed(here));
      expect(
        runtime.pathsExecutedThisFrame.every((e: unknown) => typeof e === "string"),
      ).toBe(true);
      expect(JSON.parse(there.save()).runtime).toBe(JSON.parse(save).runtime);
    }
  });

  it("refuse a save the story cannot place, leaving every module, the story and a waiting preview as they were", () => {
    const { program } = compiler(TEXTS).compile();
    const game = createGame(program, { checkpointBaseInterval: 7 });
    drive(game);
    const store = game.checkpoints;
    const early = JSON.parse(store.getJson(5)!);
    const story5 = JSON.parse(early.story);
    story5.format = 99;
    early.story = JSON.stringify(story5);
    early.modules.core = { ...early.modules.core, marker: "from the refused save" };
    const before = game.save();
    expect(JSON.stringify(JSON.parse(before).modules)).not.toBe(
      JSON.stringify(early.modules),
    );
    let cancelled = 0;
    const waiting = () => ({
      path: "preview",
      generation: 0,
      promise: Promise.resolve(null),
      abandon: () => {},
      cancel: () => {
        cancelled += 1;
      },
    });
    (game as any)._pendingPreview = waiting();
    expect(game.load(JSON.stringify(early))).toBe(false);
    expect(game.save()).toBe(before);
    expect(cancelled).toBe(0);
    expect((game as any)._pendingPreview).not.toBeNull();
    expect(game.load(store.getJson(5)!)).toBe(true);
    expect(cancelled).toBe(1);
    expect((game as any)._pendingPreview).toBeNull();
  });

  it("refuse a save malformed past its placement with a line in progress, which stays in progress", () => {
    const { program } = compiler(TEXTS).compile();
    const game = createGame(program, { checkpointBaseInterval: 7 });
    drive(game);
    const malformed = JSON.parse(game.checkpoints.getJson(5)!);
    const inner = JSON.parse(malformed.story);
    inner.beats[0].counts = [null];
    malformed.story = JSON.stringify(inner);
    malformed.modules.core = { ...malformed.modules.core, marker: "from the refused save" };
    const engine = game.story as unknown as ProgramStory;
    engine.ChoosePathString("MAIN");
    engine.ContinueAsync();
    expect(engine.asyncContinueComplete).toBe(false);
    const state = engine.state.toJson();
    const core = () => JSON.stringify((game as any)._modules.core?.state);
    const modules = core();
    let cancelled = 0;
    (game as any)._pendingPreview = {
      path: "preview",
      generation: 0,
      promise: Promise.resolve(null),
      abandon: () => {},
      cancel: () => {
        cancelled += 1;
      },
    };
    expect(game.load(JSON.stringify(malformed))).toBe(false);
    expect(engine.asyncContinueComplete).toBe(false);
    expect(engine.state.toJson()).toBe(state);
    expect(core()).toBe(modules);
    expect(cancelled).toBe(0);
    expect((game as any)._pendingPreview).not.toBeNull();
  });

  it("refuse a save with no story, or whose runtime record or module states cannot be read, changing nothing", () => {
    const { program } = compiler(TEXTS).compile();
    const game = createGame(program, { checkpointBaseInterval: 7 });
    drive(game);
    const valid = game.checkpoints.getJson(5)!;
    const engine = game.story as unknown as ProgramStory;
    engine.ChoosePathString("MAIN");
    engine.ContinueAsync();
    expect(engine.asyncContinueComplete).toBe(false);
    const storyless = JSON.stringify({ ...JSON.parse(valid), story: "" });
    const unreadableRuntime = { ...JSON.parse(valid), runtime: "{not json" };
    const noModules = JSON.parse(valid);
    delete noModules.modules;
    expect(Object.keys(JSON.parse(valid).modules)).toContain("interpreter");
    const noInterpreter = JSON.parse(valid);
    delete noInterpreter.modules.interpreter;
    const nullInterpreter = JSON.parse(valid);
    nullInterpreter.modules.interpreter = null;
    const listModules = { ...JSON.parse(valid), modules: [] };
    const noRuntime = JSON.parse(valid);
    delete noRuntime.runtime;
    const runtimeOfAnotherShape = {
      ...JSON.parse(valid),
      runtime: JSON.stringify({
        pathsExecutedThisFrame: [],
        choicesEncountered: {},
        conditionsEncountered: {},
      }),
    };
    const state = engine.state.toJson();
    const core = () => JSON.stringify((game as any)._modules.core?.state);
    const modules = core();
    const runtime = () => (game as any)._runtimeState.toJSON();
    const runtimeBefore = runtime();
    let cancelled = 0;
    (game as any)._pendingPreview = {
      path: "preview",
      generation: 0,
      promise: Promise.resolve(null),
      abandon: () => {},
      cancel: () => {
        cancelled += 1;
      },
    };
    for (const save of [
      storyless,
      JSON.stringify(unreadableRuntime),
      JSON.stringify(noModules),
      JSON.stringify(noInterpreter),
      JSON.stringify(nullInterpreter),
      JSON.stringify(listModules),
      JSON.stringify(noRuntime),
      JSON.stringify(runtimeOfAnotherShape),
    ]) {
      expect(game.load(save)).toBe(false);
      expect(engine.asyncContinueComplete).toBe(false);
      expect(engine.state.toJson()).toBe(state);
      expect(core()).toBe(modules);
      expect(runtime()).toBe(runtimeBefore);
      expect(cancelled).toBe(0);
    }
    expect(game.load(valid)).toBe(true);
    expect(engine.asyncContinueComplete).toBe(true);
    expect(cancelled).toBe(1);
  });

  it("restoring a checkpoint while a line is open ends the line and leaves the restored state readable", () => {
    const text = ["scene MAIN", "  One.", "  Two.", "  Three.", "end", ""].join("\n");
    const game = createGame(compiler({ [MAIN]: text }).compile().program, {
      startFrom: { file: MAIN, line: 0 },
    });
    const run = drive(game);
    expect(run.finished).toBe(true);
    const engine = game.story as unknown as ProgramStory;
    engine.ChoosePathString("MAIN");
    engine.ContinueAsync();
    expect(engine.asyncContinueComplete).toBe(false);
    expect(game.restoreCheckpoint(1)).toBe(true);
    expect(engine.asyncContinueComplete).toBe(true);
    expect(() => engine.currentText).not.toThrow();
  });

  it("restore in place after a compile for every statement it kept, translate one it emitted again, and report one it cannot place unplaced", () => {
    const text = [
      "store seen = 0",
      "",
      "scene MAIN",
      "  One.",
      "  & seen = seen + 1",
      "  Two {seen}.",
      "  Three.",
      "  Four.",
      "end",
      "",
    ].join("\n");
    const c = compiler({ [MAIN]: text });
    const first = c.compile();
    const game = createGame(first.program, {
      startFrom: { file: MAIN, line: 3 },
    });
    const run = drive(game);
    expect(run.finished).toBe(true);
    const two = run.at.findIndex((count, i) => count === 2 && i > 0);
    expect(two).toBeGreaterThan(0);
    const edit = (version: number, line: number, character: number, insert: string) => {
      c.compiler.updateDocument({
        textDocument: { uri: MAIN, version },
        contentChanges: [
          {
            range: { start: { line, character }, end: { line, character } },
            text: insert,
          },
        ],
      });
      return c.compile();
    };
    const below = edit(2, 7, "  Four.".length, "\n  Five.");
    game.updateProgram(below.program);
    expect(game.restoreCheckpoint(two)).toBe(true);
    expect(game.story.variablesState.GetVariableWithName("seen")?.toString()).toBe("1");
    const at = edit(3, 6, "  Three".length, " again");
    game.updateProgram(at.program);
    expect(game.checkpoints.getJson(two)).not.toBeNull();
    expect(game.restoreCheckpoint(two)).toBe(true);
    expect(game.story.variablesState.GetVariableWithName("seen")?.toString()).toBe("1");
    c.compiler.updateDocument({
      textDocument: { uri: MAIN, version: 4 },
      contentChanges: [
        {
          range: {
            start: { line: 3, character: 0 },
            end: { line: 8, character: "  Five.".length },
          },
          text: "  Elsewhere.",
        },
      ],
    });
    const gone = c.compile();
    game.updateProgram(gone.program);
    expect(game.checkpoints.getJson(two)).toBeNull();
    expect(game.checkpoints.at(two)).toBeNull();
    const engine = game.story as unknown as ProgramStory;
    engine.ChoosePathString("MAIN");
    engine.ContinueAsync();
    expect(engine.asyncContinueComplete).toBe(false);
    const before = engine.state.toJson();
    expect(game.restoreCheckpoint(two)).toBe(false);
    expect(engine.asyncContinueComplete).toBe(false);
    expect(engine.state.toJson()).toBe(before);
  });

  it("keep every checkpoint a chain across an edit needs while others fold, and load from that chain", () => {
    const BEATS = 14;
    const text = [
      "store bag = { n = 0 }",
      "",
      "scene MAIN",
      ...Array.from({ length: BEATS }, (_, i) => [
        "  & bag.n = bag.n + 1",
        `  Beat ${i + 1} holds {bag.n}.`,
      ]).flat(),
      "end",
      "",
    ].join("\n");
    const lineOf = (beat: number) =>
      text.split("\n").findIndex((line) => line.startsWith(`  Beat ${beat} `));
    const c = compiler({ [MAIN]: text });
    const first = c.compile().program;
    const game = createGame(first, { checkpointBaseInterval: 5 });
    const routeTo = (program: SparkProgram, beat: number) => {
      game.setStartFrom({ file: MAIN, line: lineOf(beat) });
      const to = game.startAddress!;
      const route = Game.planRoute(game.vm, program.chunks!, game.routeStartOf(to), to)!;
      expect(game.replayPatchedRoute(route)).not.toBeNull();
      expect(game.simulation).toBe("success");
    };
    routeTo(first, 7);
    const line = lineOf(8);
    const character = "  Beat 8".length;
    c.compiler.updateDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [
        { range: { start: { line, character }, end: { line, character } }, text: " edited" },
      ],
    });
    const edited = c.compile().program;
    game.updateProgram(edited);
    routeTo(edited, 13);

    const store = game.checkpoints;
    const vm = game.vm as StoryVm;
    const indices = Array.from({ length: store.length }, (_, i) => i);
    const ids = indices.map((i) => store.snapshotOf(i)!);
    const snapshots = ids.map((id) => vm.programSnapshotOf(id)!);
    const crossing = snapshots.findIndex(
      (snapshot) => snapshot.parent !== null && snapshot.parent.engine !== snapshot.engine,
    );
    expect(crossing).toBeGreaterThan(0);
    const ancestor = snapshots.indexOf(snapshots[crossing]!.parent!);
    expect(ancestor).toBe(crossing - 1);
    const saved = indices.map((i) => store.getJson(i));
    expect(saved.every((json) => json !== null)).toBe(true);

    const fresh = createGame(edited);
    expect(fresh.load(saved[crossing]!)).toBe(true);
    const bag = (of: Game) => JSON.parse(JSON.stringify((of.story.variablesState as any).$("bag")));
    expect(game.loadCheckpoint(store.checkpointAt(crossing)!)).toBe(true);
    expect(bag(game)).toEqual(bag(fresh));
    expect(game.save()).toBe(fresh.save());

    expect(vm.snapshotNeeds(ids[crossing]!)).toContain(ids[ancestor]);
    let foldsBeforeCrossing = 0;
    for (let budget = store.bytes - 1; budget > 0; budget = Math.min(budget, store.bytes) - 500) {
      const folded = store.fold(budget, -1);
      if (!store.isFolded(crossing)) {
        expect(store.isFolded(ancestor)).toBe(false);
        foldsBeforeCrossing += folded.length;
      }
      for (const i of indices.filter((at) => !store.isFolded(at))) {
        const needs = vm.snapshotNeeds(ids[i]!)!.map((need) => ids.indexOf(need));
        expect(needs.filter((at) => at >= 0 && store.isFolded(at))).toEqual([]);
        expect(store.getJson(i)).toBe(saved[i]);
      }
    }
    expect(foldsBeforeCrossing).toBeGreaterThan(0);
  });
});
