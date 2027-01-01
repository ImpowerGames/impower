import { describe, expect, test } from "vitest";
import { drawnElements } from "./harness/drawnElements";
import { coordinator, finishThenPress } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { settle, storyWays, type Harness } from "./harness/storyWays";

const { started, played, previewed } = storyWays();

const ON = "store flag = true";
const OFF = "store flag = false";

const FOR = (kind: string) => `for row in {1} do
      content.own #kind=${kind} { text }
    end`;

const IF = `if flag then
      content.own #kind=dialogue { text }
    end`;

const TEMPLATE = `stream.thread {
      template.bubble {
        if flag then
          content.own #kind=dialogue { text }
        end
      }
    }`;

const story = (body: string, lines: string, head = "") => `${head}

define character.mia {
  name = "MIA"
}

component frame(shown) {
  if shown then
    content.own #kind=dialogue { text }
  end
}

layout scene_ui {
  column {
    ${body}
    content.said #kind=action { text }
  }
}

scene start
  [[open scene_ui]]
${lines
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
  choose
    * Left
      Went left.
    * Right
      Went right.
  end
end
`;

const openLayouts = (h: Harness): string[] => (h.game.module.ui.state.layout ?? []).map(({ path }) => path.join("/"));

async function handedOver(source: string, line: string) {
  const row = source.split("\n").findIndex((text) => text.includes(`: ${line}`) || text.trim().startsWith(line));
  const at = () => createHarness(source, row, { autoOpenAll: false, reactive: true, connect: false });
  const { game: planner } = at();
  planner.setStartFrom({ file: MAIN_URI, line: row });
  planner.simulate();
  expect(planner.simulation).toBe("success");
  const h = at();
  expect(h.game.load(planner.checkpointJson(planner.newestCheckpoint())!)).toBe(true);
  await h.reconnect();
  await flushMicrotasks(10);
  await h.preview(row);
  await flushMicrotasks(30);
  return h;
}

const everyPreview = async (source: string, line: string) => [
  await previewed(source, line),
  await handedOver(source, line),
];

async function playedToMenu(source: string) {
  const h = await started(source);
  for (let beat = 0; beat < 12 && !coordinator(h)?._instructions?.choices?.length; beat += 1) {
    await finishThenPress(h);
    await settle(h);
  }
  expect(coordinator(h)._instructions.choices).toHaveLength(2);
  return h;
}

const CASES: { name: string; source: string; box: boolean }[] = [
  { name: "in a `for`", source: story(FOR("dialogue"), "MIA: hello"), box: false },
  { name: "in an `if` that shows", source: story(IF, "MIA: hello", ON), box: false },
  { name: "in a component's `if`", source: story("frame(flag)", "MIA: hello", ON), box: false },
  { name: "in an `if` turned on two lines before", source: story(IF, "Zero.\n& flag = true\nOne.\nMIA: hello", OFF), box: false },
  { name: "in an `if` turned off two lines before", source: story(IF, "Zero.\n& flag = false\nOne.\nMIA: hello", ON), box: true },
  { name: "in an `if` turned on just before", source: story(IF, "Zero.\n& flag = true\nMIA: hello", OFF), box: true },
  { name: "in an `if` turned off just before", source: story(IF, "Zero.\n& flag = false\nMIA: hello", ON), box: false },
];

describe("a preview routes a line by the branch its open layout shows, as play does (I-4219)", () => {
  test.each(CASES)("at the menu after a line whose element stands $name", async ({ source, box }) => {
    const open = ["scene_ui", ...(box ? ["textbox/dialogue"] : []), "choices"];
    expect(openLayouts(await playedToMenu(source))).toEqual(open);
    for (const h of await everyPreview(source, "choose")) {
      expect(openLayouts(h)).toEqual(open);
    }
  }, 60_000);

  test.each(CASES)("at the line itself, whose element stands $name", async ({ source, box }) => {
    const play = await played(source, "hello");
    expect(openLayouts(play)).toEqual(["scene_ui", ...(box ? ["textbox/dialogue"] : [])]);
    for (const h of await everyPreview(source, "hello")) {
      expect(openLayouts(h)).toEqual(openLayouts(play));
      expect(drawnElements(h)("dialogue")).toEqual(drawnElements(play)("dialogue"));
    }
  }, 60_000);

  test("a branch in a stream's template counts once the stream holds an entry of it", async () => {
    const one = story(TEMPLATE, "MIA: hello", ON);
    const two = story(TEMPLATE, "MIA: hello\nMIA: again", ON);
    for (const h of [await playedToMenu(one), ...(await everyPreview(one, "choose"))]) {
      expect(openLayouts(h)).toEqual(["scene_ui", "textbox/dialogue", "choices"]);
    }
    for (const h of [await playedToMenu(two), ...(await everyPreview(two, "choose"))]) {
      expect(openLayouts(h)).toEqual(["scene_ui", "choices"]);
    }
  }, 60_000);

  test("a title repeated by a `for` keeps its words at the next line, with no built-in title open at a menu", async () => {
    const title = `for clears in {false, true} do
      content.own #kind=title #clear={clears} { text }
    end`;
    const source = story(title, "^: Chapter\nFirst line.");
    for (const h of [await played(source, "First line."), ...(await everyPreview(source, "First line."))]) {
      expect(drawnElements(h)("title")).toEqual(["Chapter", ""]);
      expect(drawnElements(h)("action")).toEqual(["First line."]);
    }
    const menu = story(title, "^: Chapter");
    for (const h of [await playedToMenu(menu), ...(await everyPreview(menu, "choose"))]) {
      expect(openLayouts(h)).toEqual(["scene_ui", "choices"]);
      expect(drawnElements(h)("title")).toEqual(["Chapter", "Chapter"]);
    }
  }, 60_000);

  test("a condition that changes the story has run as often at the previewed line as in play", async () => {
    const source = story(
      `if bump() then
      content.own #kind=dialogue { text }
    end`,
      "Zero.\nOne.\nMIA: hello\nCalls {calls}.",
      `store calls = 0

function bump()
  calls = calls + 1
  return true
end`,
    );
    const words = (h: Harness) => drawnElements(h)("action");
    const play = words(await playedToCalls(source));
    expect(play).toEqual([expect.stringMatching(/^Calls \d+\.$/)]);
    for (const h of await everyPreview(source, "Calls")) {
      expect(words(h)).toEqual(play);
    }
  }, 60_000);
});

async function playedToCalls(source: string) {
  const h = await started(source);
  for (let beat = 0; beat < 12 && !drawnElements(h)("action").some((text) => text.startsWith("Calls")); beat += 1) {
    await finishThenPress(h);
    await settle(h);
  }
  return h;
}
