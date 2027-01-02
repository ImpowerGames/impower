import { describe, expect, test, vi } from "vitest";
import { type Harness, next, scene, start, ui } from "./harness/showings";
import { flushMicrotasks } from "./harness/uiTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const OWN = ["emblem", "outer", "left", "right", "badge", "inner"];

const NAMES = [...OWN, "image", "text", "content"];

const story = (layouts: string, lines: readonly string[]) => `define image.NIGHT {
  src = "https://example.com/night.png"
}
define image.DAY {
  src = "https://example.com/day.png"
}
define character.KIM {
  name = "Kim"
}
${layouts}
override style.stage {
${NAMES.map((name) => `  (@showing(${name})) { image = "NIGHT" }\n`).join("")}}
${scene(...lines)}`;

const showing = (h: Harness): string[] => {
  const truth: Record<string, boolean> = ui(h).styleImages.styleConditionTruth();
  return NAMES.filter((name) => truth[`showing:${name}`]);
};

const reportPictures = async (h: Harness, styled: string, told: Set<string>): Promise<void> => {
  for (const element of ui(h).styleImages.styleImageElements()) {
    if (element.isMatch(styled) && !told.has(element.id)) {
      told.add(element.id);
      h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element: element.id, image: "DAY" } } as never);
    }
  }
  await flushMicrotasks(20);
};

const read = async (layouts: string, lines: readonly string[], styled?: string): Promise<string[][]> => {
  const h = await start(story(layouts, lines));
  const told = new Set<string>();
  const seen: string[][] = [];
  for (let beat = 0; beat < lines.length; beat += 1) {
    if (beat > 0) {
      await next(h);
    }
    if (styled) {
      await reportPictures(h, styled, told);
    }
    const play = showing(h);
    h.game.context.system.simulating = "start";
    const search = showing(h);
    h.game.context.system.simulating = undefined;
    expect(search).toEqual(play);
    seen.push(play.filter((name) => OWN.includes(name)));
  }
  return seen;
};

const hud = (inner: string) => `layout hud {\n  ${inner}\n}`;

const medal = (inner: string) => `component medal() {\n  ${inner}\n}\n`;

const wrapped = (head: string, slot: string, inner = "emblem { image }") => `${head} {\n    ${slot}\n    ${inner}\n  }`;

const OPEN = "[[open hud]] One.";

const SHOWN = [OPEN, "[[show emblem NIGHT]] Two.", "Three."];

const NEVER = [[], [], []];

describe("`@showing` of what is shown inside an element that waits for content answers while a route is searched as it does in play (I-5163)", () => {
  test.each<[string, string, string[], string[][]]>([
    ["a `#clear` and a slot of its own", hud(wrapped("outer #clear", "image")), SHOWN, NEVER],
    ["a slot of its own", hud(wrapped("outer", "image")), SHOWN, NEVER],
    ["a `#clear` and no slot", hud("outer #clear { emblem { image } }"), SHOWN, NEVER],
    ["a `#clear` that reads a value", `store off = false\n${hud(wrapped("outer #clear={off}", "image"))}`, SHOWN, NEVER],
    ["a written text and an empty slot", hud(wrapped("outer", 'text "Hi"\n    image')), SHOWN, NEVER],
    ["a slot, inside an `if`", `store on = true\n${hud(`if on then\n  ${wrapped("outer", "image")}\n  end`)}`, SHOWN, NEVER],
    ["a `#clear`, in a component", `${medal(wrapped("outer #clear", "image"))}${hud("left { medal }")}`, SHOWN, NEVER],
    ["a slot in a component, under a name that a layout's slot has", `${medal(wrapped("outer", "image"))}${hud("left { medal }\n  right { outer { image } }")}`, SHOWN, NEVER],
    ["a slot in a component, which never waits", `${medal(wrapped("outer", "image"))}${hud("left { medal }")}`, SHOWN, [[], ["emblem", "outer", "left"], ["emblem", "outer", "left"]]],
    ["a slot with a class in a component, beside a layout's slot of the plain name", `${medal(wrapped("outer.extra", "image"))}${hud("left { medal }\n  right { outer { image } }")}`, SHOWN, [[], ["emblem", "outer", "left"], ["emblem", "outer", "left"]]],
    ["a slot with a `#speaker` and a `#clear` that is off, in a component", `store off = false\n${medal(wrapped("outer #clear={off} #speaker=KIM", "image"))}${hud("left { medal }")}`, SHOWN, NEVER],
    ["a slot around a text", hud("outer {\n    image\n    emblem { text }\n  }"), [OPEN, "@emblem: Two.", "[[show outer NIGHT]] Three."], [[], [], ["emblem", "outer"]]],
    ["a picture for one line", hud(wrapped("outer #clear", "image")), [OPEN, "[[show emblem NIGHT]] [[show outer NIGHT]] Two.", "Three.", "[[show outer NIGHT]] Four."], [[], ["emblem", "outer"], [], ["emblem", "outer"]]],
    ["a text for one line", hud(wrapped("outer #clear", "text")), [...SHOWN, "@outer: Four.", "Five."], [...NEVER, ["emblem", "outer"], []]],
    ["a picture that a line hides again", hud(wrapped("outer", "image")), [...SHOWN, "[[show outer NIGHT]] Four.", "[[hide outer]] Five."], [...NEVER, ["emblem", "outer"], ["emblem", "outer"]]],
    ["a slot that a line only animates", hud(wrapped("outer", "image")), [OPEN, "[[show emblem NIGHT]] [[animate outer with bounce]] Two."], [[], []]],
    ["a `#clear` that is off and then on, and no slot", `store on = false\n${hud("outer #clear={on} { emblem { image } }")}`, [...SHOWN, "& on = true\n  Four."], [[], ["emblem", "outer"], ["emblem", "outer"], []]],
    ["a picture in the other of two", hud(`left {\n  ${wrapped("outer", "image")}\n  }\n  right { outer { image } }`), [OPEN, "[[show emblem NIGHT]] [[show outer#1 NIGHT]] Two."], [[], ["outer", "right"]]],
  ])("a filled element, around it %s", async (_, layouts, lines, names) => {
    expect(await read(layouts, lines)).toEqual(names);
  });

  const DAY = 'emblem.lit #image="DAY" { image }';

  test.each<[string, string, string[], string[][]]>([
    ["inside one that waits", hud(wrapped("outer #clear", "image", DAY)), [OPEN, "[[show outer NIGHT]] Two.", "Three."], [[], ["emblem", "outer"], []]],
    ["beside one of its name that waits", hud(`left { ${wrapped("outer", "image")} }\n  right { outer.lit #image="DAY" { image } }`), SHOWN, [["outer", "right"], ["outer", "right"], ["outer", "right"]]],
    ["beside a filled one, inside one that waits", hud(wrapped("outer", "image", `${DAY}\n    badge { image }`)), [OPEN, "[[show badge NIGHT]] Two."], [[], []]],
    ["with a filled one inside it", hud('outer.lit #image="DAY" {\n    image\n    emblem { image }\n  }'), SHOWN, [["outer"], ["emblem", "outer"], ["emblem", "outer"]]],
    ["inside an `if`", `store on = true\n${hud(`if on then\n  left { ${DAY} }\n  end`)}`, [OPEN, "& on = false\n  Two."], [["emblem", "left"], []]],
    ["in a component that a layout uses twice, once inside one that waits", `${medal(DAY)}${hud(`left { medal }\n  ${wrapped("outer", "image", "medal")}`)}`, [OPEN], [["emblem", "left"]]],
    ["by the style of the element before it", `define style.hud {\n  (>> badge + inner) { image = "DAY" }\n}\n${hud("left { badge { text }\n    inner.lit { image } }\n  outer { inner { image } }")}`, [OPEN], [["left", "inner"]]],
  ])("an element whose style sets its picture, %s", async (_, layouts, lines, names) => {
    expect(await read(layouts, lines, "lit")).toEqual(names);
  });

  test("a number counts an element before those inside the one in front of it", async () => {
    const layouts = hud("right { left { image } }\n  left {\n    image\n    emblem { image }\n  }");
    expect(await read(layouts, [OPEN, "[[show left#0 NIGHT]] [[show emblem NIGHT]] Two."])).toEqual([[], ["emblem", "left"]]);
  });
});
