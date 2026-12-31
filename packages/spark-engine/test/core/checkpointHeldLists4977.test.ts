import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { Game } from "../../src/game/core/classes/Game";
import type { UIState } from "../../src/game/modules/ui/state/UIStateStore";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const MENU_AT = 10;

const scene = (lines: number) =>
  [
    "override config.ui {",
    '  layouts_initial = { "textstream" }',
    "}",
    "define character.MIA {",
    '  name = "MIA"',
    "}",
    "layout phone {",
    "  thread {",
    "    stream {",
    "      template.bubble.said #kind=dialogue { text }",
    "    }",
    "  }",
    "}",
    "scene start",
    "  [[open phone]]",
    ...Array.from({ length: lines }, (_, i) => [
      `  MIA: Line ${i} of the chat.`,
      ...(i === MENU_AT
        ? ["  choose", "    * [Stay]", "      MIA: Stayed.", "    * [Go]", "      MIA: Went.", "  end"]
        : []),
    ]).flat(),
    "end",
    "",
  ].join("\n");

function compile(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return requireChunks(compiler.compile({ textDocument: { uri: URI } } as never).program);
}

const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const deepFreeze = (value: unknown): void => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
};

function replay(lines: number, options: { onCapture?: (state: UIState) => void; written?: number[] } = {}) {
  const text = scene(lines);
  const program = compile(text);
  const game = gameUnderTest({
    program,
    now: () => 0,
    setTimeout: (fn: (...args: unknown[]) => void, _ms?: number, ...args: unknown[]) => {
      fn(...args);
      return 0;
    },
  } as never);
  const states: UIState[] = [];
  const store = game.checkpoints;
  const capture = store.capture.bind(store);
  store.capture = () => {
    const state = game.module.ui.state as UIState;
    states.push(copyOf(state));
    options.onCapture?.(state);
    if (!options.written) {
      capture();
      return;
    }
    const stringify = JSON.stringify;
    let written = 0;
    const counted = vi.spyOn(JSON, "stringify").mockImplementation(((...args: Parameters<typeof stringify>) => {
      const json = stringify(...args);
      written += json?.length ?? 0;
      return json;
    }) as typeof stringify);
    capture();
    counted.mockRestore();
    options.written.push(written);
  };
  game.setStartFrom({ file: URI, line: text.split("\n").findIndex((row) => row.includes(`Line ${lines - 1} `)) });
  const to = game.startAddress!;
  const route = Game.planRoute(game.vm, (program as any).chunks, game.routeStartOf(to), to);
  expect(route).toBeTruthy();
  game.patchAndSimulateRoute(route!);
  expect(game.simulation).toBe("success");
  expect(store.length).toBeGreaterThanOrEqual(lines);
  return { game, store, states };
}

const entriesOf = (state: UIState) => Object.values(state.streams ?? {}).flatMap(({ entries }) => entries);

const savedValuesOf = (state: UIState) =>
  Object.values(state.streams ?? {}).flatMap(({ styles, attributes }) =>
    [styles, attributes].flatMap((saved) => Object.values(saved ?? {})),
  );

describe("the checkpoints of a replayed route (I-4977)", () => {
  test("write out what their beat changed, not the lines the scene already showed", () => {
    const written: number[] = [];
    const { states } = replay(120, { written });
    expect(entriesOf(states.at(-1)!).length).toBeGreaterThan(110);
    expect(states.at(-1)!.page!.entries.length).toBeGreaterThan(110);
    const [early, late] = [30, 110].map((at) => Math.max(...written.slice(at, at + 5)));
    expect(late, `characters written at beat 110 against ${early} at beat 30`).toBeLessThan(early! * 1.2);
  });

  test("each hold the screen as it stood at their beat, and put it back", () => {
    const { game, store, states } = replay(40);
    for (let i = 0; i < store.length; i += 1) {
      expect(store.snapshotAt(i)!.save["modules"].ui, `checkpoint ${i}`).toEqual(states[i]);
      expect(JSON.parse(store.getJson(i)!).modules.ui, `save of checkpoint ${i}`).toEqual(states[i]);
    }
    for (const i of [store.length - 1, MENU_AT + 3, 4]) {
      expect(game.restoreCheckpoint(i)).toBe(true);
      const { page, ...screen } = copyOf(game.module.ui.state) as UIState;
      expect(screen).toEqual((({ page: _page, ...rest }) => rest)(states[i]!));
      expect(page!.entries).toEqual(states[i]!.page!.entries);
    }
  });

  test("keep a line as it was, since nothing changes it once it is in the thread or on the page", () => {
    const { store, states } = replay(40, {
      onCapture: (state) => {
        entriesOf(state).forEach(deepFreeze);
        savedValuesOf(state).forEach(deepFreeze);
        state.page?.entries.forEach(deepFreeze);
      },
    });
    expect(savedValuesOf(states.at(-1)!).length).toBeGreaterThan(30);
    expect(store.snapshotAt(store.length - 1)!.save["modules"].ui).toEqual(states.at(-1));
  });

  test("count the lines they hold once, and still count them when the checkpoints that added them fold", () => {
    const { store, states } = replay(80);
    const held = (state: UIState) =>
      [...entriesOf(state), ...state.page!.entries].reduce((sum, entry) => sum + JSON.stringify(entry).length * 2, 0);
    const newest = held(states.at(-1)!);
    expect(store.bytes).toBeGreaterThan(newest);
    expect(store.fold(0, 0).length).toBeGreaterThan(0);
    expect(store.bytes).toBeGreaterThan(newest);
    store.truncate(0);
    expect(store.bytes).toBe(0);
  });
});
