import { describe, expect, test } from "vitest";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { OpenLayout } from "../../src/game/modules/ui/state/UIStateStore";
import type { StreamEntry } from "../../src/game/modules/ui/types/StreamState";
import { drawnInLayouts } from "./harness/drawnElements";
import { clickToContinue, typed } from "./harness/reactiveDrivers";
import { atRest, destroyed, fades, finish, ids, letters, lineBatches, looks, NO_BOX, openStage, play, settle } from "./harness/swapStage";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const DEFS = `define character.MARA {
  name = "MARA"
}

define character.TOM {
  name = "TOM"
}

`;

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

const started = async (source: string, resume?: string) => {
  const h = createHarness(source, 0, { reactive: true, autoOpenAll: false });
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
    const named = await played(cast("", "dialogue"), lines);
    expect(named["Three."]!.words["phone"]).toEqual(["Three.", "Two."]);
    for (const source of [cast(" #kind=dialogue", "content"), cast("", "content #kind=dialogue")]) {
      expect(await played(source, lines)).toEqual(named);
      const h = await playTo(await started(source), "Three.");
      expect(stepOf(await started(source, h.game.saveHere()!.data))).toEqual(named["Three."]);
      expect(stepOf(await previewed(source, "Three."))).toEqual(named["Three."]);
    }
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
    await shown({ layout: { note: [directive("open")] }, text: { note: [{ text: "One." }] } });
    const first = contentOf();
    while (h.releasePresence() > 0) {
      await flushMicrotasks(40);
    }
    await shown({ layout: { note: [directive("close"), directive("open")] }, text: { note: [{ text: "Two." }] } });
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
  const limited = (name: string, words: string[], element = "content #kind=dialogue") =>
    `layout ${name} {\n${words.map((word) => `  ${element} #variant=${word} { text }\n`).join("")}}\n`;

  const WORDS: [string, string, string, string][] = [
    ["duel", "left", limited("duel", ["left", "right"]), "[left]"],
    ["phone", "receive", limited("phone", ["receive", "send"]), "[receive]"],
    ["cry", "shout", limited("cry", ["shout"]), "[shout]"],
    ["duel", "left, on an element named after its kind", limited("duel", ["left", "right"], "dialogue"), "[left]"],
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
