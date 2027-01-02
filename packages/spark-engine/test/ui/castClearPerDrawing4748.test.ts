import { describe, expect, test } from "vitest";
import type { Element } from "../../src/game/modules/ui/classes/helpers/Element";
import { collectNodes, type MountedCast } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { drawnInLayouts } from "./harness/drawnElements";
import { settle, storyWays, type Harness } from "./harness/storyWays";

const { played, playTo, previewed, everyWay } = storyWays({});

const NAMES = ["MARA", "TOM"];

const troupeOf = (template: string, params = "wipe") => `component troupe(${params}) {
  cast {
    template {
      ${template}
    }
  }
}
`;

const TROUPE = troupeOf("content #kind=dialogue #clear={wipe} { text }");

const story = (layout: string, components = TROUPE, between = "") => `define character.MARA {
  name = "MARA"
}

define character.TOM {
  name = "TOM"
}

store yes = true
store no = false
store odd = "odd"
store on_only = { true }
store on_off = { true, false }
store off_on = { false, true }
store marks = { 1, 2 }
store rows = { { wipe = true }, { wipe = false } }

${components}
layout phone {
  ${layout}
}

scene start
  [[open phone]]
  MARA: One.
${between}  TOM: Two.
  MARA: Three.
end
`;

const cards = (h: Harness): string[][] => {
  const mounts: MountedCast[] = (h.game.module.ui.casts as any).live();
  const inPageOrder = (element: Element): string[][] => {
    const mount = mounts.find((cast) => cast.element === element);
    if (!mount) {
      return element.children.flatMap(inPageOrder);
    }
    const speakers = new Map([...mount.views.values()].map(({ entry, group }) => [collectNodes(group)[0], entry!.speaker]));
    return [element.children.flatMap((child) => speakers.get(child) ?? [])];
  };
  return inPageOrder((h.game.module.ui as any).elementTree.root);
};

const shown = (h: Harness) => ({
  cards: cards(h),
  speakers: h.game.module.ui.casts.entries("phone").map(({ speaker }) => speaker),
  words: (drawnInLayouts(h)["phone"] ?? []).filter((text) => !NAMES.includes(text)),
});

const atTwo = async (source: string) => {
  const play = shown(await played(source, "Two."));
  expect(shown(await previewed(source, "Two."))).toEqual(play);
  return play;
};

const notices = (h: Harness): string[] =>
  h.messages.filter((message) => message.method === "game/runtimeError").map((message) => (message.params as any).message);

const keptKeys = (h: Harness): string[] => Object.keys((h.game as any)._shownBeatOnScreen?.clears ?? {});

const FIRST_CLEARS = { cards: [["TOM"], NAMES], speakers: NAMES, words: ["Two.", "One.", "Two."] };

const SECOND_CLEARS = { cards: [NAMES, ["TOM"]], speakers: NAMES, words: ["One.", "Two.", "Two."] };

const each = (list: string, body: string) => `for flag in ${list} do
    ${body}
  end`;

const castOf = (template: string) => `cast { template { ${template} } }`;

const INLINE = castOf("content #kind=dialogue #clear={flag} { text }");

describe("each drawing of a cast clears by its own #clear value (I-4748)", () => {
  test.each([
    ["a component called with true, then false", "troupe(yes)\n  troupe(no)", FIRST_CLEARS],
    ["a component called with false, then true", "troupe(no)\n  troupe(yes)", SECOND_CLEARS],
    ["a loop over true, false that calls a component", each("on_off", "troupe(flag)"), FIRST_CLEARS],
    ["a loop over false, true that calls a component", each("off_on", "troupe(flag)"), SECOND_CLEARS],
    ["a loop over true, false around the cast", each("on_off", INLINE), FIRST_CLEARS],
    ["a loop over false, true around the cast", each("off_on", INLINE), SECOND_CLEARS],
  ])("%s, in play and in the preview", async (_name, layout, expected) => {
    expect(await atTwo(story(layout))).toEqual(expected);
  });

  test.each([
    ["two calls", "troupe(yes)\n  troupe(no)", "", FIRST_CLEARS],
    [
      "a loop over tables that change places",
      "for row in rows do\n    troupe(row.wipe)\n  end",
      "  & rows = { rows[2], rows[1] }\n",
      SECOND_CLEARS,
    ],
  ])("%s, after a step back or a load too", async (_name, layout, between, expected) => {
    const { play } = await everyWay(story(layout, TROUPE, between), "Two.", "Three.", shown);
    expect(play).toEqual(expected);
  });

  test("a loop in the template inside a loop around the cast", async () => {
    const inner = castOf(`for mark in marks do
        content #kind=dialogue #clear={flag == (mark == 1)} { text }
      end`);
    expect(await atTwo(story(each("on_off", inner)))).toEqual({
      cards: [NAMES, NAMES],
      speakers: NAMES,
      words: ["One.", "Two.", "Two.", "One.", "Two.", "Two."],
    });
  });

  test("an element that fills a slot in the template", async () => {
    const ring = troupeOf("slot", "").replace("troupe()", "ring");
    const filled = `ring {
      content #kind=dialogue #clear={flag} { text }
    }`;
    expect(await atTwo(story(each("on_off", filled), ring))).toEqual(FIRST_CLEARS);
  });
});

describe("a cast whose drawn values agree drops the last speaker's entry (I-4748)", () => {
  test.each([
    ["every drawing's value is true", "troupe(yes)\n  troupe(yes)", ["Two.", "Two."]],
    ["the loop's other pass draws no cast", each("on_off", `if flag then\n ${INLINE}\n end`), ["Two."]],
    ["the other call is in a branch that is not drawn", "if yes then\n troupe(yes)\n else\n troupe(no)\n end", ["Two."]],
  ])("where %s", async (_name, layout, words) => {
    expect(await atTwo(story(layout))).toEqual({ cards: words.map(() => ["TOM"]), speakers: ["TOM"], words });
  });
});

describe("a card that one drawing empties leaves that drawing alone (I-4748)", () => {
  const source = story("troupe(yes)\n  troupe(no)").replace("  MARA: Three.\n", "  The room is quiet.\n  MARA: Three.\n");

  test("when another character's card arrives there, and comes back with the character's next words", async () => {
    const { play, after } = await everyWay(source, "Two.", "The room is quiet.", shown);
    expect(play.cards).toEqual([["TOM"], NAMES]);
    expect(after).toEqual({ cards: [["TOM"], NAMES], speakers: NAMES, words: ["One.", "Two."] });
    const { after: last } = await everyWay(source, "The room is quiet.", "Three.", cards);
    expect(last).toEqual([["MARA"], NAMES]);
  });
});

describe("a card stays out of the drawing it has left (I-4748)", () => {
  const TURNS = troupeOf(`if yes then
        content.first #kind=dialogue #clear={wipe} { text }
      else
        content.second #kind=dialogue { text }
      end`);

  const turned = (layout: string) =>
    story(layout, TURNS).replace("  MARA: Three.\n", "  & yes = false\n  The room is quiet.\n  MARA: Three.\n");

  test.each([
    ["a component called twice", "troupe(on)\n  troupe(no)"],
    ["a loop that calls a component", each("on_off", "troupe(flag)")],
  ])("when the template draws another element afterwards, for %s", async (_name, layout) => {
    const source = turned(layout).replace("store no = false", "store no = false\nstore on = true");
    const { play } = await everyWay(source, "The room is quiet.", "Three.", shown);
    expect(play).toEqual(FIRST_CLEARS);
  });
});

describe("drawing a cast again repeats nothing that is the same (I-4748)", () => {
  test("a value with no parameter or loop variable around it is read once", async () => {
    const components = troupeOf("content #kind=dialogue #clear={yes} { text }", "");
    const h = await played(story("troupe()\n  troupe()", components), "Two.");
    expect(shown(h)).toEqual({ cards: [["TOM"], ["TOM"]], speakers: ["TOM"], words: ["Two.", "Two."] });
    expect(keptKeys(h)).toHaveLength(1);
  });

  test("a value that `#clear` does not take is reported once", async () => {
    expect(notices(await played(story("troupe(odd)\n  troupe(odd)"), "Three."))).toHaveLength(1);
  });
});

describe("a save from before each drawing had its own value (I-4748)", () => {
  const both = (value: string) => `content.gone #kind=dialogue #clear={${value}} { text }
      content.kept #kind=dialogue { text }`;

  test.each([
    ["a component", "troupe(yes)"],
    ["a loop that calls a component", each("on_only", "troupe(flag)")],
    ["a loop around the cast", each("on_only", castOf(both("flag")))],
  ])("loads to the page it was made on, for %s", async (_name, layout) => {
    const h = await played(story(layout, troupeOf(both("wipe"))), "Two.");
    const page = shown(h);
    expect(page).toEqual({ cards: [NAMES], speakers: NAMES, words: ["One.", "Two.", "Two."] });
    const saved = h.game.saveHere()!.data;
    const earlier = saved.replace(/(:cast\/[^"@|\\]*)(@[^"|\\]*)?(\|true)?/g, "$1");
    expect(earlier === saved).toBe(false);
    const last = shown(await playTo(h, "Three."));
    expect(h.game.loadToResume(earlier)).toBe(true);
    await h.reconnect();
    h.game.start();
    await settle(h);
    expect(shown(h)).toEqual(page);
    expect(shown(await playTo(h, "Three."))).toEqual(last);
  });
});
