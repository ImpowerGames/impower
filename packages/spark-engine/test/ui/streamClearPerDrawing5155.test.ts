import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import type { MountedStream } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { drawnInLayouts } from "./harness/drawnElements";
import { settle, storyWays, type Harness } from "./harness/storyWays";

const { played, playTo, previewed, everyWay } = storyWays({});

const threadOf = (params = "wipe", clear = "#clear={wipe}", template = "template #kind=dialogue { text }") =>
  `component thread(${params}) {
  stream ${clear} {
    ${template}
  }
}
`;

const QUIET = "The room is quiet.";

const ONE_LINE = `  MARA: One.
  ${QUIET}
`;

const MORE_LINES = `${ONE_LINE}  MARA: Two.
  MARA: Three.
  The rain stops.
  MARA: Four.
`;

const story = (layout: string, components = threadOf(), lines = MORE_LINES) => `define character.MARA {
  name = "MARA"
}

store yes = true
store no = false
store odd = "odd"
store on_only = { true }
store on_off = { true, false }
store off_on = { false, true }
store rows = { { wipe = true }, { wipe = false } }

${components}
layout phone {
  ${layout}
}

scene start
  [[open phone]]
${lines}end
`;

const mountsOf = (h: Harness): MountedStream[] => [...(h.game.module.ui.streams as any)._mounted.values()].flat();

const threads = (h: Harness): number[] => {
  const mounts = mountsOf(h);
  const inPageOrder = (element: Element): number[] => {
    const mount = mounts.find((stream) => stream.element === element);
    return mount ? [mount.entries.length] : element.children.flatMap(inPageOrder);
  };
  return inPageOrder((h.game.module.ui as any).elementTree.root);
};

const shown = (h: Harness) => ({ threads: threads(h), words: drawnInLayouts(h)["phone"] ?? [] });

const held = (h: Harness): number => h.game.module.ui.streams.entries("phone").length;

const atLine = async (source: string, line: string) => {
  const play = shown(await played(source, line));
  expect(shown(await previewed(source, line))).toEqual(play);
  return play;
};

const notices = (h: Harness): string[] =>
  h.messages.filter((message) => message.method === "game/runtimeError").map((message) => (message.params as any).message);

const FIRST_CLEARS = { threads: [0, 1], words: ["One."] };

const SECOND_CLEARS = { threads: [1, 0], words: ["One."] };

const each = (list: string, body: string) => `for flag in ${list} do
    ${body}
  end`;

const INLINE = "stream #clear={flag} { template #kind=dialogue { text } }";

describe("each drawing of a stream clears by its own #clear value (I-5155)", () => {
  test.each([
    ["a component called with true, then false", "thread(yes)\n  thread(no)", FIRST_CLEARS],
    ["a component called with false, then true", "thread(no)\n  thread(yes)", SECOND_CLEARS],
    ["a loop over true, false that calls a component", each("on_off", "thread(flag)"), FIRST_CLEARS],
    ["a loop over false, true that calls a component", each("off_on", "thread(flag)"), SECOND_CLEARS],
    ["a loop over true, false around the stream", each("on_off", INLINE), FIRST_CLEARS],
    ["a loop over false, true around the stream", each("off_on", INLINE), SECOND_CLEARS],
  ])("%s, in play and in the preview", async (_name, layout, expected) => {
    expect(await atLine(story(layout), QUIET)).toEqual(expected);
  });

  test("the literal values of two calls", async () => {
    expect(await atLine(story("thread(true)\n  thread(false)"), QUIET)).toEqual(FIRST_CLEARS);
  });

  test("after a step back or a load too, and as the thread goes on", async () => {
    const source = story("thread(yes)\n  thread(no)");
    const { play, after } = await everyWay(source, QUIET, "Three.", shown);
    expect(play).toEqual(FIRST_CLEARS);
    expect(after).toEqual({ threads: [2, 3], words: ["Two.", "Three.", "One.", "Two.", "Three."] });
    const { play: again, after: last } = await everyWay(source, "The rain stops.", "Four.", shown);
    expect(again).toEqual({ threads: [0, 3], words: ["One.", "Two.", "Three."] });
    expect(last).toEqual({ threads: [1, 4], words: ["Four.", "One.", "Two.", "Three.", "Four."] });
  });

  test("a loop over tables that change places", async () => {
    const lines = MORE_LINES.replace("  MARA: Two.\n", "  & rows = { rows[2], rows[1] }\n  MARA: Two.\n");
    const layout = "for row in rows do\n    thread(row.wipe)\n  end";
    const { play, after } = await everyWay(story(layout, threadOf(), lines), QUIET, "Two.", shown);
    expect(play).toEqual(FIRST_CLEARS);
    expect(after).toEqual({ threads: [2, 1], words: ["One.", "Two.", "Two."] });
  });

  test("a stream that keeps an entry when a new run replaces the others", async () => {
    const components = threadOf("wipe", "#clear={wipe} #replace=run #carry=1");
    const { after } = await everyWay(story("thread(yes)\n  thread(no)", components), QUIET, "Two.", shown);
    expect(after).toEqual({ threads: [1, 2], words: ["Two.", "One.", "Two."] });
  });

  test("a value that turns between two lines, without drawing the kept entries again", async () => {
    const lines = MORE_LINES.replace("  The rain stops.\n", "  & yes = false\n  & no = true\n  The rain stops.\n");
    const h = await played(story("thread(yes)\n  thread(no)", threadOf(), lines), "Three.");
    const before = [...mountsOf(h)[0]!.entries];
    await playTo(h, "The rain stops.");
    expect(shown(h)).toEqual({ threads: [2, 0], words: ["Two.", "Three."] });
    expect(mountsOf(h)[0]!.entries.map((view, index) => view === before[index])).toEqual([true, true]);
    expect(held(h)).toBe(2);
  });
});

describe("a stream whose drawn values agree keeps no entry (I-5155)", () => {
  test.each([
    ["every drawing's value is true", "thread(yes)\n  thread(yes)", [0, 0]],
    ["the loop's other pass draws no stream", each("on_off", `if flag then\n ${INLINE}\n end`), [0]],
    ["the other call is in a branch that is not drawn", "if yes then\n thread(yes)\n else\n thread(no)\n end", [0]],
  ])("where %s", async (_name, layout, drawn) => {
    const h = await played(story(layout), QUIET);
    expect(shown(h)).toEqual({ threads: drawn, words: [] });
    expect(held(h)).toBe(0);
  });

  test("a value that `#clear` does not take is reported once, and both drawings keep their entries", async () => {
    const h = await played(story("thread(odd)\n  thread(odd)"), QUIET);
    expect(shown(h)).toEqual({ threads: [1, 1], words: ["One.", "One."] });
    expect(notices(h)).toHaveLength(1);
  });
});

describe("a save from before each drawing had its own value (I-5155)", () => {
  test.each([
    ["a component", "thread(yes)"],
    ["a loop that calls a component", each("on_only", "thread(flag)")],
    ["a loop around the stream", each("on_only", INLINE)],
  ])("loads to the page it was made on, for %s", async (_name, layout) => {
    const h = await played(story(layout), QUIET);
    const page = shown(h);
    expect(page).toEqual({ threads: [0], words: [] });
    const saved = h.game.saveHere()!.data;
    const earlier = saved.replace(/(:stream\/\d+)(?:@[^"|\\]*)?(\\*":\{\\*"on\\*":\[\\*")(?:\|true)?/g, "$1$2");
    expect(earlier === saved).toBe(false);
    const last = shown(await playTo(h, "The rain stops."));
    expect(h.game.loadToResume(earlier)).toBe(true);
    await h.reconnect();
    h.game.start();
    await settle(h);
    expect(shown(h)).toEqual(page);
    expect(shown(await playTo(h, "The rain stops."))).toEqual(last);
  });
});
