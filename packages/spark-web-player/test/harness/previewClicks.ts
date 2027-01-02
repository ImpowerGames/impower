import { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import { RoutePlanner } from "@impower/spark-engine/src/game/core/route/RoutePlanner";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { RoutePlan } from "@impower/sparkdown/src/route";
import { expect, vi } from "vitest";
import { RouteSearchLog } from "../../src/main/workers/RouteSearchLog";
import { searchRouteTo } from "../../src/main/workers/searchRouteTo";
import { globalIfDeclared } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";

export const URI = "inmemory:///main.sd";

export const GAME_OPTIONS = {
  now: () => 0,
  setTimeout: ((fn: Function) => {
    fn();
    return 0;
  }) as never,
};

export const lineOf = (text: string, label: string) => {
  const line = text.split("\n").findIndex((l) => l.includes(label));
  expect(line, `"${label}" is in the text`).toBeGreaterThanOrEqual(0);
  return line;
};

export function quiet<T>(fn: () => T): T {
  const warn = console.warn;
  const error = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
  }
}

export interface Outcome {
  simulation: string | undefined;
  checkpoint: string;
  shows: boolean | undefined;
  ending: unknown;
  steps: number[];
  total: unknown;
  visits: unknown;
}

export const comparableCheckpoint = (checkpoint: string | undefined) => {
  if (!checkpoint) {
    return "";
  }
  const save = JSON.parse(checkpoint);
  const reparse = (value: unknown) =>
    typeof value === "string" && value ? JSON.parse(value) : value;
  const story = reparse(save.story);
  if (story && typeof story === "object") {
    delete (story as Record<string, unknown>)["storySeed"];
    const beats = (story as Record<string, unknown>)["beats"];
    for (const beat of Array.isArray(beats) ? beats : []) {
      if (beat && typeof beat === "object") delete beat["storySeed"];
    }
  }
  const runtime = reparse(save.runtime);
  if (runtime && typeof runtime === "object") {
    delete (runtime as Record<string, unknown>)["pathsExecutedThisFrame"];
  }
  return JSON.stringify({ ...save, story, runtime });
};

export const outcomeOf = (game: Game, checkpoint: string | undefined): Outcome => ({
  simulation: game.simulation,
  checkpoint: comparableCheckpoint(checkpoint),
  shows: game.routeTargetShows,
  ending: game.routeTargetEnding,
  steps: (game.plannedRoute?.steps ?? []).map((s) => s.address),
  total: globalIfDeclared(game.vm, "total"),
  visits: globalIfDeclared(game.vm, "visits"),
});

export class Preview {
  readonly compiler = new SparkdownCompiler();
  game?: Game;
  text: string;
  version = 1;
  last?: { checkpoint: string | undefined; program: SparkProgram };
  readonly configure: (game: Game) => void;

  constructor(text: string, configure: (game: Game) => void = () => {}) {
    this.text = text;
    this.configure = configure;
    this.compiler.configure({
      useBuiltinsPrelude: true,
      seedBuiltinsIntoStory: true,
      files: [
        {
          uri: URI,
          type: "script",
          name: "main",
          ext: "sd",
          text,
          version: 1,
          languageId: "sparkdown",
        },
      ],
    } as never);
    this.compiler.addEventListener("compiler/didCompile", (params) => {
      this.route(params.program);
    });
  }

  protected route(program: SparkProgram) {
    if (!this.game) {
      this.game = gameUnderTest({ program, ...GAME_OPTIONS } as never);
      this.configure(this.game);
    } else {
      this.game.updateProgram(program);
    }
    this.last = undefined;
    const startFrom = program.startFrom;
    if (!startFrom) {
      return;
    }
    this.game.setStartFrom(startFrom);
    const to = this.game.startAddress;
    if (to == null) {
      return;
    }
    const checkpoint = searchRouteTo(this.game, to, new RouteSearchLog(), {});
    this.last = { checkpoint, program };
  }

  click(label: string): Outcome {
    const line = lineOf(this.text, label);
    quiet(() =>
      this.compiler.compile({
        textDocument: { uri: URI },
        startFrom: { file: URI, line },
      }),
    );
    expect(this.last, `the click on "${label}" routed`).toBeDefined();
    return outcomeOf(this.game!, this.last!.checkpoint);
  }

  edit(find: string, replace: string) {
    const offset = this.text.indexOf(find);
    expect(offset, `"${find}" is in the text`).toBeGreaterThanOrEqual(0);
    const posAt = (at: number) => {
      const before = this.text.slice(0, at).split("\n");
      return { line: before.length - 1, character: before.at(-1)!.length };
    };
    this.version += 1;
    quiet(() =>
      this.compiler.updateDocument({
        textDocument: { uri: URI, version: this.version },
        contentChanges: [
          {
            range: { start: posAt(offset), end: posAt(offset + find.length) },
            text: replace,
          },
        ],
      } as never),
    );
    this.text =
      this.text.slice(0, offset) + replace + this.text.slice(offset + find.length);
  }
}

export function fromTheTop(
  preview: Preview,
  label: string,
  configure: (game: Game) => void = () => {},
): Outcome {
  const program = preview.last!.program;
  const game = gameUnderTest({ program, ...GAME_OPTIONS } as never);
  configure(game);
  game.setStartFrom({ file: URI, line: lineOf(preview.text, label) });
  const to = game.startAddress;
  expect(to).not.toBeNull();
  const checkpoint = searchRouteTo(game, to!, new RouteSearchLog(), {});
  return outcomeOf(game, checkpoint);
}

export interface Replay {
  fromStep: number;
  steps: number;
}

export function watchReplays(): Replay[] {
  const calls: Replay[] = [];
  const proto = RoutePlanner.prototype as unknown as Record<string, any>;
  const simulateRoute = proto["simulateRoute"]!;
  vi.spyOn(proto, "simulateRoute").mockImplementation(function (
    this: RoutePlanner,
    route: RoutePlan,
    fromStep = 0,
    fromCheckpoint?: number,
  ) {
    calls.push({ fromStep, steps: route.steps.length });
    return simulateRoute.call(this, route, fromStep, fromCheckpoint);
  } as never);
  return calls;
}

export const stepOfLine = (game: Game, line: number) =>
  game.plannedRoute!.steps.findIndex(
    (s) => game.locator.locationOf(s.address)?.startLine === line,
  );
