import { describe, expect, test } from "vitest";
import type { StartingDisplayMode } from "../../src/game/core/types/StartingDisplayMode";
import type { OpenLayout } from "../../src/game/modules/ui/state/UIStateStore";
import { drawnElements } from "./harness/drawnElements";
import { clickToContinue, typed } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const DEFS = `define character.MARA {
  name = "MARA"
}

define image.sky {
  src = "https://example.com/sky.png"
}
`;

type Harness = ReturnType<typeof createHarness>;

interface Step {
  line: string;
  shows: string;
  open: string[];
  box?: number;
}

const NO_TEXT = "[[show backdrop sky]]";

const KINDS = `scene start
  ^: The Title
  $: INT. HOUSE
  MARA: Speech.
  Action.
  %: CUT TO:
  MARA [left]: Aside.
  ${NO_TEXT}
  >
  MARA: Later.
end
`;

const KIND_STEPS: Step[] = [
  { line: "The Title", shows: "title", open: ["textbox/title auto"], box: 1 },
  { line: "INT. HOUSE", shows: "heading", open: ["textbox/heading auto"], box: 1 },
  { line: "Speech.", shows: "dialogue", open: ["textbox/dialogue auto"], box: 1 },
  { line: "Action.", shows: "action", open: ["textbox/action auto"], box: 1 },
  { line: "CUT TO:", shows: "transitional", open: ["textbox/transitional auto"], box: 1 },
  { line: "Aside.", shows: "dialogue", open: ["textbox/exchange auto"], box: 1 },
  { line: NO_TEXT, shows: "", open: [] },
  { line: "Later.", shows: "dialogue", open: ["textbox/dialogue auto"], box: 2 },
];

const HELD = `scene start
  [[open textbox]] Opened.
  ${NO_TEXT}
  >
  MARA: Held.
  [[close textbox]] Closed first.
  [[open textbox]]
  MARA: Held again.
end
`;

const HELD_STEPS: Step[] = [
  { line: "Opened.", shows: "action", open: ["textbox/action"], box: 1 },
  { line: NO_TEXT, shows: "", open: ["textbox/action"], box: 1 },
  { line: "Held.", shows: "dialogue", open: ["textbox/dialogue"], box: 1 },
  { line: "Closed first.", shows: "action", open: ["textbox/action auto"], box: 2 },
  { line: "Held again.", shows: "dialogue", open: ["textbox/dialogue"], box: 2 },
];

const FROM_START = `define config.ui {
  layouts_initial = { "textbox" }
}

scene start
  ${NO_TEXT}
  >
  First.
end
`;

const FROM_START_STEPS: Step[] = [
  { line: NO_TEXT, shows: "", open: ["textbox/dialogue"], box: 1 },
  { line: "First.", shows: "action", open: ["textbox/action"], box: 1 },
];

const LETTER = `layout letter {
  paper {
    slot { signature | dialogue }
  }
}

layout signature {
  text "Yours, M."
}

scene start
  MARA: Before.
  [[open letter to dialogue]] MARA: Written.
  Beside.
  MARA: Written again.
  [[close letter]]
  MARA: Spoken.
  [[open letter]]
  MARA: Turned.
end
`;

const LETTER_STEPS: Step[] = [
  { line: "Before.", shows: "dialogue", open: ["textbox/dialogue auto"], box: 1 },
  { line: "Written.", shows: "dialogue", open: ["letter/dialogue"] },
  { line: "Beside.", shows: "action", open: ["letter/dialogue", "textbox/action auto"], box: 2 },
  { line: "Written again.", shows: "dialogue", open: ["letter/dialogue"] },
  { line: "Spoken.", shows: "dialogue", open: ["textbox/dialogue auto"], box: 3 },
  { line: "Turned.", shows: "dialogue", open: ["letter/dialogue"] },
];

const OWN_DIALOGUE = `replace layout dialogue {
  bubble {
    dialogue #clear { text }
  }
}

scene start
  MARA: Speech.
  Action.
end
`;

const OWN_DIALOGUE_STEPS: Step[] = [
  { line: "Speech.", shows: "dialogue", open: ["textbox/dialogue auto"], box: 1 },
  { line: "Action.", shows: "action", open: ["textbox/action auto"], box: 1 },
];

const OWN_BOX = `replace layout textbox {
  textbox {
    slot { action | dialogue | note }
  }
}

layout note {
  note #clear { text }
}

scene start
  [[open textbox]]
  ${NO_TEXT}
  >
  MARA: Speech.
  @note: Noted.
  ^: The Title
end
`;

const OWN_BOX_STEPS: Step[] = [
  { line: NO_TEXT, shows: "", open: ["textbox/action"], box: 1 },
  { line: "Speech.", shows: "dialogue", open: ["textbox/dialogue"], box: 1 },
  { line: "Noted.", shows: "note", open: ["textbox/note"], box: 1 },
  { line: "The Title", shows: "title", open: ["textbox/note", "title auto"], box: 1 },
];

const STORIES: [string, string, Step[]][] = [
  ["the six kinds of text in the built-in box, with the default initial list", KINDS, KIND_STEPS],
  ["the box the story opens and closes", HELD, HELD_STEPS],
  ["the box in the initial list", FROM_START, FROM_START_STEPS],
  ["a project's layout that lists dialogue", LETTER, LETTER_STEPS],
  ["a project's own dialogue in the built-in box", OWN_DIALOGUE, OWN_DIALOGUE_STEPS],
  ["a project's own text box with a list of its own", OWN_BOX, OWN_BOX_STEPS],
];

const openLayouts = (h: Harness): string[] =>
  ((h.game.module.ui.state.layout ?? []) as OpenLayout[]).map(({ path, auto }) => `${path.join("/")}${auto ? " auto" : ""}`);

const mounted = (h: Harness): string[] =>
  [...(h.game.module.ui as any)._mountedLayouts.values()].map(({ name }) => name).sort();

const expectedMounts = (open: string[]): string[] =>
  ["main", ...open.flatMap((entry) => entry.replace(" auto", "").split("/"))].sort();

const wordsOf = (line: string): string => (line === NO_TEXT ? "" : line);

const exchangeLines = (h: Harness): string[] =>
  mounted(h).includes("exchange")
    ? h.game.module.ui.streams.entries("textbox/exchange").map(({ text }) => (text["dialogue"] ?? []).map((event) => event.text).join(""))
    : [];

const wordsShown = (h: Harness): string =>
  [
    ...["title", "heading", "dialogue", "action", "transitional", "note"].flatMap((target) =>
      drawnElements(h)(target).filter(Boolean).map((words) => `${target}: ${words}`),
    ),
    ...exchangeLines(h).map((words) => `dialogue: ${words}`),
  ].join(" | ");

const beatWords = (h: Harness): string =>
  Object.entries(((h.game as any)._shownBeatOnScreen?.text ?? {}) as Record<string, { text: string }[]>)
    .filter(([target]) => !target.startsWith("speaker"))
    .flatMap(([, events]) => events.map((event) => event.text))
    .join("");

const expectStep = (h: Harness, { line, shows, open }: Step) => {
  expect(openLayouts(h), line).toEqual(open);
  expect(mounted(h), line).toEqual(expectedMounts(open));
  expect(wordsShown(h), line).toBe(shows ? `${shows}: ${line}` : "");
};

const start = async (story: string, options: { resume?: string; mode?: StartingDisplayMode } = {}) => {
  const h = createHarness(`${DEFS}\n${story}`, 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  if (options.resume !== undefined) {
    expect(h.game.loadToResume(options.resume)).toBe(true);
    await h.reconnect();
  }
  if (options.mode) {
    h.game.setStartingDisplayMode(options.mode);
  }
  h.game.start();
  await flushMicrotasks(40);
  await typed(h);
  return h;
};

const next = async (h: Harness) => {
  await clickToContinue(h);
  await flushMicrotasks(40);
  await typed(h);
};

const playTo = async (h: Harness, steps: Step[], index: number) => {
  for (let i = 0; i < index; i += 1) {
    await next(h);
  }
  expect(beatWords(h)).toBe(wordsOf(steps[index]!.line));
};

describe.each(STORIES)("%s (I-3866)", (_name, story, steps) => {
  const each = steps.map((step, index) => [step.line, index] as [string, number]);

  test("shows every line in play, in one box while only the kind of text changes", async () => {
    const h = await start(story);
    const boxes = new Map<number, string>();
    for (const [index, step] of steps.entries()) {
      if (index > 0) {
        await next(h);
      }
      expect(beatWords(h)).toBe(wordsOf(step.line));
      expectStep(h, step);
      const ids = h.game.module.ui.findIds("textbox");
      expect(ids, step.line).toHaveLength(step.box ? 1 : 0);
      if (step.box) {
        const known = boxes.get(step.box);
        expect(known ?? ids[0], step.line).toBe(ids[0]);
        expect([...boxes].filter(([box]) => box !== step.box).map(([, id]) => id), step.line).not.toContain(ids[0]);
        boxes.set(step.box, ids[0]!);
      }
    }
  });

  test.each(each.filter(([line]) => line !== NO_TEXT))("shows the line `%s` in the stopped preview as play does", async (line, index) => {
    const source = `${DEFS}\n${story}`;
    const at = source.split("\n").findIndex((text) => text.endsWith(line));
    const h = createHarness(source, at, { reactive: true, autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line: at });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await h.game.preview(MAIN_URI, at);
    await flushMicrotasks(40);
    expectStep(h, steps[index]!);
  });

  test.each(each)("a save on the line `%s` loads with the same layouts open, and the next line goes where it would have", async (_line, index) => {
    const played = await start(story);
    await playTo(played, steps, index);
    const h = await start(story, { resume: played.game.saveHere()!.data });
    expectStep(h, steps[index]!);
    const after = steps[index + 1];
    if (after) {
      await next(h);
      expectStep(h, after);
    }
  });

  test.each(each)("a checkpoint on the line `%s` is restored with the same layouts open", async (_line, index) => {
    const played = await start(story);
    await playTo(played, steps, index);
    const h = createHarness(`${DEFS}\n${story}`, 0, { reactive: true, autoOpenAll: false, loadCheckpoint: played.game.save() });
    await h.ready;
    await flushMicrotasks(40);
    expect(openLayouts(h)).toEqual(steps[index]!.open);
    expect(mounted(h)).toEqual(expectedMounts(steps[index]!.open));
  });
});

const createdSince = (h: Harness): string[] =>
  (wire(h.messages) as any[]).filter(({ method }) => method === "ui/create").map(({ params }) => params.name);

const pageWords = (h: Harness): string[] =>
  h.game.module.ui.page.entries.map(({ text }) => (text ?? []).map((event) => event.text ?? "").join(""));

test.each([
  ["[[open textbox]] Opened.", "layoutaction", ["textbox/action"]],
  ["[[open letter]] MARA: Opened.", "layoutdialogue", ["letter/dialogue"]],
])("a layout that a line both opens and turns opens on the line's own kind (I-3866): %s", async (line, root, open) => {
  const h = await start(`layout letter {
  slot { signature | dialogue }
}

layout signature {
  text "Yours, M."
}

scene start
  ${line}
end
`);
  expect(openLayouts(h)).toEqual(open);
  const created = createdSince(h);
  expect(created).toContain(root);
  for (const other of ["layoutaction", "layoutdialogue", "signature"].filter((name) => name !== root)) {
    expect(created).not.toContain(other);
  }
});

describe("in text page mode (I-3866)", () => {
  test.each([
    ["the default initial list", KINDS, "The Title"],
    ["the text box in the initial list", FROM_START, ""],
  ])("the page is open from the start with %s, and no box opens", async (_name, story, first) => {
    const h = await start(story, { mode: "textstream" });
    expect(beatWords(h)).toBe(first);
    const words: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      expect(openLayouts(h)).toEqual(["textstream"]);
      expect(h.game.module.ui.findIds("textbox")).toEqual([]);
      words.push(beatWords(h));
      if ((h.game as any)._shownBeatOnScreen === undefined || /^(Later|First)\.$/.test(words.at(-1)!)) {
        break;
      }
      await next(h);
    }
    const lines = words.filter(Boolean);
    expect(lines.length).toBeGreaterThan(0);
    expect(pageWords(h)).toEqual(lines);
  });
});

describe("the initial list leaves closed a layout that shows inside another (I-3866)", () => {
  const story = (initial: string, page: string) => `define config.ui {
  layouts_initial = { ${initial} }
}

${page} {
  text "Page"
}

layout letter {
  slot { cover | page }
}

layout cover {
  text "Cover"
}

layout tray {
  text "Tray"
}

scene start
  ${NO_TEXT}
  >
  First.
end
`;

  const JOINED = `screen frame {
  slot
}

layout page in frame`;

  const layoutsIn = (open: string[]) => expectedMounts(open).filter((name) => name !== "frame");

  const LISTS: [string, string, string, string[]][] = [
    ["a layout in a list of the project's own", `"page"`, "layout page", []],
    ["a kind of text in the text box's list", `"dialogue"`, "layout page", []],
    ["the listed layout and the one that lists it", `"page", "letter"`, "layout page", ["letter/cover"]],
    ["a listed layout after one that opens on its own", `"tray", "page"`, "layout page", ["tray"]],
    ["a listed layout that joins a screen", `"page"`, JOINED, ["frame/page"]],
  ];

  test.each(LISTS)("in play: %s", async (_name, initial, page, open) => {
    const h = await start(story(initial, page));
    expect(openLayouts(h)).toEqual(open);
    expect(mounted(h)).toEqual(layoutsIn(open));
    await next(h);
    expect(openLayouts(h)).toEqual([...open, "textbox/action auto"]);
  });

  test.each(LISTS)("in the stopped preview: %s", async (_name, initial, page, open) => {
    const source = `${DEFS}\n${story(initial, page)}`;
    const at = source.split("\n").findIndex((text) => text.endsWith("First."));
    const h = createHarness(source, at, { reactive: true, autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line: at });
    h.game.simulate();
    await h.reconnect();
    await h.game.preview(MAIN_URI, at);
    await flushMicrotasks(40);
    expect(openLayouts(h)).toEqual([...open, "textbox/action auto"]);
    expect(mounted(h)).toEqual(layoutsIn([...open, "textbox/action"]));
  });
});

describe("a line turns a layout that its own directives open, without the first layout of the list showing (I-3866)", () => {
  test("when the same line closes the box and opens it again", async () => {
    const h = await start("scene start\n  MARA: First.\n  [[close textbox]] [[open textbox]] Second.\nend\n");
    h.reset();
    await next(h);
    expect(openLayouts(h)).toEqual(["textbox/action"]);
    expect(createdSince(h)).toContain("layoutaction");
    expect(createdSince(h)).not.toContain("layoutdialogue");
  });

  test.each(["[[open hud to letter]]", "[[close hud]] [[open hud to letter]]"])("when the layout joins a screen and the line writes %s", async (directive) => {
    const h = await start(`layout hud {
  slot { letter }
}

layout letter {
  slot { signature | dialogue }
}

layout signature {
  text "Yours"
}

scene start
  ${directive} MARA: Hello.
end
`);
    expect(openLayouts(h)).toEqual(["hud/letter/dialogue"]);
    expect(createdSince(h)).toContain("layoutdialogue");
    expect(createdSince(h)).not.toContain("signature");
    expect(wordsShown(h)).toBe("dialogue: Hello.");
  });

  const PLACES = `layout outer {
  slot { inner }
}

layout inner {
  slot { signature | dialogue }
}

layout letter {
  slot { signature | cover | dialogue }
}

layout other {
  slot { cover | dialogue }
}

layout signature {
  text "Yours"
}

layout cover {
  text "Cover"
}
`;

  test.each([
    ["[[open outer to inner]]", ["outer/inner/dialogue"], 1],
    ["[[open letter]] [[open other]]", ["letter/dialogue", "other/dialogue"], 2],
    ["[[open letter]] [[open letter to cover]]", ["letter/dialogue"], 1],
    ["[[open letter to cover]] [[open letter]]", ["letter/dialogue"], 1],
    ["[[open letter]] [[open letter to dialogue]]", ["letter/dialogue"], 1],
    ["[[open outer to inner]] [[open outer]]", ["outer/inner/dialogue"], 1],
  ])("when the line writes %s", async (directives, open, words) => {
    const h = await start(`${PLACES}
scene start
  ${directives} MARA: Hello.
end
`);
    expect(openLayouts(h)).toEqual(open);
    expect(mounted(h)).toEqual(expectedMounts(open));
    expect(createdSince(h)).not.toContain("signature");
    expect(createdSince(h)).not.toContain("cover");
    expect(drawnElements(h)("dialogue")).toEqual(Array(words).fill("Hello."));
  });

  test.each([
    ["[[open letter to cover]]", ["letter/dialogue"], 1],
    ["[[open letter to cover]] [[open letter]]", ["letter/dialogue"], 1],
    ["[[close letter]] [[open other]] [[open letter]]", ["letter/dialogue", "other/dialogue"], 2],
  ])("when the layout already stands and the line writes %s", async (directives, open, words) => {
    const h = await start(`${PLACES}
scene start
  [[open letter]]
  ${NO_TEXT}
  >
  ${directives} MARA: Hello.
end
`);
    expect(openLayouts(h)).toEqual(["letter/signature"]);
    h.reset();
    await next(h);
    expect(openLayouts(h).sort()).toEqual(open);
    expect(mounted(h)).toEqual(expectedMounts(open));
    expect(createdSince(h)).not.toContain("signature");
    expect(createdSince(h)).not.toContain("cover");
    expect(drawnElements(h)("dialogue")).toEqual(Array(words).fill("Hello."));
  });

  test("when a save on the line loads", async () => {
    const story = `${PLACES}
scene start
  [[open letter to cover]] [[open letter]] MARA: Hello.
end
`;
    const played = await start(story);
    const h = await start(story, { resume: played.game.saveHere()!.data });
    expect(openLayouts(h)).toEqual(["letter/dialogue"]);
    expect(createdSince(h)).not.toContain("cover");
    expect(wordsShown(h)).toBe("dialogue: Hello.");
  });

  const HUD = `layout hud {
  slot { letter }
}

layout letter {
  slot { signature | cover | dialogue }
}

layout signature {
  text "Yours"
}

layout cover {
  text "Cover"
}
`;

  test("when a line opens a layout in its screen and turns it", async () => {
    const h = await start(`${HUD}
scene start
  [[open hud to letter]] [[open hud to letter to cover]] MARA: Hello.
end
`);
    expect(openLayouts(h)).toEqual(["hud/letter/dialogue"]);
    expect(createdSince(h)).not.toContain("signature");
    expect(createdSince(h)).not.toContain("cover");
    expect(wordsShown(h)).toBe("dialogue: Hello.");
  });

  test.each([
    ["[[open hud using fade]]", 0],
    ["[[open hud to letter using fade]]", 0],
    ["[[open hud to letter to cover using fade]]", 2],
  ])("and %s plays its transition on the open layout only when it names a layout inside it", async (directive, plays) => {
    const h = await start(`${HUD}
scene start
  [[open hud to letter]]
  ${NO_TEXT}
  >
  ${directive} MARA: Hello.
end
`);
    h.reset();
    await next(h);
    expect(openLayouts(h)).toEqual(["hud/letter/dialogue"]);
    expect((wire(h.messages) as any[]).filter(({ method }) => method === "ui/animate")).toHaveLength(plays);
  });

  test.each([
    ["outer to inner", "outer to inner", "outer/inner/dialogue", 0],
    ["letter to cover", "letter to cover", "letter/dialogue", 0],
    ["letter to dialogue", "letter to cover", "letter/dialogue", 0],
    ["outer to cover", "outer to inner", "outer/inner/dialogue", 2],
  ])("and with [[open %s]] before it, [[open %s using fade]] on the line plays its transition only when it moves a layout", async (stands, opens, path, plays) => {
    const h = await start(`${PLACES.replace("slot { inner }", "slot { inner | cover }")}
scene start
  [[open ${stands}]]
  ${NO_TEXT}
  >
  [[open ${opens} using fade]] MARA: Hello.
end
`);
    h.reset();
    await next(h);
    expect(openLayouts(h)).toEqual([path]);
    expect(createdSince(h)).not.toContain("signature");
    expect((wire(h.messages) as any[]).filter(({ method }) => method === "ui/animate")).toHaveLength(plays);
  });

  test("and a layout that the line leaves where it stands keeps what was written in it, also after a load and a step back", async () => {
    const story = `replace layout dialogue {
  badge { text }
  dialogue #clear { text }
}

layout letter {
  slot { cover | dialogue }
}

layout cover {
  text "Cover"
}

scene start
  [[open letter to dialogue]]
  (write badge Gold)
  MARA: First.
  [[open letter to cover]] MARA: Second.
  MARA: Third.
end
`;
    const expectSecond = (h: Harness) => {
      expect(openLayouts(h)).toEqual(["letter/dialogue"]);
      expect(drawnElements(h)("dialogue")).toEqual(["Second."]);
      expect(drawnElements(h)("badge")).toEqual(["Gold"]);
    };
    const played = await start(story);
    await next(played);
    expectSecond(played);
    expectSecond(await start(story, { resume: played.game.saveHere()!.data }));
    await next(played);
    await played.game.rollBack("beat");
    await flushMicrotasks(40);
    expectSecond(played);
  });

  test("when the first layout was mounted early to read its labels, which leaves nothing of it behind", async () => {
    const h = await start(`store flag = "left"

layout letter {
  slot { cover | dialogue }
}

layout cover {
  stream {
    template.dialogue #variant={flag} { text }
  }
}

scene start
  [[open letter]] MARA: Hello.
  [[open letter to cover]]
  ${NO_TEXT}
  >
  MARA: Again.
end
`);
    expect(openLayouts(h)).toEqual(["letter/dialogue"]);
    expect(mounted(h)).toEqual(expectedMounts(["letter/dialogue"]));
    expect(wordsShown(h)).toBe("dialogue: Hello.");
    await next(h);
    expect(openLayouts(h)).toEqual(["letter/cover"]);
    expect(mounted(h)).toEqual(expectedMounts(["letter/cover"]));
    await next(h);
    expect(openLayouts(h)).toEqual(["letter/dialogue"]);
    expect(mounted(h)).toEqual(expectedMounts(["letter/dialogue"]));
  });
});

describe("while the text page is open, the box the story holds stays empty behind it (I-3866)", () => {
  const boxWords = (h: Harness) => ["dialogue", "action"].flatMap((target) => drawnElements(h)(target).filter(Boolean));

  test("from the start, with both in the initial list", async () => {
    const h = await start(`define config.ui {
  layouts_initial = { "textbox", "textstream" }
}

scene start
  MARA: First.
  Second.
  [[close textstream]] MARA: Third.
end
`);
    for (const page of [["First."], ["First.", "Second."]]) {
      expect(openLayouts(h)).toEqual(["textbox/dialogue", "textstream"]);
      expect(pageWords(h)).toEqual(page);
      expect(boxWords(h)).toEqual([]);
      await next(h);
    }
    expect(openLayouts(h)).toEqual(["textbox/dialogue"]);
    expect(boxWords(h)).toEqual(["Third."]);
  });

  const TURNED = `scene start
  [[open textbox]]
  MARA: Before.
  [[open textstream]] MARA: During.
  [[close textstream]]
  ${NO_TEXT}
  >
  MARA: After.
end
`;

  test("from the line that opens the page, and after a load, until a line comes once the page has closed", async () => {
    const played = await start(TURNED);
    expect(boxWords(played)).toEqual(["Before."]);
    await next(played);
    const h = await start(TURNED, { resume: played.game.saveHere()!.data });
    for (const story of [played, h]) {
      expect(openLayouts(story)).toEqual(["textbox/dialogue", "textstream"]);
      expect(pageWords(story).at(-1)).toBe("During.");
      expect(boxWords(story)).toEqual([]);
      await next(story);
      expect(openLayouts(story)).toEqual(["textbox/dialogue"]);
      expect(boxWords(story)).toEqual([]);
      await next(story);
      expect(boxWords(story)).toEqual(["After."]);
    }
  });

  test("when the box holds a list of lines, which starts again after the page closes", async () => {
    const h = await start(`scene start
  [[open textbox to exchange]]
  MARA [left]: Before.
  [[open textstream]]
  MARA [left]: During.
  [[close textstream]]
  ${NO_TEXT}
  >
  MARA [left]: After.
end
`);
    expect(exchangeLines(h).join("")).toBe("Before.");
    await next(h);
    expect(openLayouts(h)).toEqual(["textbox/exchange", "textstream"]);
    expect(pageWords(h).at(-1)).toBe("During.");
    expect(exchangeLines(h)).toEqual([]);
    await next(h);
    expect(openLayouts(h)).toEqual(["textbox/exchange"]);
    expect(exchangeLines(h)).toEqual([]);
    await next(h);
    expect(exchangeLines(h).join("")).toBe("After.");
  });

  test("when a layout of the project's own beside the page shows a different kind of text", async () => {
    const h = await start(`layout letter {
  slot { signature | dialogue }
}

layout signature {
  text "Yours"
}

scene start
  [[open textbox to action]]
  [[open letter to dialogue]]
  [[open textstream]]
  Beside.
end
`);
    expect(openLayouts(h)).toEqual(["textbox/action", "letter/dialogue", "textstream"]);
    expect(pageWords(h)).toEqual(["Beside."]);
    expect(boxWords(h)).toEqual([]);
    expect((h.game.module.ui.state as any).attributes?.continuemark?.["data-presence"]).toBe("initial");
  });

  test.each(["variant=shout", "speaker=BUNNY"])("when the element of a layout beside the page is limited to #%s and the line is not", async (limit) => {
    const h = await start(`define character.BUNNY {
  name = "BUNNY"
}

layout note {
  dialogue #${limit} #clear { text }
}

scene start
  [[open textbox to dialogue]]
  [[open note]]
  [[open textstream]]
  MARA: Hello.
end
`);
    expect(openLayouts(h)).toEqual(["textbox/dialogue", "note", "textstream"]);
    expect(pageWords(h)).toEqual(["Hello."]);
    expect(boxWords(h)).toEqual([]);
  });

  test("and the continue mark in a list beside the page hides on a line that only the page takes", async () => {
    const h = await start(`layout talk {
  stream {
    template.dialogue {
      dialogue { text }
      continuemark { text ">" }
    }
  }
}

scene start
  [[open talk]]
  [[open textstream]]
  MARA: First.
  Beside.
end
`);
    const [mark] = (h.game.module.ui as any).elementTree.findElements("continuemark");
    expect(mark).toBeDefined();
    h.reset();
    await next(h);
    expect(pageWords(h)).toEqual(["First.", "Beside."]);
    const styles = (wire(h.messages) as any[]).filter(({ method, params }) => method === "ui/update" && params.element === mark.id && params.style);
    expect(styles.at(-1)?.params.style).toEqual({ display: "none" });
  });

  test("while a layout of the project's own that lists the line's kind turns and shows it too", async () => {
    const h = await start(`layout letter {
  slot { signature | dialogue }
}

layout signature {
  text "Yours"
}

scene start
  [[open letter]]
  [[open textstream]]
  ${NO_TEXT}
  >
  MARA: Written.
  Beside.
end
`);
    expect(openLayouts(h)).toEqual(["letter/signature", "textstream"]);
    await next(h);
    expect(openLayouts(h)).toEqual(["letter/dialogue", "textstream"]);
    expect(boxWords(h)).toEqual(["Written."]);
    await next(h);
    expect(openLayouts(h)).toEqual(["letter/dialogue", "textstream"]);
    expect(boxWords(h)).toEqual([]);
    expect(pageWords(h)).toEqual(["Written.", "Beside."]);
  });
});
