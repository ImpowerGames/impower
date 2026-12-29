import { describe, expect, test } from "vitest";
import type { File } from "@impower/sparkdown/src/compiler/types";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { OpenLayout } from "../../src/game/modules/ui/state/UIStateStore";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { drawnInLayouts } from "./harness/drawnElements";
import { clickToContinue, tick, typed } from "./harness/reactiveDrivers";
import { atRest, destroyed, fades, finish, ids, letters, lineBatches, looks, NO_BOX, openStage, play, settle } from "./harness/swapStage";
import { settle as settled, shownLine, storyWays } from "./harness/storyWays";
import { compileUI, createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const DEFS = `define character.MARA {
  name = "MARA"
}

define character.TOM {
  name = "TOM"
}

`;

const HAPPY: File = {
  uri: "file:///MARA@happy.png",
  type: "image",
  name: "MARA@happy",
  ext: "png",
  src: "https://example.com/MARA@happy.png",
  text: "",
  version: 1,
  languageId: "image",
};

type Harness = ReturnType<typeof createHarness>;

interface Step {
  open: string[];
  words: Record<string, string[]>;
}

const NAMES = new Set(["MARA", "TOM"]);

const openLayouts = (h: Harness): string[] =>
  ((h.game.module.ui.state.layout ?? []) as OpenLayout[]).map(({ path, auto }) => `${path.join("/")}${auto ? " auto" : ""}`);

const beatWords = (h: Harness): string =>
  Object.entries(((h.game as any)._shownBeatOnScreen?.text ?? {}) as Record<string, { text: string }[]>)
    .filter(([target]) => !target.startsWith("speaker"))
    .flatMap(([, events]) => events.map((event) => event.text))
    .join("");

const stepOf = (h: Harness): Step => ({
  open: openLayouts(h),
  words: Object.fromEntries(
    Object.entries(drawnInLayouts(h)).flatMap(([layout, words]) => {
      const said = words.filter((text) => !NAMES.has(text));
      return said.length > 0 ? [[layout, said]] : [];
    }),
  ),
});

const story = (defs: string, lines: string) =>
  `${DEFS}${defs}
scene start
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}\n`)
  .join("")}end
`;

const started = async (source: string, resume?: string, assets?: File[]) => {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false, ...(assets ? { assets } : {}) });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  if (resume !== undefined) {
    expect(h.game.loadToResume(resume)).toBe(true);
    await h.reconnect();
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

const playTo = async (h: Harness, line: string) => {
  for (let i = 0; i < 12 && beatWords(h) !== line; i += 1) {
    await next(h);
  }
  expect(beatWords(h)).toBe(line);
  return h;
};

const played = async (source: string, lines: readonly string[]): Promise<Record<string, Step>> => {
  const h = await started(source);
  const steps: Record<string, Step> = {};
  for (const line of lines) {
    await playTo(h, line);
    steps[line] = stepOf(h);
  }
  return steps;
};

const previewed = async (source: string, line: string): Promise<Harness> => {
  const at = source.split("\n").findIndex((text) => text.endsWith(line));
  const h = createHarness(source, at, { reactive: true, autoOpenAll: false, connect: false });
  h.game.setStartFrom({ file: MAIN_URI, line: at });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await h.game.preview(MAIN_URI, at);
  await flushMicrotasks(40);
  return h;
};

const entries = (h: Harness, layout: string): string[] =>
  (h.game.module.ui.streams.entries(layout) as StreamEntry[]).map(({ text, template }) => {
    const words = Object.entries(text).filter(([target]) => !target.startsWith("speaker"));
    return `${template} ${words.map(([target, events]) => `${target}: ${events.map((event) => event.text).join("")}`).join(" ")}`;
  });

describe("a line is drawn in the content of its kind (I-3604)", () => {
  const PLACES: [string, string, string, Step][] = [
    ["the kind it names", "layout phone {\n  content #kind=note { text }\n}\n", "[[open phone]]", { open: ["phone"], words: { phone: ["Noted."] } }],
    ["the kind its layout is named after", "layout note {\n  box { content { text } }\n}\n", "", { open: ["note auto"], words: { note: ["Noted."] } }],
    [
      "the layout a component is placed in",
      "component said {\n  content { text }\n}\n\nlayout note {\n  said\n}\n",
      "",
      { open: ["note auto"], words: { note: ["Noted."] } },
    ],
    [
      "the kind on a component's use",
      "component said {\n  content { text }\n}\n\nlayout phone {\n  said #kind=note\n}\n",
      "[[open phone]]",
      { open: ["phone"], words: { phone: ["Noted."] } },
    ],
    [
      "the kind of the template around it",
      "layout phone {\n  stream {\n    template.bubble #kind=note { content { text } }\n  }\n}\n",
      "[[open phone]]",
      { open: ["phone"], words: { phone: ["Noted."] } },
    ],
    [
      "every content of the kind, whatever classes it carries",
      "layout note {\n  content.wide { text }\n  content.small #kind=note { stroke text }\n  content.other #kind=action { text }\n}\n",
      "",
      { open: ["note auto"], words: { note: ["Noted.", "Noted."] } },
    ],
  ];

  test.each(PLACES)("%s", async (_name, defs, directive, expected) => {
    expect(await played(story(defs, `${directive}\n@note: Noted.`), ["Noted."])).toEqual({ "Noted.": expected });
  });

  test("a content in the text box takes the text box's lines, and those of the kind it names", async () => {
    const box = (kind: string) => `replace layout textbox {
  content${kind} #clear { text }
  slot { dialogue | action }
}
`;
    const lines = "MARA: Speech.\nAction.\n@textbox: Boxed.";
    const kindless = await played(story(box(""), lines), ["Speech.", "Action.", "Boxed."]);
    expect(kindless["Speech."]).toEqual({ open: ["textbox/dialogue auto"], words: { dialogue: ["Speech."] } });
    expect(kindless["Action."]).toEqual({ open: ["textbox/action auto"], words: { action: ["Action."] } });
    expect(kindless["Boxed."]!.words["textbox"]).toEqual(["Boxed."]);
    const named = await played(story(box(" #kind=dialogue"), lines.split("\n").slice(0, 2).join("\n")), ["Speech.", "Action."]);
    expect(named["Speech."]!.words["textbox"]).toEqual(["Speech."]);
    expect(named["Action."]).toEqual({ open: ["textbox/action auto"], words: { action: ["Action."] } });
  });

  test("a content in a cast shows each character's own lines, in play, a saved game and the stopped preview", async () => {
    const cast = (template: string, said: string) =>
      story(
        `layout phone {\n  cast {\n    template.actor${template} {\n      ${said} { text }\n    }\n  }\n}\n`,
        "[[open phone]]\nMARA: One.\nTOM: Two.\nMARA: Three.",
      );
    const lines = ["One.", "Two.", "Three."];
    const named = await played(cast("", "content #kind=dialogue"), lines);
    expect(named["Three."]!.words["phone"]).toEqual(["Three.", "Two."]);
    for (const source of [cast(" #kind=dialogue", "content"), cast("", "content #kind=dialogue")]) {
      expect(await played(source, lines)).toEqual(named);
      const h = await playTo(await started(source), "Three.");
      expect(stepOf(await started(source, h.game.saveHere()!.data))).toEqual(named["Three."]);
      expect(stepOf(await previewed(source, "Three."))).toEqual(named["Three."]);
    }
  });

  test("a content in a cast takes no other kind's words by its class, and a `#clear` that is computed empties it", async () => {
    const cast = (template: string) => story(`store wipe = true\n\nlayout phone {\n  cast {\n    ${template}\n  }\n}\n`, "[[open phone]]\nMARA: One.\nTOM: Two.");
    const classed = await played(cast("template { content #kind=dialogue { text } content.portrait #kind=action { text } }"), ["One."]);
    expect(classed["One."]!.words["phone"]).toEqual(["One."]);
    for (const template of [
      "template { content #kind=dialogue #clear={wipe} { text } }",
      "template { content #kind=dialogue #clear={wipe} { text } }",
      "template #kind=dialogue #clear={wipe} { text }",
    ]) {
      expect((await played(cast(template), ["Two."]))["Two."]!.words["phone"], template).toEqual(["Two."]);
    }
    for (const [template, words] of [
      ["template #kind=dialogue { text }", ["One.", "Two."]],
      ["template #kind=dialogue { box { text } }", ["One.", "Two."]],
      ["template #kind=dialogue { box { content { text } } }", ["One.", "Two."]],
      ["template #kind=action { text }", undefined],
    ] as const) {
      const source = cast(template);
      const h = await playTo(await started(source), "Two.");
      expect(stepOf(h).words["phone"], template).toEqual(words);
      expect(stepOf(await started(source, h.game.saveHere()!.data)).words["phone"], `${template}, loaded`).toEqual(words);
      expect(drawnInLayouts(await previewed(source, "Two."))["phone"]?.filter((text) => !NAMES.has(text)), `${template}, preview`).toEqual(words);
    }
    const other = await played(cast("template { content #kind=dialogue { text } content.dialogue #kind=action #clear={wipe} { text } }"), ["Two."]);
    expect(other["Two."]!.words["phone"]).toEqual(["One.", "Two."]);
  });

  test.each([
    ["#clear", "content"],
    ["#clear={wipe}", "content"],
    ["#clear", "said"],
  ])("a `%s` on a %s drops the last speaker's entry whichever element of the cast's template names the kind", async (clear, element) => {
    const entriesOf = async (template: string) => {
      const defs = `store wipe = true\n\ncomponent said {\n  content { text }\n}\n\nlayout phone {\n  cast {\n    ${template}\n  }\n}\n`;
      const h = await playTo(await started(story(defs, "[[open phone]]\nMARA: One.\nTOM: Two.")), "Two.");
      const { casts, elementTree } = h.game.module.ui;
      return {
        speakers: casts.entries("phone").map(({ speaker }) => speaker),
        drawn: elementTree.searchForAll(elementTree.root!, "actor").length,
        words: stepOf(h).words["phone"],
      };
    };
    const body = element === "content" ? " { text }" : "";
    const alone = { speakers: ["TOM"], drawn: 1, words: ["Two."] };
    expect(await entriesOf(`template.actor { ${element} #kind=dialogue ${clear}${body} }`)).toEqual(alone);
    expect(await entriesOf(`template.actor #kind=dialogue { ${element} ${clear}${body} }`)).toEqual(alone);
    expect(await entriesOf(`template.actor #kind=dialogue ${clear} { ${element}${body} }`)).toEqual({
      speakers: ["MARA", "TOM"],
      drawn: 2,
      words: ["One.", "Two."],
    });
  });

  const inCast = (template: string, components = "", use = `cast {\n    ${template}\n  }`) =>
    `store fancy = false\nstore wipe = true\n\n${components}layout phone {\n  ${use}\n}\n`;
  const both = { speakers: ["MARA", "TOM"], words: ["One.", "Two."] };
  const last = { speakers: ["TOM"], words: ["Two."] };
  const emptied = { speakers: ["MARA", "TOM"], words: ["Two."] };
  const none = { speakers: [], words: undefined };
  const troupe = (template: string) => `component troupe {\n  cast {\n    ${template}\n  }\n}\n\n`;
  const either = (fancy: string, plain: string) => `if fancy then\n troupe { ${fancy} }\n else\n troupe { ${plain} }\n end`;

  const CASTS: [string, string, { speakers: string[]; words: string[] | undefined }][] = [
    ["an unmarked template beside a marked content that is not drawn", inCast("template #kind=dialogue { if fancy then\n content #clear { text }\n else\n text\n end }"), both],
    ["a marked template beside an unmarked content that is not drawn", inCast("template #kind=dialogue #clear { if fancy then\n content { text }\n else\n text\n end }"), emptied],
    ["a template whose #clear is computed beside a content that is not drawn", inCast("template #kind=dialogue #clear={wipe} { if fancy then\n content { text }\n else\n text\n end }"), emptied],
    ["a marked content in every branch of an unmarked template", inCast("template #kind=dialogue { if fancy then\n content #clear { text }\n else\n content.plain #clear { text }\n end }"), last],
    ["a component named after a kind that holds no place for it", inCast("template { dialogue }", "component dialogue {\n  box { text }\n}\n\n"), none],
    ["a text with a kind's name as its class inside a marked element", inCast("template { content.bubble #kind=dialogue #clear { text.dialogue } }"), last],
    ["a marked content in a component's slot", inCast("", troupe("template #kind=dialogue { slot }"), "troupe { content #clear { text } }"), last],
    ["a content in a component's slot whose #clear is computed", inCast("", troupe("template #kind=dialogue { slot }"), "troupe { content #clear={wipe} { text } }"), last],
    ["a content in a component's slot that names the kind itself", inCast("", troupe("template { slot }"), "troupe { content #kind=dialogue { text } }"), both],
    ["a marked content beside another use of the component that is not drawn", inCast("", troupe("template #kind=dialogue { slot }"), either("content { text }", "content #clear { text }")), last],
    ["a content whose #clear is computed beside another use that is not drawn", inCast("", troupe("template #kind=dialogue { slot }"), either("content #clear={wipe} { text }", "content #clear={fancy} { text }")), both],
    ["nothing where only another use of the component, not drawn, holds a content", inCast("", troupe("template { slot }"), either("content #kind=dialogue { text }", "box { text }")), none],
    ["the entries of a component of which no use is drawn", inCast("", troupe("template { slot }"), "if fancy then\n troupe { content #kind=dialogue { text } }\n end"), { speakers: ["MARA", "TOM"], words: undefined }],
  ];

  test.each(CASTS)("a cast keeps and empties %s", async (_name, defs, expected) => {
    const source = story(defs, "[[open phone]]\nMARA: One.\nTOM: Two.");
    const now = (h: Harness) => ({
      speakers: h.game.module.ui.casts.entries("phone").map(({ speaker }) => speaker),
      words: stepOf(h).words["phone"],
    });
    const h = await playTo(await started(source), "Two.");
    const loaded = await started(source, h.game.saveHere()!.data);
    const preview = await previewed(source, "Two.");
    expect({ played: now(h), loaded: now(loaded), preview: now(preview) }).toEqual({ played: expected, loaded: expected, preview: expected });
  });

  test.each([
    ["a marked content beside one that is not", "content #clear { text }", "content { text }", [["TOM"], ["MARA", "TOM"]]],
    ["a content beside an element that takes no line", "content { text }", "box { text }", [["MARA", "TOM"], []]],
  ])("two uses of a component, each with a class of its own, keep %s apart", async (_name, first, second, expected) => {
    const defs = `component troupe {\n  cast {\n    template { slot }\n  }\n}\n\nlayout phone {\n  troupe.a { ${first.replace("content", "content #kind=dialogue")} }\n  troupe.b { ${second.replace("content", "content #kind=dialogue")} }\n}\n`;
    const h = await playTo(await started(story(defs, "[[open phone]]\nMARA: One.\nTOM: Two.")), "Two.");
    const speakers = [0, 1].map((cast) => h.game.module.ui.casts.entries("phone", cast).map(({ speaker }) => speaker));
    expect(speakers).toEqual(expected);
  });

  test.each([
    ["a loop", "for item in items do\n troupe { content #kind=dialogue { text } }\n else\n troupe { box { text } }\n end"],
    ["a component used twice", "maybe(#items > 0) { troupe { content #kind=dialogue { text } } }\n maybe(#items == 0) { troupe { box { text } } }"],
  ])("a waiting line keeps which use of a cast %s drew for it, in a saved game too", async (_name, uses) => {
    const defs = `store items = {1}
store other = 0

function drop_items()
  items = {}
end

function bump()
  other = 1
end

component maybe(flag) {
  if flag then
    slot
  end
}

${troupe("template { slot }")}layout phone {
  stream #advance=auto #pause=0.5s {
    template #kind=dialogue { content { text } }
  }
  ${uses}
  button "Bump" @click=bump
}
`;
    const source = story(defs, "[[open phone]]\nMARA: One.\nTOM: Two.\n& drop_items()\nTOM: Three.\nAction.");
    const ways = storyWays();
    const spoken = (h: Harness) => h.game.module.ui.casts.entries("phone").map(({ speaker }) => speaker);
    const speakers = async (h: Harness) => {
      for (let i = 0; i < 200 && shownLine(h) !== "Three."; i += 1) {
        await tick(h, 50);
      }
      expect(shownLine(h)).toBe("Three.");
      return spoken(h);
    };
    const clicked = await ways.started(source);
    clicked.emitEvent("click", clicked.observedElementIds()[0]!);
    await settled(clicked);
    const loaded = await ways.resumed(source, "One.");
    await clickToContinue(loaded);
    const all = ["MARA", "TOM"];
    expect({
      played: await speakers(await ways.started(source)),
      clicked: await speakers(clicked),
      loaded: await speakers(loaded),
      preview: spoken(await ways.previewed(source, "Three.")),
    }).toEqual({ played: all, clicked: all, loaded: all, preview: all });
  });

  test.each([
    ["a cast of the layout", "cast { template { portrait { image } } }"],
    ["the cast of a component that is given the picture", "troupe.a { portrait { image } }"],
  ])("the picture that %s shows is still found after an edit to the story", async (_name, cast) => {
    const source = story(`${troupe("template { slot }")}layout phone {\n  ${cast}\n}\n`, "[[open phone]]\n[[MARA@happy]]\nMARA: One.\nTOM: Two.");
    const h = await playTo(await started(source, undefined, [HAPPY]), "One.");
    const places = () => h.game.module.ui.casts.standing("portrait", "MARA@sad").filter(({ key }) => key);
    const standing = () => places().map(({ key, shown }) => [key, shown?.assets]);
    const before = standing();
    expect(before).toEqual([["phone/0", ["MARA@happy"]]]);
    const { program, errors } = compileUI(source.replace("Two.", "Edited."), { assets: [HAPPY] });
    expect(errors).toEqual([]);
    h.game.updateProgram(program);
    expect(standing()).toEqual(before);
  });

  test("a component drawn in a cast and outside it is a place of the layout only where it is outside", async () => {
    const defs = `component badge {\n  content { text }\n}\n\n${troupe("template #kind=dialogue { slot }")}layout note {\n  troupe { badge }\n  badge\n}\n`;
    const h = await started(story(defs, "MARA: One."));
    const places = h.game.module.ui.catalog.contentPlaces("note", "line").get("layout:note") ?? [];
    expect(places).toHaveLength(1);
    expect(places[0]).toMatch(/\/1>badge\/0$/);
  });

  test("a picture that a line emptied and a later one wrote again is saved as written, also beside a marked element nothing draws", async () => {
    const defs = "component empty {\n  box { text }\n}\n\nlayout phone {\n  empty {\n    portrait #clear { image }\n  }\n  portrait.a #clear { image }\n  portrait.b { image }\n}\n";
    const source = story(defs, "[[open phone]]\n[[MARA@happy]]\nMARA: One.\nAction.\n[[MARA@happy]]\nTOM: Two.");
    const h = await playTo(await started(source, undefined, [HAPPY]), "Action.");
    const cleared = () => (h.game.module.ui.state.pictureCleared ?? []).filter((path) => path.startsWith("layout:phone@"));
    expect(cleared()).not.toEqual([]);
    await playTo(h, "Two.");
    expect(cleared()).toEqual([]);
  });

  test.each([
    ["the slot of its cast", "cast {\n    template #kind=dialogue { slot }\n  }"],
    ["the slot of its stream", "stream {\n    template #kind=dialogue { slot }\n  }"],
    ["no slot", "box { text }"],
  ])("a content handed to a component with %s is no place for its layout's own lines", async (_name, body) => {
    const defs = `component troupe {\n  ${body}\n}\n\nlayout note {\n  troupe { content #clear { text } }\n  text\n}\n`;
    const h = await playTo(await started(story(defs, "[[open note]]\n@note: Remember.\nAction.")), "Remember.");
    expect(stepOf(h).words["note"]).toEqual(["Remember."]);
    await playTo(h, "Action.");
    expect(stepOf(h).words["note"]).toEqual(["Remember."]);
  });

  test.each([
    ["with no #clear", "content #kind=dialogue { text }"],
    ["whose #clear is computed", "content #kind=dialogue #clear={fancy} { text }"],
  ])("a content in the slot of a component's cast, %s, is no place outside casts that keeps its words", async (_name, content) => {
    const fully = async (defs: string) => (await started(story(defs, "MARA: One."))).game.module.ui.clears.fully("dialogue");
    expect(await fully(inCast("", "", content))).toBe(false);
    expect(await fully(inCast("", troupe("template { slot }"), `troupe { ${content} }`))).toBe(true);
  });

  test("a class on a content takes no picture, and each entry of a cast is marked for the kind it shows", async () => {
    const template = "template #speaker=MARA { portrait.frame { image } content.portrait #kind=dialogue { text } }\n    template.actor #kind=dialogue { text }";
    const source = story(inCast(template), "[[open phone]]\n[[MARA@happy]]\nMARA: One.\nTOM: Two.");
    const happy = { uri: "file:///MARA@happy.png", type: "image", name: "MARA@happy", ext: "png", src: "https://example.com/MARA@happy.png", text: "", version: 1, languageId: "image" };
    const h = await playTo(await started(source, undefined, [happy]), "Two.");
    const { elementTree } = h.game.module.ui;
    const phone = elementTree.searchForAll(elementTree.root!, "phone")[0]!;
    const { id } = elementTree.searchForAll(phone, "content")[0]!;
    const pictures = wire(h.messages).filter(({ method, params }) => method === "ui/write-image" && params.target === "portrait");
    expect(pictures.length).toBeGreaterThan(0);
    expect(pictures.filter(({ params }) => params.elements?.includes(id))).toEqual([]);
    const marked = elementTree.displayTargetElements(phone, "dialogue").map(({ name }) => name);
    expect(marked).toEqual(expect.arrayContaining(["content portrait", "template actor"]));
  });

  test("a class on a content in a cast does not mark it as a target of that name", async () => {
    const source = story("layout phone {\n  cast {\n    template { speakername { text } content.portrait #kind=action { text } }\n  }\n}\n", "[[open phone]]\nMARA: One.");
    const h = await playTo(await started(source), "One.");
    const { elementTree } = h.game.module.ui;
    const phone = elementTree.searchForAll(elementTree.root!, "phone")[0]!;
    const { id } = elementTree.searchForAll(phone, "content")[0]!;
    const marks = wire(h.messages).filter(
      ({ method, params }) => method === "ui/update" && params.element === id && params.attributes?.["data-display-target"],
    );
    expect(marks.map(({ params }) => params.attributes["data-display-target"])).toEqual([]);
  });

  test("the function that writes to a kind reaches the content", async () => {
    const h = await started(story("layout note {\n  content { text }\n}\n", "[[open note]]\n(write note Written.)\nMARA: Speech."));
    await playTo(h, "Speech.");
    expect(stepOf(h).words["note"]).toEqual(["Written."]);
  });

  test("a line goes to the copy of a layout that opens while the one before it leaves", async () => {
    const source = story(
      `layout note {
  content { text }
}

define style.note {
  opacity = 1
  transition = "opacity 0.3s"
  (@initial) { opacity = 0 }
  (@hide) { opacity = 0 }
}
`,
      "Begin.",
    );
    const h = createHarness(source, 0, {
      reactive: true,
      autoOpenAll: false,
      holdPresence: true,
      beforeConnect: (game) => {
        game.context.system.previewing = undefined;
        game.context.system.composeBeats = true;
      },
    });
    await h.ready;
    expect(h.errors).toEqual([]);
    const shown = async (line: Record<string, unknown>) => {
      const beat = new Coordinator(h.game, { end: 0, ...line } as never);
      for (let i = 0; i < 10; i += 1) {
        await flushMicrotasks(10);
        beat.onUpdate({ deltaMS: 100 } as never);
      }
      await flushMicrotasks(20);
    };
    const reached = (words: string) =>
      wire(h.messages)
        .filter(({ method, params }) => method === "ui/write-text" && !params.held && params.instructions.some(({ text }: any) => text === words))
        .map(({ params }) => params.elements);
    const contentOf = () => h.game.module.ui.textElements("note").map(({ id }) => id);
    const directive = (control: string) => ({ control, name: "note" });
    await shown({ layout: [directive("open")], text: { note: [{ text: "One." }] } });
    const first = contentOf();
    while (h.releasePresence() > 0) {
      await flushMicrotasks(40);
    }
    await shown({ layout: [directive("close"), directive("open")], text: { note: [{ text: "Two." }] } });
    const second = contentOf();
    expect([first.length, second.length]).toEqual([1, 1]);
    expect(second).not.toEqual(first);
    expect(reached("One.")).toEqual([first]);
    expect(reached("Two.")).toEqual([second]);
  });

  test("a saved game and the stopped preview show the line as play does", async () => {
    const source = story(
      `layout note {
  content #clear { text }
}

layout phone {
  stream {
    template #kind=dialogue #variant=receive { content { text } }
  }
}
`,
      "MARA: Before.\n@note: Noted.\nMARA [receive]: Received.\nTOM [receive]: Again.\nMARA: After.",
    );
    const lines = ["Before.", "Noted.", "Received.", "Again.", "After."];
    const steps = await played(source, lines);
    expect(steps["Noted."]).toEqual({ open: ["note auto"], words: { note: ["Noted."] } });
    expect(steps["Received."]!.open).toEqual(["phone auto"]);
    expect(steps["Again."]!.words["phone"]).toEqual(["Received.", "Again."]);
    for (const [index, line] of lines.entries()) {
      const h = await started(source);
      await playTo(h, line);
      const loaded = await started(source, h.game.saveHere()!.data);
      expect({ way: "loaded", line, ...stepOf(loaded) }).toEqual({ way: "loaded", line, ...steps[line] });
      const after = lines[index + 1];
      if (after) {
        await next(loaded);
        expect({ way: "played on", after, ...stepOf(loaded) }).toEqual({ way: "played on", after, ...steps[after] });
      }
      expect({ way: "previewed", line, ...stepOf(await previewed(source, line)) }).toEqual({ way: "previewed", line, ...steps[line] });
    }
  });
});

describe("the built-in layouts written with content behave as they do now (I-3604)", () => {
  const DIALOGUE = `replace layout dialogue {
  speakerinfo {
    speakername #clear { stroke text }
    speakerparen #clear { stroke text }
  }
  content #clear { stroke text }
}
`;

  const EXCHANGE = `replace layout exchange {
  exchangenames {
    speakername.exchangename #variant=left { stroke text }
    speakername.exchangename #variant=right { stroke text }
  }
  stream.exchangelines #advance=auto {
    template.exchangeline #kind=dialogue #variant=left { content { stroke text } }
    template.exchangeline #kind=dialogue #variant=right { content { stroke text } }
  }
}
`;

  const CHAT = `replace layout chat {
  chatwindow {
    stream.chatthread #advance=auto #stack=bottom {
      template.chatmessage #kind=dialogue {
        chatbody {
          chatname { speakername { text } }
          chatbubble { chattext { content { text } } }
        }
      }
      template.chatnote #kind=action { content { text } }
    }
  }
}
`;

  const LINES = `MARA: One.
Two.
MARA [left]: Three.
TOM [right]: Four.
MARA [shout]: Five.
[[open chat]]
MARA: Six.
Seven.
TOM: Eight.
[[close chat]]
MARA: Nine.`;

  test.each([
    ["closed", ""],
    ["held open", "[[open textbox]]\n"],
  ])("with the text box %s, every line opens and closes the same layouts, makes the same entries and waits for the same clicks", async (_box, directive) => {
    const run = async (defs: string) => {
      const h = await started(story(defs, `${directive}${LINES}`));
      const steps = [];
      for (let i = 0; i < 12; i += 1) {
        const words = Object.entries(stepOf(h).words).map(([layout, said]) => [layout, [...new Set(said)]]);
        steps.push({
          beat: beatWords(h),
          open: openLayouts(h),
          words: Object.fromEntries(words),
          exchange: entries(h, "textbox/exchange"),
          chat: entries(h, "chat"),

        });
        if (beatWords(h) === "Nine.") {
          return steps;
        }
        await next(h);
      }
      throw new Error("the story did not reach its last line");
    };
    const now = await run("");
    expect(now.map(({ beat }) => beat)).toContain("Eight.");
    expect(now.some(({ exchange }) => exchange.length === 2)).toBe(true);
    expect(now.some(({ chat }) => chat.length > 0)).toBe(true);
    expect(await run(`${DIALOGUE}\n${EXCHANGE}\n${CHAT}`)).toEqual(now);
  });
});

describe("a bracketed word takes a line to the author's layout limited to it (I-3604)", () => {
  const limited = (name: string, words: string[]) =>
    `layout ${name} {\n${words.map((word) => `  content #kind=dialogue #variant=${word} { text }\n`).join("")}}\n`;

  const WORDS: [string, string, string, string][] = [
    ["duel", "left", limited("duel", ["left", "right"]), "[left]"],
    ["phone", "receive", limited("phone", ["receive", "send"]), "[receive]"],
    ["cry", "shout", limited("cry", ["shout"]), "[shout]"],
  ];

  test.each(WORDS)("`%s` opens alone for %s, with the text box closed and held open", async (layout, _word, defs, word) => {
    const lines = `MARA: Before.\nMARA ${word}: Taken.\nMARA: After.`;
    const names = ["Before.", "Taken.", "After."];
    const closed = await played(story(defs, lines), names);
    expect(closed).toEqual({
      "Before.": { open: ["textbox/dialogue auto"], words: { dialogue: ["Before."] } },
      "Taken.": { open: [`${layout} auto`], words: { [layout]: ["Taken."] } },
      "After.": { open: ["textbox/dialogue auto"], words: { dialogue: ["After."] } },
    });
    const held = await played(story(defs, `[[open textbox]]\n${lines}`), names);
    expect(held).toEqual({
      "Before.": { open: ["textbox/dialogue"], words: { dialogue: ["Before."] } },
      "Taken.": { open: ["textbox/dialogue", `${layout} auto`], words: { [layout]: ["Taken."] } },
      "After.": { open: ["textbox/dialogue"], words: { dialogue: ["After."] } },
    });
  });

  test("the held text box is empty beside the line in a saved game and in the stopped preview, and a loaded game plays on", async () => {
    const source = story(limited("duel", ["left"]), "[[open textbox]]\nMARA: Before.\nMARA [left]: Taken.\nMARA: After.");
    const taken = { open: ["textbox/dialogue", "duel auto"], words: { duel: ["Taken."] } };
    const h = await started(source);
    await playTo(h, "Taken.");
    expect(drawnInLayouts(h)).toEqual(taken.words);
    const loaded = await started(source, h.game.saveHere()!.data);
    expect(stepOf(loaded)).toEqual(taken);
    expect(drawnInLayouts(loaded)).toEqual(taken.words);
    await next(loaded);
    expect(stepOf(loaded)).toEqual({ open: ["textbox/dialogue"], words: { dialogue: ["After."] } });
    expect(stepOf(await previewed(source, "Taken."))).toEqual(taken);
    expect(stepOf(await previewed(source, "After."))).toEqual({ open: ["textbox/dialogue"], words: { dialogue: ["After."] } });
  });

  test.each(["", "[[open textbox]]\n"])("and keeps the words of its other word beside them, in a saved game and in the stopped preview too (%j)", async (held) => {
    const duel = "layout duel {\n  content.first #kind=dialogue #variant=left { text }\n  content.second #kind=dialogue #variant=right { text }\n}\n";
    const source = story(duel, `${held}MARA: Before.\nMARA [left]: Taken.\nTOM [right]: Answered.\nMARA: After.`);
    const h = await started(source);
    await playTo(h, "Answered.");
    const both = { duel: ["Taken.", "Answered."] };
    expect(drawnInLayouts(h)).toEqual(both);
    expect({ way: "loaded", words: drawnInLayouts(await started(source, h.game.saveHere()!.data)) }).toEqual({ way: "loaded", words: both });
    expect({ way: "previewed", words: drawnInLayouts(await previewed(source, "Answered.")) }).toEqual({ way: "previewed", words: both });
  });

  test("and only that line's own words pass the held text box, not what a script writes beside or after it", async () => {
    const box = "replace layout textbox {\n  note { text }\n  slot { dialogue | action }\n}\n";
    const beside = await played(story(`${box}\n${limited("duel", ["left"])}`, "[[open textbox]]\nMARA [left]: Taken. (write note Side.)"), ["Taken. "]);
    expect(beside["Taken. "]!.words).toEqual({ textbox: ["Side."], duel: ["Taken. "] });
    const h = await started(story(limited("duel", ["left"]), "[[open textbox]]\nMARA [left]: Taken."));
    await playTo(h, "Taken.");
    const beat = new Coordinator(h.game, { end: 0, writes: { dialogue: [{ control: "show", text: "Written." }] } } as never);
    beat.onUpdate({ deltaMS: 100 } as never);
    await flushMicrotasks(40);
    expect(stepOf(h).words).toEqual({ duel: ["Written."], dialogue: ["Written."] });
    const source = story(limited("duel", ["left"]), "[[open textbox]]\nMARA [left]: Taken.\n(write dialogue Written.)\n@note: Noted.");
    const following = await playTo(await started(source), "Noted.");
    const loaded = await started(source, following.game.saveHere()!.data);
    const written = { dialogue: ["Written."] };
    expect({ played: stepOf(following).words, loaded: stepOf(loaded).words }).toEqual({ played: written, loaded: written });
  });

  test("and a cast in the text box it passed keeps the last line's speaker and word", async () => {
    const box = "replace layout dialogue {\n  cast {\n    template #kind=dialogue { content { text } }\n  }\n}\n";
    const h = await started(story(`${box}\n${limited("duel", ["left"])}`, "[[open textbox]]\nMARA: Before.\nTOM [left]: Taken."));
    await playTo(h, "Taken.");
    expect(h.game.module.ui.casts.entries("dialogue").map(({ speaker, variant }) => [speaker, variant])).toEqual([["MARA", undefined]]);
    expect(Object.entries(h.game.module.ui.state.casts!).map(([key, { latest }]) => [key, latest])).toEqual([["textbox/dialogue/0", "MARA"]]);
  });

  test("and a layout the line passed keeps none of its words in the saved game", async () => {
    const defs = `replace layout dialogue {
  content #clear { text }
  content.echo #kind=dialogue #variant=left { text }
}

layout note {
  content { text }
}

layout duel {
  content #kind=dialogue #variant=left #clear { text }
}
`;
    const h = await started(story(defs, "[[open duel]]\n[[open textbox]]\nMARA [left]: Taken.\n@note: Noted."));
    await playTo(h, "Noted.");
    expect(h.game.module.ui.state.lineText).toBeUndefined();
  });

  test("in the text box when the author's own text box lists it", async () => {
    const defs = `replace layout textbox {
  textbox { slot { dialogue | duel } }
}

${limited("duel", ["left"])}`;
    const lines = "MARA: Before.\nMARA [left]: Taken.";
    expect((await played(story(defs, lines), ["Taken."]))["Taken."]).toEqual({ open: ["textbox/duel auto"], words: { duel: ["Taken."] } });
    expect((await played(story(defs, `[[open textbox]]\n${lines}`), ["Taken."]))["Taken."]).toEqual({
      open: ["textbox/duel"],
      words: { duel: ["Taken."] },
    });
  });

  test("ahead of the author's replacement of a built-in layout limited to the same word", async () => {
    const defs = `replace layout exchange {\n  content #kind=dialogue #variant=left { text }\n}\n\n${limited("duel", ["left"])}`;
    expect((await played(story(defs, "MARA [left]: Taken."), ["Taken."]))["Taken."]).toEqual({
      open: ["duel auto"],
      words: { duel: ["Taken."] },
    });
  });

  test("but not from chat while the story holds it open", async () => {
    const steps = await played(story(limited("phone", ["receive"]), "[[open chat]]\nMARA [receive]: Taken."), ["Taken."]);
    expect(steps["Taken."]!.open).toEqual(["chat"]);
    expect(steps["Taken."]!.words).toHaveProperty("chat");
  });

  test("but not from the text page while it is open", async () => {
    const steps = await played(story(limited("phone", ["receive"]), "[[open textstream]]\nMARA [receive]: Taken."), ["Taken."]);
    expect(steps["Taken."]!.open).toEqual(["textstream"]);
  });

  test("but not from an author's layout the story opened that holds the line", async () => {
    const defs = `layout talk {\n  content #kind=dialogue { text }\n}\n\n${limited("phone", ["receive"])}`;
    expect((await played(story(defs, "[[open talk]]\nMARA [receive]: Taken."), ["Taken."]))["Taken."]).toEqual({
      open: ["talk"],
      words: { talk: ["Taken."] },
    });
  });

  test("and a cue with no brackets, or a word no layout is limited to, goes where it does now", async () => {
    const lines = "MARA: Plain.\nMARA [whisper]: Soft.\nMARA [left]: Aside.";
    const names = ["Plain.", "Soft.", "Aside."];
    const phone = limited("phone", ["receive"]);
    for (const directive of ["", "[[open textbox]]\n"]) {
      const now = await played(story("", `${directive}${lines}`), names);
      expect(await played(story(phone, `${directive}${lines}`), names)).toEqual(now);
      expect(now["Soft."]!.open).toEqual([`textbox/dialogue${directive ? "" : " auto"}`]);
    }
  });

  test("for as long as lines carry the word", async () => {
    const source = story(limited("duel", ["left"]), "[[open textbox]]\nMARA [left]: Taken.\nMARA [left]: Again.");
    const steps = await played(source, ["Taken.", "Again."]);
    expect(steps["Again."]).toEqual({ open: ["textbox/dialogue", "duel auto"], words: { duel: ["Again."] } });
  });
});

describe("the words of a line in an element with `#swap=wait` (I-3604, I-3802)", () => {
  const swapping = (element: string) => `${NO_BOX}
store shown = false

${fades("badge", "plate")}

layout main {
  spot #swap=wait {
    if shown then
      badge { ${element} #clear { text } }
    else
      plate { text "?" }
    end
  }
  caption #clear { text }
}
`;

  const writes = (messages: any[], elements: string[]) =>
    wire(messages).filter(
      (m: any) =>
        m?.method === "ui/write-text" &&
        m.params.instructions.length > 0 &&
        (m.params.elements ?? []).some((id: string) => elements.some((element) => id.startsWith(element))),
    );

  test.each(["note", "content #kind=note"])("start in `%s` once the old content is gone", async (element) => {
    const h = await openStage(swapping(element));
    await play(h, { text: { caption: letters("One.") } });
    await settle(h);
    const [old] = ids(h, "plate");
    setGlobal(h.game.vm, "shown", true);
    h.reset();
    await play(h, { text: { note: letters("In."), caption: letters("Out.") } });
    const taker = ids(h, element.split(" ")[0]!);
    expect(taker).toHaveLength(1);
    const [first] = lineBatches(h);
    expect(looks([first])).toContainEqual([old, "hide"]);
    expect(writes([first], ids(h, "caption"))).toHaveLength(1);
    expect(writes(h.messages, taker)).toEqual([]);
    expect(destroyed(h.messages)).not.toContain(old);
    h.reset();
    await finish(h, "hide");
    const second = lineBatches(h)[0];
    expect(destroyed([second])).toContain(old);
    expect(writes([second], taker)).toHaveLength(1);
    await settle(h);
    expect(atRest(h)).toEqual([]);
  });
});

describe("the name and the classes of an ordinary element (I-3605)", () => {
  test("a kind's name as a class takes no line, so the line goes to its own layout", async () => {
    const board = `layout board {
  frame.dialogue { text }
}
`;
    const steps = await played(story(board, `[[open board]]
      MARA: Spoken.`), ["Spoken."]);
    expect(steps["Spoken."]).toEqual({ open: ["board", "textbox/dialogue auto"], words: { dialogue: ["Spoken."] } });
  });

  test("a name no layout has still takes the lines written with it, by name and by class", async () => {
    const board = `layout board {
  note { text }
  frame.caption { text }
}
`;
    const steps = await played(story(board, `[[open board]]
      @note: Noted.
      @caption: Captioned.`), ["Noted.", "Captioned."]);
    expect(steps["Noted."]).toEqual({ open: ["board"], words: { board: ["Noted."] } });
    expect(steps["Captioned."]!.words["board"]).toContain("Captioned.");
  });

  test.each([
    ["#clear", ""],
    ["#clear={flag}", "store flag = true\n\n"],
  ])("%s on an element with a kind's name as a class empties it on the next line", async (mark, flag) => {
    const heard = async (name: string) => {
      const board = `${flag}layout board {
  frame.${name} ${mark} { text }
}
`;
      const steps = await played(story(board, `[[open board]]
      @frame: Framed.
      MARA: Spoken.`), ["Framed.", "Spoken."]);
      return [steps["Framed."]!.words, steps["Spoken."]!.words];
    };
    expect(await heard("action")).toEqual([{ board: ["Framed."] }, { dialogue: ["Spoken."] }]);
    expect(await heard("plain")).toEqual(await heard("action"));
  });

  test("an unmarked element with a kind's name as a class keeps none of that kind's words in a save", async () => {
    const saved = async (name: string) => {
      const main = `replace layout main {
  frame.${name} { text "Still" }
  textbox {
    content #kind=action #clear { text }
    content #kind=dialogue #clear { text }
  }
}
`;
      const h = await started(story(main, `An action line.
      MARA: Spoken.`));
      await playTo(h, "Spoken.");
      return Object.keys(h.game.module.ui.state.text ?? {});
    };
    expect(await saved("action")).not.toContain("action");
    expect(await saved("action")).toEqual(await saved("plain"));
  });
});
