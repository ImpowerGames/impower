import type { Game } from "@impower/spark-engine/src/game/core/classes/Game";
import type { RoutePin } from "@impower/spark-engine/src/game/core/types/PreviewRoute";
import { gameUnderTest } from "@impower/spark-engine/test/harness/gameUnderTest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import { RouteSearchLog } from "../src/main/workers/RouteSearchLog";
import { searchRouteTo } from "../src/main/workers/searchRouteTo";

const URI = "inmemory:///main.sd";

const SOURCE = `store gone = false
store barred = false

scene start
  choose
    * [Walk.]
      Walked.
    * [Run.]
      Ran.
  end
  Between the menus.
  choose
    * [Stay.]
      Stayed.
    * [Leave.]
      & gone = true
      Left.
  end
  After the menus.
  if barred then
    -> away
  end
  One more beat.
  Target.
end

scene away
  Away.
end
`;

const lineOf = (text: string) =>
  SOURCE.split("\n").findIndex((line) => line.includes(text));

const pinOf = (text: string) => ({ uri: URI, line: lineOf(text), offer: 1 });

const RUN = pinOf("[Run.]");
const LEAVE = pinOf("[Leave.]");

const GAME_OPTIONS = {
  now: () => 0,
  setTimeout: ((fn: Function) => {
    fn();
    return 0;
  }) as never,
};

class Session {
  readonly compiler = new SparkdownCompiler();
  readonly resumedAfter: (number | undefined)[] = [];
  game?: Game;
  version = 1;

  constructor(
    readonly played: RoutePin[],
    public text = SOURCE,
  ) {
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
    this.compiler.addEventListener("compiler/didCompile", (params) =>
      this.route(params.program),
    );
  }

  protected route(program: SparkProgram) {
    if (!this.game) {
      const game = gameUnderTest({ program, ...GAME_OPTIONS } as never);
      const search = game.searchRoute.bind(game);
      game.searchRoute = (from, to, options) => {
        this.resumedAfter.push(options?.resumeFrom?.choices.length);
        return search(from, to, options);
      };
      game.setPlayedChoices(this.played);
      this.game = game;
    } else {
      this.game.updateProgram(program);
    }
    this.game.setStartFrom(program.startFrom!);
    searchRouteTo(
      this.game,
      this.game.startAddress!,
      new RouteSearchLog(),
      {},
    );
  }

  edit(find: string, replace: string) {
    const offset = this.text.indexOf(find);
    expect(offset, `"${find}" is in the text`).toBeGreaterThanOrEqual(0);
    const at = (end: number) => {
      const before = this.text.slice(0, end).split("\n");
      return { line: before.length - 1, character: before.at(-1)!.length };
    };
    this.version += 1;
    this.compiler.updateDocument({
      textDocument: { uri: URI, version: this.version },
      contentChanges: [
        {
          range: { start: at(offset), end: at(offset + find.length) },
          text: replace,
        },
      ],
    });
    this.text =
      this.text.slice(0, offset) +
      replace +
      this.text.slice(offset + find.length);
  }

  compile(text = "Target.") {
    const line = this.text.split("\n").findIndex((l) => l.includes(text));
    this.resumedAfter.length = 0;
    this.compiler.compile({
      textDocument: { uri: URI },
      startFrom: { file: URI, line },
    });
    const game = this.game!;
    return {
      simulation: game.simulation,
      steps: game.plannedRoute!.steps.length,
      choices: game
        .previewRouteOf(game.plannedRoute!)
        .decisions.map((d) => [d.kind, d.text, d.playedNotFollowed]),
    };
  }
}

const afterEdit = (
  played: RoutePin[],
  find: string,
  replace: string,
  before = SOURCE,
) => {
  const session = new Session(played, before);
  const first = session.compile().choices;
  session.edit(find, replace);
  const resumed = session.compile();
  const searches = [...session.resumedAfter];
  const fresh = new Session(played, session.text).compile();
  return { first, resumed, fresh, searches };
};

describe("a resumed search and the choices last played", () => {
  test("keeps a route that took every played choice, up to the edit", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [RUN, LEAVE],
      "One more beat.",
      "One more beat.\n  Another beat.",
    );
    const followed = [
      ["played", "Run.", undefined],
      ["played", "Leave.", undefined],
    ];
    expect(first).toEqual(followed);
    expect(searches).toEqual([2]);
    expect(resumed.simulation).toBe("success");
    expect(resumed.choices).toEqual(followed);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("searches again from the first menu where a played choice was left, and takes it once an edit lets it through", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [RUN, LEAVE],
      "if gone then",
      "if barred then",
      SOURCE.replace("if barred then", "if gone then"),
    );
    expect(first).toEqual([
      ["played", "Run.", undefined],
      ["auto", "Stay.", "route"],
    ]);
    expect(searches).toEqual([1]);
    expect(resumed.simulation).toBe("success");
    expect(resumed.choices).toEqual([
      ["played", "Run.", undefined],
      ["played", "Leave.", undefined],
    ]);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("searches from the top where an edit leaves a kept played choice reaching the line only by forcing a condition", () => {
    const { first, resumed, fresh, searches } = afterEdit(
      [RUN, LEAVE],
      "if barred then",
      "if gone then",
    );
    expect(first).toEqual([
      ["played", "Run.", undefined],
      ["played", "Leave.", undefined],
    ]);
    expect(searches).toEqual([2, undefined]);
    expect(resumed.simulation).toBe("success");
    expect(resumed.choices).toEqual([
      ["played", "Run.", undefined],
      ["auto", "Stay.", "route"],
    ]);
    expect(resumed).toEqual(fresh);
  }, 120_000);

  test("searches again when the played choices change and the script does not", () => {
    const session = new Session([RUN]);
    expect(session.compile().choices).toEqual([
      ["played", "Run.", undefined],
      ["auto", "Stay.", undefined],
    ]);
    session.game!.setPlayedChoices([LEAVE]);
    expect(session.compile().choices).toEqual([
      ["auto", "Walk.", undefined],
      ["played", "Leave.", undefined],
    ]);
    expect(session.resumedAfter).toEqual([undefined]);
    session.compile();
    expect(session.resumedAfter).toEqual([]);
  }, 120_000);
});
