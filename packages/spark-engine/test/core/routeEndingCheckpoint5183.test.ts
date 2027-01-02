import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { Game } from "../../src/game/core/classes/Game";
import { requireChunks } from "../harness/compileProgram";
import { gameUnderTest } from "../harness/gameUnderTest";

const URI = "inmemory:///main.sd";

const compile = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory: true,
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return requireChunks(compiler.compile({ textDocument: { uri: URI } } as never).program);
};

const DEFINES = [
  ...["hero", "villain"].flatMap((name) => [`define image.${name} {`, `  src = "https://example.com/${name}.png"`, "}", ""]),
  "layout banner {",
  "  text #note",
  "}",
  "",
  "layout notice {",
  "  if true then",
  "    text #line",
  "  end",
  "}",
  "",
  "layout hud {",
  "  text #label",
  "}",
  "",
];

const scene = (...lines: string[]) =>
  [...DEFINES, "scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");

const gameOf = (program: any, mode?: "textstream") => {
  const game = gameUnderTest({
    program,
    setTimeout: ((fn: Function, _ms?: number, ...a: any[]) => {
      fn(...a);
      return 0;
    }) as any,
  } as any) as any;
  if (mode) {
    game.setStartingDisplayMode(mode);
  }
  return game;
};

const gameFor = (text: string, mode?: "textstream") => {
  const program = compile(text) as any;
  return { game: gameOf(program, mode), program };
};

const lineOf = (text: string, at: string) => text.split("\n").findLastIndex((l) => l.trim() === at);

const routeTo = ({ game, program }: ReturnType<typeof gameFor>, line: number) => {
  game.setStartFrom({ file: URI, line }, "last");
  const to = game.startAddress as number;
  const route = Game.planRoute(game.vm, program.chunks, game.routeStartOf(to), to);
  expect(route).toBeTruthy();
  const saved = JSON.parse(game.patchAndSimulateRoute(route!)!);
  expect(game.simulation).toBe("success");
  const { hold, ...beat } = game.module.interpreter.nextBeat;
  return { beat, ui: saved.modules.ui, audio: saved.modules.audio, ending: game.routeTargetEnding };
};

const presented = async (program: any, saved: string, line: number, mode?: "textstream") => {
  const viewer = gameOf(program, mode);
  expect(viewer.load(saved)).toBe(true);
  await viewer.preview(URI, line);
  return {
    ui: structuredClone(viewer.module.ui.state),
    branches: branchesOf(JSON.parse(saved).modules.ui.replayedBranches),
  };
};

const branchesOf = (replayed: any) =>
  Object.entries(replayed?.showings ?? {}).map(([showing, branches]) => [
    showing,
    (branches as any[]).map((branch) => branch?.chosen),
  ]);

const shownAt = async (text: string, at: string, mode?: "textstream") => {
  const route = gameFor(text, mode);
  const line = lineOf(text, at);
  routeTo(route, line);
  const { game, program } = route;
  return presented(program, game.checkpointJson(game.newestCheckpoint()), line, mode);
};

const wordsOf = (held: any) =>
  held.entries.map((entry: any) => Object.values(entry.text ?? {}).flat().map((event: any) => event.text).join(""));

const SETUP = ["[[show portrait villain]]", "Setup."];

const CASES: [string, string, string, string][] = [
  ["a show before fin", scene(...SETUP, "[[show portrait hero]]", "One.", "fin"), "One.", "fin"],
  ["a show before -> END", scene(...SETUP, "[[show portrait hero]]", "One.", "-> END"), "One.", "-> END"],
  ["a hide", scene(...SETUP, "[[hide portrait]]", "One.", "fin"), "One.", "fin"],
  [
    "several shows",
    scene(...SETUP, "[[show portrait hero]]", "[[show backdrop villain]]", "[[show portrait villain]]", "One.", "fin"),
    "One.",
    "fin",
  ],
  ["the story's first beat", scene("[[show portrait hero]]", "One.", "fin"), "One.", "fin"],
  ["a layout the beat opens", scene("[[open hud]]", "Setup.", "[[open banner]]", "One.", "fin"), "One.", "fin"],
  ["a layout the beat closes", scene("[[open hud]]", "Setup.", "[[close hud]]", "One.", "fin"), "One.", "fin"],
  [
    "a layout the beat opens beside a picture",
    scene(...SETUP, "[[open banner]]", "[[show portrait hero]]", "One.", "fin"),
    "One.",
    "fin",
  ],
  ["a layout opened two lines above the beat", scene("Setup.", "[[open banner]]", "", "One.", "fin"), "One.", "fin"],
  ["a layout with a branch the beat opens", scene("Setup.", "[[open notice]]", "One.", "fin"), "One.", "fin"],
  ["the text of another box", scene("banner: First.", "Setup.", "banner: Second.", "One.", "fin"), "One.", "fin"],
  [
    "an ending reached through a divert",
    scene(...SETUP, "[[show portrait hero]]", "One.", "-> start.last", "branch last", "  fin", "end"),
    "One.",
    "fin",
  ],
  [
    "a beat inside an option",
    scene(...SETUP, "choose", "  * [Go]", "    [[show portrait hero]]", "    One.", "    fin", "end"),
    "One.",
    "fin",
  ],
  ["code between the beat and the ending", scene("& local n = 1", ...SETUP, "[[show portrait hero]]", "One.", "& n = 2", "fin"), "One.", "fin"],
];

describe("the route to the line that ends a story keeps the screen from before the beat it shows (#5183)", () => {
  test.each(CASES)("%s", (_name, text, beat, ending) => {
    const own = routeTo(gameFor(text), lineOf(text, beat));
    const last = routeTo(gameFor(text), lineOf(text, ending));
    expect(last.beat).toEqual(own.beat);
    expect(last.ui).toEqual(own.ui);
    expect(last.audio).toEqual(own.audio);
  });

  test("again on a route resumed from the one before it", () => {
    const [, text, beat, ending] = CASES[0]!;
    const own = routeTo(gameFor(text), lineOf(text, beat));
    const moving = gameFor(text);
    for (const at of [beat, ending, ending, beat, ending]) {
      const there = routeTo(moving, lineOf(text, at));
      expect(there.beat).toEqual(own.beat);
      expect(there.ui).toEqual(own.ui);
    }
  });
});

const CHARACTERS = ["mia", "sam"].flatMap((name) => [
  `define character.${name} {`,
  `  name = "${name.toUpperCase()}"`,
  "}",
  `define image.${name}_face {`,
  `  src = "https://example.com/${name}.png"`,
  "}",
]);

const streamOf = (props = "", line = "") => [
  "layout talk {",
  `  stream${props} {`,
  `    template.line #kind=dialogue${line} {`,
  "      text",
  "    }",
  "  }",
  "}",
];

const CAST = ["replace layout stage {", "  cast {", "    template.actor {", "      portrait #clear { image }", "    }", "  }", "}"];

const BRANCH = [
  "layout scene_ui {",
  "  column {",
  "    if flag then",
  "      content.own #kind=dialogue { text }",
  "    end",
  "    content.said #kind=action { text }",
  "  }",
  "}",
];

const staged = (head: string[], ...lines: string[]) =>
  [...CHARACTERS, ...head, "scene start", ...lines.map((line) => `  ${line}`), "end", ""].join("\n");

describe("the line that ends a story shows the screen its beat's own line shows (#5183)", () => {
  test("a page keeps the lines above the beat", async () => {
    const text = scene("Setup.", "One.", "fin");
    const own = await shownAt(text, "One.", "textstream");
    expect(own.ui.page.entries).toHaveLength(2);
    expect(await shownAt(text, "fin", "textstream")).toEqual(own);
  });

  test.each([
    ["", streamOf()],
    [" that advances by itself", streamOf(" #advance=auto")],
    [" that adds a line when it ends", streamOf("", " #add=after")],
  ])("a stream%s keeps the lines above the beat", async (_name, stream) => {
    const text = staged(stream, "[[open talk]]", "MIA: First.", "SAM: Second.", "fin");
    const own = await shownAt(text, "SAM: Second.");
    expect(wordsOf(Object.values(own.ui.streams)[0])[0]).toBe("First.MIA");
    const ending = await shownAt(text, "fin");
    for (const { ui } of [own, ending]) {
      Object.values(ui.streamRuns).forEach((run: any) => delete run.ends);
    }
    expect(ending).toEqual(own);
  });

  test("a cast shows the beat's speaker", async () => {
    const text = staged(
      CAST,
      "[[show portrait mia_face]]",
      "MIA: First.",
      "[[show portrait sam_face]]",
      "SAM: Second.",
      "fin",
    );
    const own = await shownAt(text, "SAM: Second.");
    expect((Object.values(own.ui.casts)[0] as any).entries.map((entry: any) => entry.speaker)).toEqual(["sam_face"]);
    expect(await shownAt(text, "fin")).toEqual(own);
  });

  test("a page keeps the lines above the beat on a route resumed from its last checkpoint", async () => {
    const text = scene("Setup.", "One.", "& local x = 1", "fin");
    const own = await shownAt(text, "One.", "textstream");
    const { game, program } = gameFor(text, "textstream");
    const line = lineOf(text, "& local x = 1");
    routeTo({ game, program }, line);
    const resumed = game.resumePlannedRoute(game.plannedRoute.steps.length - 1, game.checkpoints.length - 1);
    expect(await presented(program, resumed, line, "textstream")).toEqual(own);
  });

  test.each([
    ["opened on the line above, with the branch on", true, ["Setup.", "[[open scene_ui]]"]],
    ["opened on the line above, with the branch off", false, ["Setup.", "[[open scene_ui]]"]],
    ["opened earlier, with the branch on", true, ["[[open scene_ui]]", "Setup."]],
    ["opened earlier, with the branch off", false, ["[[open scene_ui]]", "Setup."]],
  ])("a layout %s, keeps it when the value changes after the beat", async (_name, on, above) => {
    const text = staged([`store flag = ${on}`, ...BRANCH], ...above, "MIA: hello", `& flag = ${!on}`, "fin");
    const own = await shownAt(text, "MIA: hello");
    expect(own.branches).toEqual([["scene_ui", [on ? 0 : -1]]]);
    expect(await shownAt(text, "fin")).toEqual(own);
  });
});
