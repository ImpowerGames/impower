import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import type { Clock } from "../../src/game/core/classes/Clock";
import { startingLayouts } from "../../src/game/core/classes/presenters/textLayouts";
import type { StartingDisplayMode } from "../../src/game/core/classes/messages/SetStartingDisplayModeMessage";
import type { PageEntry } from "../../src/game/modules/ui/types/PageState";
import { beatText, choiceTexts, choicesOf } from "@impower/sparkdown/test/vmReads";
import { gameUnderTest } from "../harness/gameUnderTest";

const MAIN = "file:///local/main.sd";

const HUD = `layout hud {
  stat #clear {
    text
  }
}
`;

const WITH_HUD = `define config.ui {
  layouts_initial = { "textbox", "hud" }
}
`;

const STORY = `define character.MARA {
  name = "MARA"
}

scene subway
  The train rattles on.
  MARA: Did you hear that?
  MARA: Something is wrong.
  choose
    + [Run.]
      You run.
    + [Wait.]
      You wait.
  end
  Cold air.
end
`;

const WITH_BOTH = `define config.ui {
  layouts_initial = { "textbox", "textstream" }
}
`;

const LOOP = `scene start
  First.
  for i = 1, 3 do
    Echo.
  end
  Done.
end
`;

const OPENS_PAGE = `scene subway
  The train rattles on.
  [[open textstream]]
  Now it reads as a page.
  Still a page.
end
`;

function compile(source: string): SparkProgram {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [
      {
        uri: MAIN,
        type: "script",
        name: "main",
        ext: "sd",
        text: source,
        version: 1,
        languageId: "sparkdown",
      },
    ] as never,
    seedBuiltinsIntoStory: true,
  });
  return compiler.compile({ textDocument: { uri: MAIN } })
    .program as SparkProgram;
}

function play(source: string, startingDisplayMode?: StartingDisplayMode) {
  const game = gameUnderTest({
    now: () => 0,
    setTimeout: (() => 0) as never,
    resolve: (path: string) => path,
    fetch: async () => "",
    log: () => {},
    program: compile(source),
    startingDisplayMode,
  } as never);
  const text = () => beatText(game.vm).trim();
  const page = () => game.module.ui.page.entries as PageEntry[];
  const open = () => game.module.ui.openedLayoutsAfter([]);
  const textbox = () =>
    game.module.ui.screensClosedAfter([]).includes("textbox") ? "closed" : "open";
  const tapTo = (shown: string) => {
    for (let i = 0; i < 12 && text() !== shown; i += 1) {
      game.clickedToContinue();
    }
    expect(text()).toBe(shown);
  };
  return { game, text, page, open, textbox, tapTo };
}

const words = (entry: PageEntry | undefined) =>
  (entry?.text ?? []).map((event) => event.text).join("");

describe("the starting display mode chooses the text layout a game opens with (#1992)", () => {
  test("Interactive Fiction puts textstream in place of textbox and leaves every other initial layout alone", () => {
    expect(startingLayouts(["textbox", "hud"], "textstream")).toEqual([
      "textstream",
      "hud",
    ]);
    expect(startingLayouts(["hud", "textbox"], "textstream")).toEqual([
      "hud",
      "textstream",
    ]);
    expect(startingLayouts(["textbox", "textstream"], "textstream")).toEqual([
      "textstream",
    ]);
    expect(startingLayouts(["textbox", "hud"], "textbox")).toEqual([
      "textbox",
      "hud",
    ]);
    expect(startingLayouts(["textstream"], "textbox")).toEqual(["textstream"]);
  });

  test("a game started in Visual Novel opens textbox, as the story configures", () => {
    const h = play(`${WITH_HUD}\n${HUD}\n${STORY}`);
    h.game.start();
    expect(h.open()).toEqual(["main", "hud"]);
    expect(h.textbox()).toBe("open");
    expect(h.page()).toEqual([]);
  });

  test("a game started in Interactive Fiction opens textstream and the other initial layouts, and writes each beat to the page", () => {
    const h = play(`${WITH_HUD}\n${HUD}\n${STORY}`, "textstream");
    h.game.start();
    expect(h.open()).toEqual(["main", "textstream", "hud"]);
    expect(h.textbox()).toBe("closed");
    h.tapTo("Did you hear that?");
    expect(h.page().map(words)).toEqual([
      "The train rattles on.",
      "Did you hear that?",
    ]);
  });

  test("`layouts_initial` naming textstream starts the run on the text page (I-3860)", () => {
    const h = play(`define config.ui {
  layouts_initial = { "textstream" }
}

${STORY}`);
    h.game.start();
    expect(h.open()).toEqual(["main", "textstream"]);
    expect(h.textbox()).toBe("closed");
    h.tapTo("Did you hear that?");
    expect(h.page().map(words)).toEqual([
      "The train rattles on.",
      "Did you hear that?",
    ]);
  });

  test("in Visual Novel, a script that opens textstream still switches to the page", () => {
    const h = play(OPENS_PAGE);
    h.game.start();
    expect(h.open()).toEqual(["main"]);
    expect(h.textbox()).toBe("open");
    h.tapTo("Now it reads as a page.");
    expect(h.open()).toEqual(["main", "textstream"]);
    expect(h.page().map(words)).toEqual(["Now it reads as a page."]);
  });

  test("switching mid-run closes one layout, opens the other and keeps the run on the same beat", () => {
    const h = play(STORY);
    h.game.start();
    h.tapTo("Did you hear that?");
    const checkpoints = h.game.checkpoints.length;

    h.game.setStartingDisplayMode("textstream");
    expect(h.open()).toEqual(["main", "textstream"]);
    expect(h.textbox()).toBe("closed");
    expect(h.text()).toBe("Did you hear that?");
    expect(h.game.checkpoints.length).toBe(checkpoints);
    expect(h.page().map(words)).toEqual(["Did you hear that?"]);

    h.tapTo("Something is wrong.");
    expect(h.page().map(words)).toEqual([
      "Did you hear that?",
      "Something is wrong.",
    ]);

    h.game.setStartingDisplayMode("textbox");
    expect(h.open()).toEqual(["main", "dialogue"]);
    expect(h.textbox()).toBe("open");
    expect(h.text()).toBe("Something is wrong.");
    h.game.clickedToContinue();
    (h.game as any)._coordinator?.onUpdate({ deltaMS: 0 } as Clock);
    expect(choiceTexts(h.game.vm)).toEqual([
      "Run.",
      "Wait.",
    ]);
  });

  test("Skip back across a mid-run switch keeps the chosen mode on screen", async () => {
    const h = play(STORY);
    h.game.start();
    h.tapTo("Did you hear that?");
    h.game.setStartingDisplayMode("textstream");
    h.tapTo("Something is wrong.");
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    expect(h.text()).toBe("Did you hear that?");
    expect(h.open()).toEqual(["main", "textstream"]);
    expect(h.page().map(words).at(-1)).toBe("Did you hear that?");

    h.game.setStartingDisplayMode("textbox");
    h.tapTo("Something is wrong.");
    const again = await h.game.rollBack("beat");
    expect(again.moved).toBe(true);
    expect(h.open()).toEqual(["main", "dialogue"]);
    expect(h.textbox()).toBe("open");
  });

  test("returning to Interactive Fiction after Visual Novel beats keeps every page entry", () => {
    const h = play(STORY, "textstream");
    h.game.start();
    h.tapTo("Did you hear that?");
    expect(h.page().map(words)).toEqual([
      "The train rattles on.",
      "Did you hear that?",
    ]);
    h.game.setStartingDisplayMode("textbox");
    h.tapTo("Something is wrong.");
    h.game.setStartingDisplayMode("textstream");
    expect(h.page().map(words)).toEqual([
      "The train rattles on.",
      "Did you hear that?",
      "Something is wrong.",
    ]);
    h.game.setStartingDisplayMode("textbox");
    h.game.setStartingDisplayMode("textstream");
    expect(h.page().map(words)).toEqual([
      "The train rattles on.",
      "Did you hear that?",
      "Something is wrong.",
    ]);
  });

  test("a page a script opened in Visual Novel follows the menu: kept on a switch to Interactive Fiction, closed on a switch back", () => {
    const h = play(OPENS_PAGE);
    h.game.start();
    h.tapTo("Now it reads as a page.");
    expect(h.open()).toEqual(["main", "textstream"]);
    expect(h.textbox()).toBe("open");

    h.game.setStartingDisplayMode("textstream");
    expect(h.open()).toEqual(["main", "textstream"]);
    expect(h.textbox()).toBe("closed");
    expect(h.text()).toBe("Now it reads as a page.");

    h.game.setStartingDisplayMode("textbox");
    expect(h.open()).toEqual(["main", "action"]);
    expect(h.textbox()).toBe("open");
    expect(h.text()).toBe("Now it reads as a page.");
  });

  test("a line played again in Visual Novel is a new page entry when Interactive Fiction returns", () => {
    const h = play(LOOP, "textstream");
    h.game.start();
    h.tapTo("Echo.");
    expect(h.page().map(words)).toEqual(["First.", "Echo."]);
    const checkpoints = h.game.checkpoints.length;
    h.game.setStartingDisplayMode("textbox");
    h.game.clickedToContinue();
    expect(h.game.checkpoints.length).toBeGreaterThan(checkpoints);
    expect(h.text()).toBe("Echo.");
    h.game.setStartingDisplayMode("textstream");
    expect(h.page().map(words)).toEqual(["First.", "Echo.", "Echo."]);
  });

  test("after a save resumed in Visual Novel, a line played again is a new page entry", () => {
    const h = play(LOOP, "textstream");
    h.game.start();
    h.tapTo("Echo.");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();

    const resumed = play(LOOP, "textbox");
    expect(resumed.game.loadToResume(saved!.data)).toBe(true);
    resumed.game.start();
    expect(resumed.text()).toBe("Echo.");
    resumed.game.clickedToContinue();
    expect(resumed.text()).toBe("Echo.");
    resumed.game.setStartingDisplayMode("textstream");
    expect(resumed.page().map(words)).toEqual(["First.", "Echo.", "Echo."]);
  });

  test("a save written before the page counted beats resumes with one entry for its line, in either mode", () => {
    const h = play(LOOP, "textstream");
    h.game.start();
    h.tapTo("Echo.");
    const data = JSON.parse(h.game.saveHere()!.data);
    delete data.modules.ui.page.shown;
    delete data.modules.ui.page.beat;
    const legacy = JSON.stringify(data);
    for (const mode of ["textbox", "textstream"] as const) {
      const resumed = play(LOOP, mode);
      expect(resumed.game.loadToResume(legacy)).toBe(true);
      resumed.game.start();
      resumed.game.setStartingDisplayMode("textstream");
      expect(resumed.page().map(words)).toEqual(["First.", "Echo."]);
      resumed.game.setStartingDisplayMode("textbox");
      resumed.game.clickedToContinue();
      resumed.game.setStartingDisplayMode("textstream");
      expect(resumed.page().map(words)).toEqual(["First.", "Echo.", "Echo."]);
    }
  });

  test("a save written before the page counted beats, at an open choice, resumes with one options entry", () => {
    const h = play(STORY, "textstream");
    h.game.start();
    for (let i = 0; i < 8 && choicesOf(h.game.vm).length === 0; i += 1) {
      h.game.clickedToContinue();
    }
    const before = h.page().length;
    const data = JSON.parse(h.game.saveHere()!.data);
    delete data.modules.ui.page.shown;
    delete data.modules.ui.page.beat;
    const resumed = play(STORY, "textstream");
    expect(resumed.game.loadToResume(JSON.stringify(data))).toBe(true);
    resumed.game.start();
    expect(resumed.page()).toHaveLength(before);
    expect(resumed.page().at(-1)?.kind).toBe("options");
  });

  test("a save resumed in Visual Novel and switched at once keeps one entry for its line", () => {
    const h = play(LOOP, "textstream");
    h.game.start();
    h.tapTo("Echo.");
    const saved = h.game.saveHere();
    const resumed = play(LOOP, "textbox");
    expect(resumed.game.loadToResume(saved!.data)).toBe(true);
    resumed.game.start();
    resumed.game.setStartingDisplayMode("textstream");
    expect(resumed.page().map(words)).toEqual(["First.", "Echo."]);
  });

  test("after Skip back to a Visual Novel beat, a line played again is a new page entry", async () => {
    const h = play(LOOP, "textstream");
    h.game.start();
    h.tapTo("Echo.");
    h.game.setStartingDisplayMode("textbox");
    h.game.clickedToContinue();
    h.game.clickedToContinue();
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    const forward = await h.game.rollForward("beat");
    expect(forward.moved).toBe(true);
    expect(h.text()).toBe("Echo.");
    h.game.setStartingDisplayMode("textstream");
    expect(h.page().map(words)).toEqual(["First.", "Echo.", "Echo."]);
  });

  test("a switch that only has to open a layout opens it", () => {
    const h = play(`${WITH_BOTH}\n${STORY}`, "textstream");
    h.game.start();
    h.tapTo("Did you hear that?");
    expect(h.open()).toEqual(["main", "textstream"]);
    expect(h.textbox()).toBe("closed");
    h.game.setStartingDisplayMode("textbox");
    expect(h.open()).toEqual(["main", "textstream"]);
    expect(h.textbox()).toBe("open");
    h.game.setStartingDisplayMode("textstream");
    expect(h.open()).toEqual(["main", "textstream"]);
    expect(h.textbox()).toBe("closed");
  });

  test("Skip back in Visual Novel keeps the page a script opened", async () => {
    const h = play(OPENS_PAGE);
    h.game.start();
    h.tapTo("Still a page.");
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    expect(h.text()).toBe("Now it reads as a page.");
    expect(h.open()).toContain("textstream");
  });

  test("a save made in Visual Novel resumes on the page in Interactive Fiction", () => {
    const h = play(STORY);
    h.game.start();
    h.tapTo("Did you hear that?");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    const resumed = play(STORY, "textstream");
    expect(resumed.game.loadToResume(saved!.data)).toBe(true);
    resumed.game.start();
    expect(resumed.text()).toBe("Did you hear that?");
    expect(resumed.open()).toEqual(["main", "textstream"]);
  });

  test("the mode chosen mid-run is the one the next game starts in", () => {
    const h = play(STORY);
    h.game.start();
    h.game.setStartingDisplayMode("textstream");
    expect(h.game.startingDisplayMode).toBe("textstream");
    h.game.reset();
    h.game.start();
    expect(h.open()).toEqual(["main", "textstream"]);
  });

  test("a game that has not opened its layouts yet only records the mode", () => {
    const h = play(STORY);
    h.game.setStartingDisplayMode("textstream");
    expect(h.game.module.ui.initialLayoutsOpened).toBe(false);
    h.game.start();
    expect(h.open()).toEqual(["main", "textstream"]);
  });
});
