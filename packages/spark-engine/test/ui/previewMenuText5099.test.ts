import { describe, expect, test } from "vitest";
import { drawnElements } from "./harness/drawnElements";
import { coordinator, finishThenPress, tick } from "./harness/reactiveDrivers";
import { settle, storyWays, type Harness } from "./harness/storyWays";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

const PICTURES = ["happy", "calm", "sky"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const { started, playTo, previewed } = storyWays({ assets: PICTURES as never });

const story = (lines: string, head = "") => `${head}
define character.mia {
  name = "MIA"
}

scene start
  First.
${lines
  .split("\n")
  .map((line) => `  ${line}`)
  .join("\n")}
  choose
    * Left
      Went left.
    * Right
      Went right.
  end
end
`;

const CUSTOM = `layout scene_ui {
  column {
    content.own #kind=dialogue #clear { text }
    content.note #clear { text }
  }
}
`;

const CUSTOM_MENU = `override layout choices {
  column {
    content.own #kind=title #clear { text }
    choice { text }
    choice { text }
  }
}
`;

const NUMBERED = `layout hud {
  left { box #clear { image } }
  right { box #clear { image } }
}
`;

const HELD_BY_LAYOUT = `[[open scene_ui]]
MIA: hello`;

const CASES = [
  { name: "a dialogue line with its speaker", lines: "MIA: hello", kept: { speakername: ["MIA"], dialogue: ["hello"] } },
  { name: "an action line after a dialogue line", lines: "MIA: hello\nIt rains.", kept: { dialogue: [], action: ["It rains."] } },
  { name: "a line with a portrait", lines: "MIA: [[show portrait happy]] hello", kept: { dialogue: ["hello"], portrait: ["happy"] } },
  { name: "a line after one with a portrait", lines: "MIA: [[show portrait happy]] hello\nMIA: again", kept: { dialogue: ["again"], portrait: [] } },
  { name: "a line in a layout of the story's own", lines: HELD_BY_LAYOUT, head: CUSTOM, kept: { dialogue: ["hello"] } },
  { name: "a line beside a menu layout that holds a title", lines: "^: Chapter\nMIA: hello", head: CUSTOM_MENU, kept: { dialogue: ["hello"] } },
  { name: "a title, with a menu layout that takes titles", lines: "^: Chapter", head: CUSTOM_MENU, kept: { title: ["Chapter"] } },
  { name: "a line before a write with the menu", lines: "MIA: hello\n(write note Look.)", head: CUSTOM, kept: { dialogue: ["hello"] } },
  { name: "a line and a picture shown with the menu", lines: "MIA: [[show portrait happy]] hello\n[[show backdrop sky]]", kept: { dialogue: ["hello"], backdrop: ["sky"] } },
  { name: "a line with a picture shown by number", lines: "[[open hud]]\nMIA: [[show box#1 happy]] hello", head: NUMBERED, kept: { dialogue: ["hello"], box: ["happy"] } },
  { name: "a picture shown by number, and another of its name shown with the menu", lines: "[[open hud]]\nMIA: [[show box#1 happy]] hello\n[[show box#0 sky]]", head: NUMBERED, kept: { dialogue: ["hello"], box: ["sky", "happy"] } },
];

const TARGETS = ["speakername", "speakerparen", "dialogue", "action", "title", "choice", "portrait", "backdrop", "box"];

const screen = (h: Harness) => {
  const drawn = drawnElements(h);
  return Object.fromEntries(TARGETS.map((target) => [target, drawn(target).filter(Boolean)]));
};

const records = (h: Harness) => {
  const { text, textWritten, textCleared, image, pictureCleared } = h.game.module.ui.state;
  return { text, textWritten, textCleared, image, pictureCleared };
};

const atMenu = (h: Harness): boolean => (coordinator(h)?._instructions?.choices?.length ?? 0) > 0;

async function onToMenu(h: Harness) {
  for (let beat = 0; beat < 12 && !atMenu(h); beat += 1) {
    await finishThenPress(h);
    await settle(h);
  }
  expect(atMenu(h)).toBe(true);
  return h;
}

const playedToMenu = async (source: string) => onToMenu(await started(source));

const rowOf = (source: string, line: string): number =>
  source.split("\n").findIndex((text) => text.trim().startsWith(line));

async function routed(source: string, line: string, row = rowOf(source, line)) {
  const h = createHarness(source, row, { autoOpenAll: false, reactive: true, connect: false, assets: PICTURES as never });
  h.game.setStartFrom({ file: MAIN_URI, line: row });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await flushMicrotasks(10);
  return h;
}

describe("a stopped preview at a menu keeps what play keeps beside it (I-5099)", () => {
  test.each(CASES)("$name", async ({ lines, head, kept }) => {
    const source = story(lines, head);
    const play = await playedToMenu(source);
    expect(screen(play)).toMatchObject(kept);
    const preview = await previewed(source, "choose");
    await settle(preview);
    expect(screen(preview)).toEqual(screen(play));
    expect(records(preview)).toEqual(records(play));
  }, 60_000);

  test("the options of a longer menu before it stay gone", async () => {
    const source = story(`choose
  * One
    Went one.
  * Two
    Went two.
  * Three
    Went three.
end
MIA: hello`);
    const play = await playedToMenu(source);
    play.game.chosePathToContinue(0);
    await settle(play);
    await onToMenu(await playTo(play, "hello"));
    const row = source.split("\n").findLastIndex((text) => text.trim() === "choose");
    const preview = await routed(source, "choose", row);
    await preview.preview(row);
    await flushMicrotasks(30);
    expect(screen(preview)).toMatchObject({ dialogue: ["hello"], choice: ["Left", "Right"] });
    expect(screen(preview)).toEqual(screen(play));
    expect(records(preview)).toEqual(records(play));
  }, 60_000);

  test("a redraw that keeps the screen standing keeps it", async () => {
    const source = story("MIA: [[show portrait happy]] hello");
    const row = rowOf(source, "choose");
    const play = screen(await playedToMenu(source));
    const h = await routed(source, "choose");
    const checkpoint = h.game.checkpointJson(h.game.newestCheckpoint())!;
    await h.preview(row);
    await flushMicrotasks(30);
    expect(h.game.load(checkpoint)).toBe(true);
    h.game.markPreviewing(h.game.previewAddress);
    h.game.connect = (send) => h.game.redisplay(send);
    await h.reconnect();
    await h.preview(row);
    await flushMicrotasks(30);
    expect(screen(h)).toEqual(play);
  }, 60_000);

  test.each(["connects again", "redraws the beat"])("Replay beat at the menu, where the screen %s, ends on what play shows", async (way) => {
    const source = story("MIA: [[show portrait happy]] hello");
    const row = rowOf(source, "choose");
    const play = await playedToMenu(source);
    const h = await routed(source, "choose");
    const checkpoint = h.game.checkpointJson(h.game.newestCheckpoint())!;
    await h.preview(row);
    await flushMicrotasks(30);
    expect(h.game.load(checkpoint)).toBe(true);
    h.game.markPreviewing(h.game.previewAddress);
    if (way === "redraws the beat") {
      h.game.connect = (send) => h.game.redisplay(send);
    }
    await h.reconnect();
    await h.game.preview(MAIN_URI, row, undefined, undefined, { playId: 1 });
    await settle(h);
    for (let i = 0; i < 40 && h.game.playingBeat; i += 1) {
      await tick(h, 100);
    }
    await settle(h);
    expect(h.game.playingBeat).toBe(false);
    expect(screen(h)).toEqual(screen(play));
    expect(records(h)).toEqual(records(play));
  }, 60_000);

  describe("with no route to the menu, nothing of an earlier preview comes back", () => {
    const OTHER = `
scene other
  choose
    * Up
      Went up.
  end
end
`;
    const SOURCE = `${story("MIA: [[show portrait happy]] hello")}${OTHER}`;
    const ROW = SOURCE.split("\n").findLastIndex((text) => text.trim() === "choose");
    const ALONE = { speakername: [], dialogue: [], portrait: [], choice: ["Up"] };

    async function unrouted() {
      const h = await previewed(SOURCE, "[[show portrait happy]] hello");
      expect(screen(h)).toMatchObject({ dialogue: ["hello"], portrait: ["happy"] });
      h.game.setStartFrom({ file: MAIN_URI, line: ROW });
      h.game.simulation = "fail";
      await h.reconnect();
      return h;
    }

    test("in a preview", async () => {
      const h = await unrouted();
      await h.preview(ROW);
      await flushMicrotasks(30);
      expect(screen(h)).toMatchObject(ALONE);
    }, 60_000);

    test("in a run started there", async () => {
      const h = await unrouted();
      h.game.context.system.previewing = undefined;
      h.game.start();
      await settle(h);
      expect(atMenu(h)).toBe(true);
      expect(screen(h)).toMatchObject(ALONE);
    }, 60_000);
  });

  test("a run started at the menu keeps it, and a later menu keeps its own line", async () => {
    const source = story("MIA: hello").replace(
      "      Went left.\n",
      "      MIA: gone\n      choose\n        * Up\n          Went up.\n      end\n",
    );
    const h = await routed(source, "choose");
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    expect(atMenu(h)).toBe(true);
    expect(screen(h)).toMatchObject({ speakername: ["MIA"], dialogue: ["hello"] });
    h.game.chosePathToContinue(0);
    await settle(h);
    await onToMenu(await playTo(h, "gone"));
    expect(screen(h)).toMatchObject({ speakername: ["MIA"], dialogue: ["gone"] });
  }, 60_000);

  test("a line after a run started at another line does not bring back what stood before it", async () => {
    const source = story("MIA: hello\nIt rains.");
    const h = await routed(source, "It rains.");
    h.game.context.system.previewing = undefined;
    h.game.start();
    await settle(h);
    await onToMenu(h);
    expect(screen(h)).toMatchObject({ speakername: [], dialogue: [], action: ["It rains."] });
  }, 60_000);
});
