import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { describe, expect, test } from "vitest";
import { gameUnderTest } from "../harness/gameUnderTest";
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

const EACH = `for item in items do
      content.own #kind=dialogue { text }
    end`;

const MATCH = `match mode do
      case "custom"
        content.own #kind=dialogue { text }
      else
        content.other { text }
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

const rowOf = (source: string, line: string): number =>
  source.split("\n").findIndex((text) => text.includes(`: ${line}`) || text.trim().startsWith(line));

const unconnected = (source: string, row: number) =>
  createHarness(source, row, { autoOpenAll: false, reactive: true, connect: false });

async function routeLoaded(source: string, into: string, line: string) {
  const row = rowOf(source, line);
  const { game: planner } = unconnected(source, row);
  planner.setStartFrom({ file: MAIN_URI, line: row });
  planner.simulate();
  expect(planner.simulation).toBe("success");
  const h = unconnected(into, row);
  expect(h.game.load(planner.checkpointJson(planner.newestCheckpoint())!)).toBe(true);
  await h.reconnect();
  await flushMicrotasks(10);
  return h;
}

async function handedOver(source: string, line: string) {
  const h = await routeLoaded(source, source, line);
  await h.preview(rowOf(source, line));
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
  { name: "in a `for` over a table filled two lines before", source: story(EACH, 'Zero.\n& items[1] = "a"\nOne.\nMIA: hello', "store items = {}"), box: false },
  { name: "in a `for` over a table emptied two lines before", source: story(EACH, "Zero.\n& items[1] = nil\nOne.\nMIA: hello", 'store items = { "a" }'), box: true },
  { name: "in a `match` switched two lines before", source: story(MATCH, 'Zero.\n& mode = "custom"\nOne.\nMIA: hello', 'store mode = "other"'), box: false },
  { name: "in an `if` turned on just before", source: story(IF, "Zero.\n& flag = true\nMIA: hello", OFF), box: true },
  { name: "in an `if` turned off just before", source: story(IF, "Zero.\n& flag = false\nMIA: hello", ON), box: false },
];

const BUMP = `store calls = 0
store flag = true
store items = {}

function bump()
  calls = calls + 1
  return true
end`;

const counted = (body: string) => story(body, "Zero.\nOne.\nMIA: hello\n& flag = true\n& items[1] = 1\nTwo.\nThree.\nCalls {calls}.", BUMP);

const around = (condition: string, body: string) => `if ${condition} then
      ${body}
    end`;

const OWN = "content.own #kind=dialogue { text }";

const COUNTED = [
  { name: "a condition", body: around("bump()", OWN) },
  { name: "one that reads a table", body: around("bump() and items[1] == nil", OWN) },
  { name: "one around another", body: around("bump()", around("flag", OWN)) },
  { name: "one inside another", body: around("flag", around("bump()", OWN)) },
  { name: "a component's argument", body: "frame(bump())" },
  { name: "one around a component", body: around("bump()", "frame(flag)") },
];

type StoryGame = Harness["game"];

const standingOf = (game: StoryGame) => ({
  calls: game.vm.global("calls"),
  branches: JSON.parse(game.checkpointJson(game.newestCheckpoint())!).modules.ui.replayedBranches,
});

function routeTo(game: StoryGame, source: string, line: string) {
  game.setStartFrom({ file: MAIN_URI, line: rowOf(source, line) });
  game.simulate();
  expect(game.simulation).toBe("success");
}

function carriedTo(game: StoryGame, source: string, line: string): boolean {
  const to = game.locator.addressAt(MAIN_URI, rowOf(source, line), { beat: "first" })!;
  const from = game.plannedRoute!.from;
  const { validSteps, replayCheckpointIndex, checkpointIndex } = game.routeResumption(from, to);
  const route = game.searchRoute(from, to)!;
  const passed = game.routeStepsPassed;
  game.replayPatchedRoute(
    route,
    validSteps == null ? undefined : { steps: validSteps, checkpoint: replayCheckpointIndex ?? checkpointIndex ?? -1 },
  );
  expect(game.simulation).toBe("success");
  return game.routeStepsPassed - passed < route.steps.length;
}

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

  test("the mounted layout answers once the program is updated, whether or not its layouts are the same ones", async () => {
    const source = story(IF, "Zero.\n& flag = true\nOne.\nMIA: hello", OFF);
    for (const reused of [false, true]) {
      const h = await routeLoaded(source, source, "hello");
      const holdsLine = () => h.game.module.ui.showingHoldsLine("scene_ui", "dialogue", {});
      expect(holdsLine()).toBe(true);
      const program = unconnected(source, rowOf(source, "hello")).game.program!;
      h.game.updateProgram(reused ? { ...program, sparkle: h.game.program!.sparkle } : program);
      await h.reconnect();
      await flushMicrotasks(10);
      expect(h.game.vm.global("flag")).toMatchObject({ value: false });
      expect(holdsLine()).toBe(false);
    }
  }, 60_000);

  test("a route saved before a condition was edited does not answer for the edited one", async () => {
    const source = story(IF, "Zero.\nMIA: hello", ON);
    const edited = source.replace("if flag then\n      content", "if not flag then\n      content");
    expect(edited).not.toBe(source);
    const h = await routeLoaded(source, edited, "hello");
    expect(h.game.module.ui.showingHoldsLine("scene_ui", "dialogue", {})).toBe(false);
  }, 60_000);

  test("a route saved before a component's argument was edited does not answer for the edited call", async () => {
    const source = story("frame(flag)", "Zero.\nMIA: hello", ON);
    const h = await routeLoaded(source, source.replace("frame(flag)", "frame(not flag)"), "hello");
    expect(h.game.module.ui.showingHoldsLine("scene_ui", "dialogue", {})).toBe(false);
  }, 60_000);

  test("a route saved before a branch moved to another template does not answer for it there", async () => {
    const other = "content.other { text }";
    const thread = (bubble: string, aside: string) => `stream.thread {
      template.bubble {
        ${bubble}
      }
      template.aside {
        ${aside}
      }
    }`;
    const before = story(thread(IF, other), "Zero.\nMIA: hello\nMIA: again", ON);
    const loaded = async (into: string) => (await routeLoaded(before, into, "again")).game.module.ui.replayOutdated;
    expect(await loaded(before)).toBe(false);
    expect(await loaded(story(thread(other, IF), "Zero.\nMIA: hello\nMIA: again", ON))).toBe(true);
  }, 60_000);

  test.each(COUNTED)("a condition that changes the story has run as often at the previewed line as in play: $name", async ({ body }) => {
    const source = counted(body);
    const words = (h: Harness) => drawnElements(h)("action");
    const play = words(await playedToCalls(source));
    expect(play).toEqual([expect.stringMatching(/^Calls \d+\.$/)]);
    for (const h of await everyPreview(source, "Calls")) {
      expect(words(h)).toEqual(play);
    }
  }, 60_000);

  test.each(COUNTED.flatMap(({ name, body }) => ["One.", "hello", "Two."].map((from) => ({ name, body, from }))))(
    "a route carried on from $from stands as a whole one does: $name",
    ({ body, from }) => {
      const source = counted(body);
      const { game } = unconnected(source, rowOf(source, from));
      routeTo(game, source, from);
      expect(carriedTo(game, source, "Calls")).toBe(true);
      const { game: whole } = unconnected(source, rowOf(source, "Calls"));
      routeTo(whole, source, "Calls");
      expect(standingOf(game)).toEqual(standingOf(whole));
    },
    60_000,
  );

  test.each([
    { name: "a line after it", body: around("bump()", OWN), from: "calls}.", to: "calls}. More.", resumed: true },
    { name: "the function", body: around("bump()", OWN), from: "calls + 1", to: "calls + 2", resumed: false },
    { name: "the condition", body: around("bump()", OWN), from: "if bump() then", to: "if not bump() then", resumed: false },
    { name: "the element inside the condition", body: around("bump()", "column {}"), from: "column {}", to: OWN, resumed: false },
    { name: "a plain argument", body: "frame(true)", from: "frame(true)", to: "frame(false)", resumed: false },
  ])("a route carried on after an edit to $name stands as a whole one does", ({ body, from, to, resumed }) => {
    const before = counted(body);
    const after = before.replace(from, to);
    expect(after).not.toBe(before);
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      seedBuiltinsIntoStory: true,
      files: [{ uri: MAIN_URI, type: "script", name: "main", ext: "sd", text: before, version: 1, languageId: "sparkdown" }],
    } as never);
    const compiled = () => compiler.compile({ textDocument: { uri: MAIN_URI } }).program;
    const gameOf = (program: unknown) =>
      gameUnderTest({ program, now: () => 0, setTimeout: ((run: () => void) => (run(), 0)) as never } as never);
    const game = gameOf(compiled());
    routeTo(game, before, "Calls");
    compiler.updateDocument({ textDocument: { uri: MAIN_URI, version: 2 }, contentChanges: [{ text: after }] } as never);
    const program = compiled();
    game.updateProgram(program);
    expect(carriedTo(game, after, "Calls")).toBe(resumed);
    const whole = gameOf(program);
    routeTo(whole, after, "Calls");
    expect(standingOf(game)).toEqual(standingOf(whole));
  }, 60_000);

  test("a route that cannot be found leaves nothing of the replay before it", async () => {
    const source = `store flag = true

define character.mia {
  name = "MIA"
}

replace layout main {
  column {
    ${IF}
    content.said #kind=action { text }
  }
}

scene start
  Zero.
  & flag = false
  One.
  MIA: hello
  -> done
  MIA: lonely
end

scene done
  Done.
end
`;
    const lonely = async (outcomes: [line: string, outcome: string][]) => {
      const h = unconnected(source, rowOf(source, "lonely"));
      for (const [line, outcome] of outcomes) {
        h.game.setStartFrom({ file: MAIN_URI, line: rowOf(source, line) });
        h.game.simulate();
        expect(h.game.simulation).toBe(outcome);
      }
      await h.reconnect();
      await flushMicrotasks(10);
      await h.preview(rowOf(source, "lonely"));
      await flushMicrotasks(30);
      return openLayouts(h);
    };
    expect(await lonely([["hello", "success"], ["lonely", "fail"]])).toEqual(await lonely([["lonely", "fail"]]));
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
