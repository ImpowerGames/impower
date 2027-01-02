import { describe, expect, test } from "vitest";
import { Game } from "../../src/game/core/classes/Game";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { collectNodes } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { idsWithClass } from "./harness/idsWithClass";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { coordinator, finishThenPress, press, tick, typed } from "./harness/reactiveDrivers";

const DRAFT_HIDE = "  (>> draft) {\n    (@hide) { opacity = 0 }\n  }";

const phoneStyle = (...parts: string[]) => `define style.phone {
${parts.join("\n")}
}
`;

const DEFS = (props: string, parts = "", extra = "", draft = DRAFT_HIDE) => `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  handset {
    stream.thread ${props} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
  }
}

${phoneStyle(draft, parts)}
${extra}
`;

const AUTO = "#advance=auto #pause=0.2s";

type Harness = ReturnType<typeof createHarness>;

const lineText = (beat: Instructions | undefined): string =>
  (beat?.text?.["dialogue"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => lineText(coordinator(h)?._instructions);

const stream = (h: Harness): any => (h.game.module.ui as any)._state.streams?.["phone/0"];

const textOf = (entry: any): string => (entry.text["dialogue"] ?? []).map((event: any) => event.text).join("");

const entries = (h: Harness): string[] => h.game.module.ui.streams.entries("phone").map(textOf);

const started = (h: Harness): string[] => {
  const all = entries(h);
  return all.slice(0, all.length - (stream(h)?.reserved ?? 0));
};

const reserved = (h: Harness): string[] => {
  const all = entries(h);
  return all.slice(all.length - (stream(h)?.reserved ?? 0));
};

const carried = (h: Harness): string[] =>
  h.game.module.ui.streams
    .entries("phone")
    .filter((entry) => entry.carried)
    .map(textOf);

const mountOf = (h: Harness): any => (h.game.module.ui as any).streams._mounted.get("phone/0")?.[0];

const ui = (h: Harness): any => h.game.module.ui as any;

const viewTexts = (h: Harness): string[] => {
  const all = h.game.module.ui.streams.entries("phone");
  return mountOf(h).entries.map((_: unknown, index: number) => (all[index] ? textOf(all[index]) : ""));
};

const wire = (messages: any[]): any[] =>
  messages.flatMap((message) =>
    message?.method === "ui/batch" ? wire(message.params.messages) : [message],
  );

const sent = (h: Harness): any[] => wire(h.messages);

const swapShows = (h: Harness): string[] =>
  h.messages
    .filter((m) => (m?.method === "ui/batch" && m?.params?.beat !== undefined) && m.params?.swap === true)
    .flatMap((m) => wire(m.params.messages))
    .filter((m) => m?.method === "ui/presence")
    .flatMap((m) => m.params.effects.filter((e: any) => e.presence === "show").map((e: any) => e.element as string));

const lastSent = (h: Harness, id: string, field: "style" | "attributes", key: string) => {
  let value: unknown;
  for (const m of sent(h)) {
    if (
      (m?.method === "ui/create" || m?.method === "ui/update") &&
      m.params?.element === id &&
      m.params[field] &&
      key in m.params[field]
    ) {
      value = m.params[field][key];
    }
  }
  return value;
};

const draftIds = (h: Harness): string[] => idsWithClass(h, "draft");

const draftText = (h: Harness): string | undefined => {
  const ids = new Set(draftIds(h));
  let text: string | undefined;
  for (const m of sent(h)) {
    if (m?.method === "ui/write-text" && !m.params?.held && (m.params?.elements ?? []).some((id: string) => ids.has(id))) {
      text = (m.params.instructions ?? []).map((i: any) => i.text).join("");
    }
  }
  return text;
};

async function play(source: string) {
  const h = createHarness(source, 0, { autoOpenAll: false });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(10);
  for (let i = 0; i < 10 && !shown(h); i += 1) {
    await tick(h, 0);
  }
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
  return h;
}

async function tickUntil(h: Harness, line: string) {
  for (let elapsed = 0; elapsed < 20000 && shown(h) !== line; elapsed += 50) {
    await tick(h, 50);
  }
  expect(shown(h)).toBe(line);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0);
  }
}

const script = (props: string, lines: string, parts = "", extra = "", draft?: string) =>
  `${DEFS(props, parts, extra, draft)}\nscene start\n  [[open phone]]\n${lines
    .trim()
    .split("\n")
    .map((line) => `  ${line.trim()}`)
    .join("\n")}\nend\n`;

const REPLY = `
MIA [receive]: slight problem
MIA [receive]: doors locked
SAM [send]: Anything you can do about it? >
MIA [receive]: maybe
MIA [receive]: could try picking it
SAM [send]: Got it. > >
MIA [receive]: later
`;

describe("a stream template with `#add=after` (I-3171)", () => {
  test("the stream holds no entry and no room for the line while it is current, the draft shows it, and the entry joins with its variant and speaker when the next beat starts", async () => {
    const h = await play(script(AUTO, REPLY));
    await tickUntil(h, "Anything you can do about it?");
    expect(entries(h)).toEqual(["slight problem", "doors locked"]);
    expect(viewTexts(h)).toEqual(["slight problem", "doors locked"]);
    await typed(h);
    expect(entries(h)).toEqual(["slight problem", "doors locked"]);
    expect(viewTexts(h)).toEqual(["slight problem", "doors locked"]);
    expect(draftText(h)).toBe("Anything you can do about it?");
    await press(h);
    await tickUntil(h, "maybe");
    expect(started(h)).toEqual(["slight problem", "doors locked", "Anything you can do about it?", "maybe"]);
    const entry = h.game.module.ui.streams.entries("phone")[2]!;
    expect({ text: textOf(entry), variant: entry.variant, speaker: entry.speaker }).toEqual({
      text: "Anything you can do about it?",
      variant: "send",
      speaker: "SAM",
    });
    expect(entry.shown).toBeUndefined();
  });

  test("with `#replace=run` the entry is the new page's first entry with no `#carry`, and leaves at the clear after that", async () => {
    const h = await play(script(`${AUTO} #replace=run`, REPLY));
    await tickUntil(h, "Anything you can do about it?");
    await finishThenPress(h);
    await tickUntil(h, "maybe");
    expect(started(h)).toEqual(["Anything you can do about it?", "maybe"]);
    expect(carried(h)).toEqual([]);
    expect(reserved(h)).toEqual(["could try picking it"]);
    await tickUntil(h, "Got it.");
    await finishThenPress(h);
    expect(shown(h)).toBe("");
    expect(entries(h)).toEqual(["Got it."]);
    expect(carried(h)).toEqual([]);
    await finishThenPress(h);
    await tickUntil(h, "later");
    expect(entries(h)).toEqual(["later"]);
  });

  test("with `#carry=1` the entry is kept through the next clear and is `@carried`", async () => {
    const h = await play(script(`${AUTO} #replace=run #carry=1`, REPLY));
    await tickUntil(h, "Anything you can do about it?");
    await finishThenPress(h);
    await tickUntil(h, "maybe");
    expect(started(h)).toEqual(["doors locked", "Anything you can do about it?", "maybe"]);
    expect(carried(h)).toEqual(["doors locked"]);
    await tickUntil(h, "Got it.");
    await finishThenPress(h);
    expect(entries(h)).toEqual(["could try picking it", "Got it."]);
    await finishThenPress(h);
    await tickUntil(h, "later");
    expect(entries(h)).toEqual(["Got it.", "later"]);
    expect(carried(h)).toEqual(["Got it."]);
    for (let i = 0; i < 20; i += 1) {
      await tick(h, 50);
    }
    const kept = mountOf(h).entries[0];
    const roots = collectNodes(kept.group);
    expect(roots.every((root: any) => lastSent(h, root.id, "attributes", "data-carried") === "")).toBe(true);
  });

  test.each([
    ["no `#stack`", AUTO],
    ["`#stack=bottom`", `${AUTO} #stack=bottom`],
  ])(
    "with no `#replace` and %s the entry joins after the entries already shown and before the next line's entry",
    async (_, props) => {
      const h = await play(script(props, REPLY));
      await tickUntil(h, "Anything you can do about it?");
      await finishThenPress(h);
      await tickUntil(h, "maybe");
      expect(started(h)).toEqual(["slight problem", "doors locked", "Anything you can do about it?", "maybe"]);
      expect(viewTexts(h)).toEqual([
        "slight problem",
        "doors locked",
        "Anything you can do about it?",
        "maybe",
        "could try picking it",
      ]);
      const children = (mountOf(h).element.children as any[]).map((child) => child.id);
      const order = mountOf(h).entries.map((view: any) => children.indexOf(collectNodes(view.group)[0]!.id));
      expect(order).toEqual([...order].sort((a: number, b: number) => a - b));
    },
  );

  test("a run the entry joins part-way through holds room for it from the run's start", async () => {
    const h = await play(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: two
MIA [receive]: three
`,
      ),
    );
    expect(shown(h)).toBe("one");
    expect(started(h)).toEqual(["one"]);
    expect(reserved(h)).toEqual(["two", "three"]);
    const room = mountOf(h).entries[1];
    await tickUntil(h, "two");
    expect(started(h)).toEqual(["one"]);
    expect(reserved(h)).toEqual(["two", "three"]);
    expect(mountOf(h).entries[1]).toBe(room);
    expect(room.reserved).toBe(true);
    await tickUntil(h, "three");
    expect(started(h)).toEqual(["one", "two", "three"]);
    expect(mountOf(h).entries[1]).toBe(room);
    expect(room.reserved).toBe(false);
  });

  test("a run that ends on the line holds no room for its entry, which joins the next run", async () => {
    const h = await play(script(AUTO, REPLY));
    expect(reserved(h)).toEqual(["doors locked"]);
    await tickUntil(h, "doors locked");
    await tickUntil(h, "Anything you can do about it?");
    expect(reserved(h)).toEqual([]);
    await finishThenPress(h);
    await tickUntil(h, "maybe");
    expect(reserved(h)).toEqual(["could try picking it"]);
  });

  test("`> >`: the first click adds the reply's entry, adds none for the beat with no words, empties the draft and waits; the second click moves on", async () => {
    const h = await play(script(`${AUTO} #replace=run`, REPLY));
    await tickUntil(h, "Anything you can do about it?");
    await finishThenPress(h);
    await tickUntil(h, "Got it.");
    expect(draftText(h)).toBe("Got it.");
    await finishThenPress(h);
    for (let i = 0; i < 20; i += 1) {
      await tick(h, 50);
    }
    expect(shown(h)).toBe("");
    expect(entries(h)).toEqual(["Got it."]);
    expect(viewTexts(h)).toEqual(["Got it."]);
    expect(draftIds(h).every((id) => lastSent(h, id, "style", "display") === "none")).toBe(true);
    const hides = sent(h).filter(
      (m) =>
        m?.method === "ui/presence" &&
        m.params.effects.some((effect: any) => effect.presence === "hide" && draftIds(h).includes(effect.element)),
    );
    expect(hides).toHaveLength(2);
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(shown(h)).toBe("");
    await press(h);
    await tickUntil(h, "later");
  });

  test("a beat with no words adds no entry to a stream with no `#add=after` template", async () => {
    const source = `define character.MIA {
  name = "MIA"
}

layout phone {
  stream.thread {
    template.bubble #kind=dialogue { text }
  }
}

scene start
  [[open phone]]
  MIA: hello > >
  MIA: again
end
`;
    const h = await play(source);
    await finishThenPress(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 50);
    }
    expect(shown(h)).toBe("");
    expect(entries(h)).toEqual(["hello"]);
    await finishThenPress(h);
    await tickUntil(h, "again");
    expect(entries(h)).toEqual(["hello", "again"]);
  });

  test("a click during a run leaves every entry that would have joined by the run's end in place", async () => {
    const h = await play(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: two
MIA [receive]: three >
MIA [receive]: four
`,
      ),
    );
    await tick(h, 10);
    expect(shown(h)).toBe("one");
    await press(h);
    expect(shown(h)).toBe("three");
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0);
    }
    expect(started(h)).toEqual(["one", "two", "three"]);
    expect(reserved(h)).toEqual([]);
    expect(mountOf(h).entries.map((view: any) => Boolean(view.reserved))).toEqual([false, false, false]);
  });

  test("a line that continues the pending line keeps it pending, and its one entry holds both parts", async () => {
    const h = await play(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: on my .. >
SAM [send]: .. way >
MIA [receive]: three
`,
      ),
    );
    await tickUntil(h, "on my");
    await finishThenPress(h);
    await tickUntil(h, "on my way");
    expect(entries(h)).toEqual(["one"]);
    await finishThenPress(h);
    await tickUntil(h, "three");
    expect(started(h)).toEqual(["one", "on my way", "three"]);
    const ids = h.game.module.ui.streams.entries("phone").map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("two `#add=after` lines in a row each join when the line after them starts", async () => {
    const h = await play(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: first >
SAM [send]: second >
MIA [receive]: three
`,
      ),
    );
    await tickUntil(h, "first");
    await finishThenPress(h);
    await tickUntil(h, "second");
    expect(started(h)).toEqual(["one", "first"]);
    await finishThenPress(h);
    await tickUntil(h, "three");
    expect(started(h)).toEqual(["one", "first", "second", "three"]);
  });
});

describe("a checkpoint, a step back and the preview with `#add=after` entries (I-3171)", () => {
  const SOURCE = script(`${AUTO} #replace=run`, REPLY);

  test("a save taken on the line after a reply loads with the reply's entry", async () => {
    const h = await play(SOURCE);
    await tickUntil(h, "Anything you can do about it?");
    await finishThenPress(h);
    await tickUntil(h, "maybe");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    const loaded = createHarness(SOURCE, 0, { autoOpenAll: false });
    await loaded.ready;
    loaded.game.context.system.previewing = undefined;
    expect(loaded.game.loadToResume(saved!.data)).toBe(true);
    loaded.game.start();
    await flushMicrotasks(10);
    expect(shown(loaded)).toBe("maybe");
    expect(started(loaded)).toEqual(["Anything you can do about it?", "maybe"]);
  });

  test("a save taken on a reply loads with no entry for it, and the entry joins when the story moves on", async () => {
    const h = await play(SOURCE);
    await tickUntil(h, "Anything you can do about it?");
    await typed(h);
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    const loaded = createHarness(SOURCE, 0, { autoOpenAll: false });
    await loaded.ready;
    loaded.game.context.system.previewing = undefined;
    expect(loaded.game.loadToResume(saved!.data)).toBe(true);
    loaded.game.start();
    await flushMicrotasks(10);
    expect(shown(loaded)).toBe("Anything you can do about it?");
    expect(entries(loaded)).toEqual(["slight problem", "doors locked"]);
    await finishThenPress(loaded);
    await tickUntil(loaded, "maybe");
    expect(started(loaded)).toEqual(["Anything you can do about it?", "maybe"]);
  });

  test("a save taken between the two waits of `> >` loads with the reply's entry, and the next click moves on", async () => {
    const h = await play(SOURCE);
    await tickUntil(h, "Anything you can do about it?");
    await finishThenPress(h);
    await tickUntil(h, "Got it.");
    await finishThenPress(h);
    expect(shown(h)).toBe("");
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    const loaded = createHarness(SOURCE, 0, { autoOpenAll: false });
    await loaded.ready;
    loaded.game.context.system.previewing = undefined;
    expect(loaded.game.loadToResume(saved!.data)).toBe(true);
    loaded.game.start();
    await flushMicrotasks(10);
    for (let i = 0; i < 5; i += 1) {
      await tick(loaded, 0);
    }
    expect(shown(loaded)).toBe("");
    expect(entries(loaded)).toEqual(["Got it."]);
    await finishThenPress(loaded);
    await tickUntil(loaded, "later");
    expect(entries(loaded)).toEqual(["later"]);
  });

  test("a step back onto a reply shows no entry for it", async () => {
    const h = await play(SOURCE);
    await tickUntil(h, "Anything you can do about it?");
    await finishThenPress(h);
    await tickUntil(h, "maybe");
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    await flushMicrotasks(10);
    expect(shown(h)).toBe("Anything you can do about it?");
    expect(entries(h)).toEqual(["slight problem", "doors locked"]);
  });

  test.each([
    ["MIA [receive]: maybe", ["Anything you can do about it?", "maybe", "could try picking it"]],
    ["SAM [send]: Anything you can do about it? >", ["slight problem", "doors locked"]],
  ] as const)("the preview on `%s` shows the entries of the lines that had ended", async (text, expected) => {
    const line = SOURCE.split("\n").findIndex((row) => row.includes(text));
    const h = createHarness(SOURCE, line, { reactive: true, autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(line);
    await flushMicrotasks(30);
    expect(entries(h)).toEqual(expected);
    if (text.startsWith("SAM")) {
      expect(viewTexts(h)).toEqual(["slight problem", "doors locked"]);
      expect(draftText(h)).toBe("Anything you can do about it?");
    }
  });
});

const MOVING = `  (>> bubble) {
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 12px" }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }`;

const presenceOf = (h: Harness, presence: "show" | "hide", ids: readonly string[]) =>
  h.heldPresence().filter((message: any) =>
    message.params.effects.some((effect: any) => effect.presence === presence && ids.includes(effect.element)),
  );

const liveWrites = (h: Harness, text: string) =>
  sent(h).filter(
    (m) =>
      m?.method === "ui/write-text" &&
      !m.params?.held &&
      (m.params?.instructions ?? []).map((i: any) => i.text).join("") === text,
  );

const rootIdsOf = (h: Harness, text: string): string[] => {
  const all = h.game.module.ui.streams.entries("phone");
  return mountOf(h).entries.flatMap((view: any, index: number) =>
    all[index] && textOf(all[index]) === text ? collectNodes(view.group).map((root: any) => root.id) : [],
  );
};

async function startHeld(source: string, until: string, composeBeats = true) {
  const h = createHarness(source, 0, {
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect(game) {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = composeBeats;
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.start();
  for (let i = 0; i < 200 && !(shown(h) === until && coordinator(h)._finishedExecution); i += 1) {
    h.releasePresence();
    h.releaseLayout();
    await tick(h, 100, 20);
  }
  expect(shown(h)).toBe(until);
  expect(coordinator(h)._finishedExecution).toBe(true);
  for (let i = 0; i < 5; i += 1) {
    h.releasePresence();
    h.releaseLayout();
    await tick(h, 0, 20);
  }
  h.reset();
  return h;
}

async function pressHeld(h: Harness) {
  await press(h, 20);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0, 20);
  }
}

async function settleHeld(h: Harness) {
  for (let i = 0; i < 10; i += 1) {
    await releaseAll(h);
    await tick(h, 100, 20);
  }
}

async function releaseAll(h: Harness) {
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(100);
}

describe("the order of an `#add=after` entry's arrival with a renderer that reports motion (I-3171)", () => {
  test("at a clear of a stream with `#swap=wait` the swap sent at the click carries the carried entries' move and the entry's arrival, held in the player behind the leaving entries' motion, then the next line starts", async () => {
    const h = await startHeld(
      script(
        `${AUTO} #replace=run #carry=1 #swap=wait`,
        `
MIA [receive]: one
MIA [receive]: two
SAM [send]: reply >
MIA [receive]: three >
`,
        MOVING,
      ),
      "reply",
    );
    const leaving = rootIdsOf(h, "one");
    expect(leaving).toHaveLength(1);
    await pressHeld(h);
    expect(shown(h)).toBe("three");
    expect(presenceOf(h, "hide", leaving)).toHaveLength(1);
    expect(presenceOf(h, "hide", draftIds(h))).toHaveLength(1);
    const arriving = rootIdsOf(h, "reply");
    expect(arriving).toHaveLength(1);
    expect(swapShows(h)).toEqual(arriving);
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(presenceSent(h, "show", rootIdsOf(h, "three"))).toEqual([]);
    expect(liveWrites(h, "three")).toEqual([]);

    await releaseAll(h);
    expect(presenceOf(h, "show", rootIdsOf(h, "three"))).toHaveLength(1);
    expect(h.startedTexts().filter(({ text }) => text === "three")).toHaveLength(1);

    await settleHeld(h);
    expect(h.startedTexts().filter(({ text }) => text === "three")).toHaveLength(1);
    expect(entries(h)).toEqual(["two", "reply", "three"]);
  });

  test("with no `#replace` the entry arrives before the next line's entry and the next line starts after both", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: reply >
MIA [receive]: three >
`,
        MOVING,
      ),
      "reply",
    );
    await pressHeld(h);
    expect(shown(h)).toBe("three");
    const arriving = rootIdsOf(h, "reply");
    expect(presenceOf(h, "hide", draftIds(h))).toHaveLength(1);
    expect(swapShows(h)).toEqual([]);
    expect(presenceOf(h, "show", arriving)).toHaveLength(1);
    expect(presenceOf(h, "show", rootIdsOf(h, "three"))).toEqual([]);
    expect(liveWrites(h, "three")).toEqual([]);
    await releaseAll(h);
    expect(presenceOf(h, "show", rootIdsOf(h, "three"))).toHaveLength(1);
    await settleHeld(h);
    expect(h.startedTexts().map(({ text }) => text)).toContain("three");
  });

  test("a reply followed by `[[clear phone]]`: the earlier entries leave and the entry is on the fresh page", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[clear phone]]
MIA [receive]: next >
`,
        MOVING,
      ),
      "Got it.",
    );
    const leaving = rootIdsOf(h, "one");
    await pressHeld(h);
    expect(presenceOf(h, "hide", leaving)).toHaveLength(1);
    for (let i = 0; i < 10; i += 1) {
      await releaseAll(h);
      await tick(h, 100, 20);
    }
    expect(started(h)[0]).toBe("Got it.");
    expect(started(h)).not.toContain("one");
    expect(viewTexts(h)[0]).toBe("Got it.");
  });
});

const MOVING_NO_LAYOUT = `  (>> bubble) {
    transition_property = "opacity, translate"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 12px" }
  }`;

const presenceSent = (h: Harness, presence: "show" | "hide", ids: readonly string[]) =>
  sent(h).filter(
    (m) =>
      m?.method === "ui/presence" &&
      m.params.effects.some((effect: any) => effect.presence === presence && ids.includes(effect.element)),
  );

const streamWrites = (h: Harness, text: string) => {
  const drafts = new Set(draftIds(h));
  return liveWrites(h, text).filter((m) => !(m.params?.elements ?? []).some((id: string) => drafts.has(id)));
};

const CONTINUED = `
SAM [send]: first >
SAM [send]: on my .. >
SAM [send]: .. way >
MIA [receive]: three
`;

describe("`#add=after` state across repeats, clears, settles and the story's end (I-3171)", () => {
  test("a click that finishes a continued line keeps the `#add=after` entry before it", async () => {
    const h = await play(script(AUTO, CONTINUED));
    await finishThenPress(h);
    await tickUntil(h, "on my");
    await finishThenPress(h);
    await tickUntil(h, "on my way");
    expect(started(h)).toEqual(["first"]);
    await press(h);
    expect(started(h)).toEqual(["first"]);
    await finishThenPress(h);
    await tickUntil(h, "three");
    expect(started(h)).toEqual(["first", "on my way", "three"]);
  });

  test("with `#replace=run` a click that finishes a continued line keeps the stream's place", async () => {
    const h = await play(script(`${AUTO} #replace=run`, CONTINUED));
    await finishThenPress(h);
    await tickUntil(h, "on my");
    await finishThenPress(h);
    await tickUntil(h, "on my way");
    await press(h);
    expect(stream(h).current).toBeGreaterThanOrEqual(0);
    await finishThenPress(h);
    await tickUntil(h, "three");
    expect(started(h)).toEqual(["on my way", "three"]);
  });

  test("a step back onto a continued line keeps the `#add=after` entry before it", async () => {
    const h = await play(script(AUTO, CONTINUED));
    await finishThenPress(h);
    await tickUntil(h, "on my");
    await finishThenPress(h);
    await tickUntil(h, "on my way");
    await finishThenPress(h);
    await tickUntil(h, "three");
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    await flushMicrotasks(10);
    expect(shown(h)).toBe("on my way");
    expect(started(h)).toEqual(["first"]);
  });

  test("with no leave and no layout move, the entry arrives before the next line's entry", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: reply >
MIA [receive]: three >
`,
        MOVING_NO_LAYOUT,
        "",
        "",
      ),
      "reply",
    );
    await pressHeld(h);
    expect(shown(h)).toBe("three");
    expect(presenceOf(h, "show", rootIdsOf(h, "reply"))).toHaveLength(1);
    expect(presenceOf(h, "show", rootIdsOf(h, "three"))).toEqual([]);
    await releaseAll(h);
    expect(presenceOf(h, "show", rootIdsOf(h, "three"))).toHaveLength(1);
  });

  test("a click during a longer run writes the joined entry's words", async () => {
    const h = await play(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: two
MIA [receive]: three
MIA [receive]: four >
`,
      ),
    );
    await tick(h, 10);
    expect(shown(h)).toBe("one");
    await press(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 0);
    }
    expect(shown(h)).toBe("four");
    expect(started(h)).toEqual(["one", "two", "three", "four"]);
    expect(streamWrites(h, "two").length).toBeGreaterThan(0);
  });

  test("a click while the old page of a stream with `#swap=wait` leaves ends the leave in the player and shows the line whole, with the joined entry in place", async () => {
    const h = await startHeld(
      script(
        `${AUTO} #replace=run #carry=1 #swap=wait`,
        `
MIA [receive]: one
MIA [receive]: two
SAM [send]: reply >
MIA [receive]: three >
`,
        MOVING,
      ),
      "reply",
    );
    await pressHeld(h);
    expect(shown(h)).toBe("three");
    expect(swapShows(h)).toEqual(rootIdsOf(h, "reply"));
    await press(h, 20);
    await flushMicrotasks(50);
    expect(sent(h).filter((m) => m?.method === "ui/end-leave")).toHaveLength(1);
    expect(shown(h)).toBe("three");
    expect(coordinator(h)._finishedExecution).toBe(true);
    expect(started(h)).toEqual(["two", "reply", "three"]);
  });

  test("restoring the text of the beat with no words leaves the `#clear` draft hidden", async () => {
    const h = await play(
      script(
        `${AUTO} #replace=run`,
        `
MIA [receive]: one
SAM [send]: Got it. > >
MIA [receive]: later
`,
      ),
    );
    await tickUntil(h, "Got it.");
    await finishThenPress(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 50);
    }
    expect(shown(h)).toBe("");
    expect(draftIds(h).every((id) => lastSent(h, id, "style", "display") === "none")).toBe(true);
    h.reset();
    await ui(h).text.restore("dialogue");
    await flushMicrotasks(20);
    expect(draftIds(h).every((id) => [undefined, "none"].includes(lastSent(h, id, "style", "display") as any))).toBe(
      true,
    );
    expect(ui(h).heldTextElements().size).toBe(0);
  });

  test("a `#clear` text element in a cast's entry counts as empty during a beat with no words", async () => {
    const source = `define character.SAM {
  name = "SAM"
}

replace layout stage {
  cast.actors {
    template.actor {
      content #kind=dialogue #clear { text }
    }
  }
}

scene start
  [[open stage]]
  SAM: Got it. > >
  SAM: Later.
end
`;
    const h = await play(source);
    await tickUntil(h, "Got it.");
    await finishThenPress(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 50);
    }
    expect(shown(h)).toBe("");
    const mount = ui(h).casts._mounted.get("stage/0")?.[0];
    const ids: string[] = [...mount.views.values()].flatMap((view: any) =>
      ui(h)
        .elementTree.entryTargets(collectNodes(view.group), "dialogue")
        .map((el: any) => el.id),
    );
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => lastSent(h, id, "style", "display") === "none")).toBe(true);
  });

  test("with `#replace=run` the page stays while an `#add=after` line that starts a run is on screen", async () => {
    const h = await play(
      script(
        `${AUTO} #replace=run`,
        `
MIA [receive]: doors locked >
SAM [send]: Anything you can do about it? >
MIA [receive]: maybe
`,
      ),
    );
    expect(entries(h)).toEqual(["doors locked"]);
    await finishThenPress(h);
    await tickUntil(h, "Anything you can do about it?");
    expect(entries(h)).toEqual(["doors locked"]);
    await finishThenPress(h);
    await tickUntil(h, "maybe");
    expect(started(h)).toEqual(["Anything you can do about it?", "maybe"]);
  });

  test("with `#replace=run` the page stays through a continued `#add=after` line", async () => {
    const h = await play(
      script(
        `${AUTO} #replace=run`,
        `
MIA [receive]: one
SAM [send]: on my .. >
SAM [send]: .. way >
MIA [receive]: three
`,
      ),
    );
    await tickUntil(h, "on my");
    expect(entries(h)).toEqual(["one"]);
    await finishThenPress(h);
    await tickUntil(h, "on my way");
    expect(entries(h)).toEqual(["one"]);
    await finishThenPress(h);
    await tickUntil(h, "three");
    expect(started(h)).toEqual(["on my way", "three"]);
  });

  test("an `#add=after` line at the end of the story joins when the story ends", async () => {
    const h = await play(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
`,
      ),
    );
    await tickUntil(h, "Got it.");
    await finishThenPress(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 50);
    }
    expect(h.game.ending).not.toBeNull();
    expect(entries(h)).toEqual(["one", "Got it."]);
    expect(viewTexts(h)).toEqual(["one", "Got it."]);
  });
});

describe("`#add=after` with a page that has not turned and the story's end under `#replace=run` (I-3171)", () => {
  test("with `#replace=run` a run that starts on an `#add=after` line holds no room on the old page", async () => {
    const h = await play(
      script(
        `${AUTO} #replace=run`,
        `
MIA [receive]: doors locked >
SAM [send]: Anything?
MIA [receive]: maybe
MIA [receive]: later >
`,
      ),
    );
    await finishThenPress(h);
    await tickUntil(h, "Anything?");
    expect(entries(h)).toEqual(["doors locked"]);
    expect(reserved(h)).toEqual([]);
    await tickUntil(h, "maybe");
    expect(started(h)).toEqual(["Anything?", "maybe"]);
    expect(reserved(h)).toEqual(["later"]);
  });

  test.each([
    ["no `#carry`", "", ["slight problem", "doors locked", "Got it."], []],
    ["`#carry=1`", " #carry=1", ["slight problem", "doors locked", "Got it."], []],
  ] as const)("with `#replace=run` and %s the story's end joins the entry after the shown page (I-3326)", async (_, carry, expected, kept) => {
    const h = await play(
      script(
        `${AUTO} #replace=run${carry}`,
        `
MIA [receive]: slight problem
MIA [receive]: doors locked
SAM [send]: Got it. >
`,
      ),
    );
    await tickUntil(h, "Got it.");
    await finishThenPress(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 50);
    }
    expect(h.game.ending).not.toBeNull();
    expect(entries(h)).toEqual(expected);
    expect(carried(h)).toEqual(kept);
  });

});

describe("a reply with no `>` under `#replace=run` (I-3171)", () => {
  test.each([
    ["a close", "[[close phone]]\nSam puts the phone away."],
    ["the story's end", ""],
  ])("with `#replace=run` a reply with no `>` that joins at %s joins the shown page (I-3326)", async (_, after) => {
    const h = await play(
      script(
        `${AUTO} #replace=run`,
        `
MIA [receive]: one
SAM [send]: Got it.
${after}
`,
      ),
    );
    await tickUntil(h, "Got it.");
    const mount = mountOf(h);
    expect(rootIdsOf(h, "one")).toHaveLength(1);
    await finishThenPress(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 50);
    }
    expect(
      mount.rendered.map((signature: string) =>
        textOf(JSON.parse(signature.slice(signature.indexOf(":", signature.indexOf(":") + 1) + 1))),
      ),
    ).toEqual(["one", "Got it."]);
  });

  test("with `#replace=run` a reply with no `>` that joins at narration joins a fresh page", async () => {
    const h = await play(
      script(
        `${AUTO} #replace=run`,
        `
MIA [receive]: one
SAM [send]: Got it.
Sam sighs.
MIA [receive]: later >
`,
      ),
    );
    await tickUntil(h, "Got it.");
    expect(rootIdsOf(h, "one")).toHaveLength(1);
    await finishThenPress(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 50);
    }
    expect(h.game.module.ui.streams.entries("phone").map(textOf)).toEqual(["Got it."]);
  });
});

describe("a run's room for continued and word-less lines (I-3171)", () => {
  test("a continued `#add=after` line that ends its run holds no room on any beat of the run", async () => {
    const h = await play(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: on my .. >>
SAM [send]: .. way >
MIA [receive]: three
`,
      ),
    );
    expect(reserved(h)).toEqual([]);
    await tickUntil(h, "on my");
    expect(reserved(h)).toEqual([]);
    await tickUntil(h, "on my way");
    expect(reserved(h)).toEqual([]);
    await finishThenPress(h);
    await tickUntil(h, "three");
    expect(started(h)).toEqual(["one", "on my way", "three"]);
  });

  test("a continued `#add=after` line whose continuation is another template's holds room on the run's earlier beats", async () => {
    const h = await play(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: first .. >>
MIA [receive]: .. second >
MIA [receive]: three
`,
      ),
    );
    expect(reserved(h)).toContain("first");
    await tickUntil(h, "first");
    expect(reserved(h)).toContain("first");
  });

  test("a beat with no words is not part of a stream's run, so the line before it waits for a click", async () => {
    const source = `layout phone {
  stream.thread ${AUTO} {
    template.note #kind=action { text }
  }
}

scene start
  [[open phone]]
  First action.
  >
  Second action. >
end
`;
    const h = createHarness(source, 0, { autoOpenAll: false });
    await h.ready;
    expect(h.errors).toEqual([]);
    h.game.context.system.previewing = undefined;
    h.game.start();
    await flushMicrotasks(10);
    for (let i = 0; i < 10 && !coordinator(h)?._instructions?.text; i += 1) {
      await tick(h, 0);
    }
    expect(Boolean(coordinator(h)._instructions.auto)).toBe(false);
  });
});

describe("a close and the story's end join the entry at once (I-3171)", () => {
  const PHONE_HIDE = `${MOVING}\n  (@hide) { opacity = 0 }`;
  const mountAt = (h: Harness, key = "phone/0"): any => ui(h).streams._mounted.get(key)?.[0];
  const renderedTexts = (mount: any): string[] =>
    (mount?.rendered ?? []).map((signature: string) =>
      textOf(JSON.parse(signature.slice(signature.indexOf(":", signature.indexOf(":") + 1) + 1))),
    );
  const outgoing = (h: Harness): string[] =>
    sent(h)
      .filter((m) => m?.method === "ui/create" && /bubble_outgoing-\d+$/.test(m.params?.element))
      .map((m) => m.params.element);
  const bubblePresence = (h: Harness) =>
    sent(h).filter(
      (m) => m?.method === "ui/presence" && m.params.effects.some((effect: any) => /bubble_/.test(effect.element)),
    );
  const destroyed = (h: Harness, id: string) =>
    sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === id);
  const emptied = (h: Harness, ids: readonly string[]) =>
    ids.every(
      (id) => lastSent(h, id, "style", "display") === "none" && lastSent(h, id, "attributes", "text") === null,
    );

  test("with `#replace=run` a close keeps the page and shows the entry complete after it before the layout's exit, with no motion of their own (I-3326)", async () => {
    const h = await startHeld(
      script(
        `${AUTO} #replace=run #carry=1`,
        `
MIA [receive]: one
MIA [receive]: two
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        PHONE_HIDE,
      ),
      "Got it.",
    );
    const layout = ui(h)._mountedLayouts.get("phone").element.id;
    const mount = mountAt(h);
    const old = [...rootIdsOf(h, "one"), ...rootIdsOf(h, "two")];
    await pressHeld(h);
    expect(old).toHaveLength(2);
    expect(old.some((id) => destroyed(h, id))).toBe(false);
    expect(renderedTexts(mount)).toEqual(["one", "two", "Got it."]);
    expect(outgoing(h)).toHaveLength(1);
    expect(lastSent(h, outgoing(h)[0]!, "style", "display")).not.toBe("none");
    expect(bubblePresence(h)).toEqual([]);
    const messages = sent(h);
    const written = messages.findIndex(
      (m) =>
        m?.method === "ui/write-text" &&
        m.params?.instant &&
        (m.params.instructions ?? []).map((i: any) => i.text).join("") === "Got it." &&
        (m.params.elements ?? []).some((id: string) => id.startsWith(outgoing(h)[0]!)),
    );
    const exit = messages.findIndex(
      (m) => m?.method === "ui/presence" && m.params.effects.some((effect: any) => effect.element === layout),
    );
    expect(written).toBeGreaterThan(-1);
    expect(exit).toBeGreaterThan(written);
  });

  test("with no `#replace` a close adds the entry after the shown ones at once", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        PHONE_HIDE,
      ),
      "Got it.",
    );
    const mount = mountAt(h);
    await pressHeld(h);
    expect(renderedTexts(mount)).toEqual(["one", "Got it."]);
    expect(bubblePresence(h)).toEqual([]);
  });

  test("with `#replace=run` and `#carry=1` the story's end keeps the page and joins the entry at once as the latest (I-3326)", async () => {
    const h = await startHeld(
      script(
        `${AUTO} #replace=run #carry=1`,
        `
MIA [receive]: one
MIA [receive]: two
SAM [send]: Got it. >
`,
        MOVING,
      ),
      "Got it.",
    );
    const old = rootIdsOf(h, "one");
    const kept = rootIdsOf(h, "two");
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    expect(renderedTexts(mountAt(h))).toEqual(["one", "two", "Got it."]);
    expect(destroyed(h, old[0]!)).toBe(false);
    expect(destroyed(h, kept[0]!)).toBe(false);
    expect(bubblePresence(h)).toEqual([]);
    const latest = collectNodes(mountOf(h).entries.at(-1).group)[0]!.id;
    expect(lastSent(h, latest, "attributes", "data-latest")).toBe("");
    expect(lastSent(h, kept[0]!, "attributes", "data-latest")).toBe(null);
    expect(carried(h)).toEqual([]);
  });

  test("at the story's end the `#clear` draft no longer shows the reply once the reply joins the thread", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
`,
        MOVING,
      ),
      "Got it.",
    );
    const drafts: string[] = draftIds(h);
    expect(drafts.length).toBeGreaterThan(0);
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    expect(renderedTexts(mountAt(h))).toEqual(["one", "Got it."]);
    expect(emptied(h, drafts)).toBe(true);
    expect(draftText(h)).toBe("");
  });

  test("a close that opens another text layout on the same beat empties the `#clear` draft at once", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]] [[open speech]] MIA: Hello.
`,
        PHONE_HIDE,
        `layout speech {\n  speakername { text }\n  content #kind=dialogue { text }\n}\n`,
      ),
      "Got it.",
    );
    expect([...ui(h)._mountedLayouts.keys()]).not.toContain("speech");
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    expect(emptied(h, drafts)).toBe(true);
    expect(presenceOf(h, "hide", drafts)).toEqual([]);
    expect(outgoing(h)).toHaveLength(1);
  });

  test("with two streams in a closing layout, both entries join at once and the draft is emptied", async () => {
    const source = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  handset {
    stream.primary ${AUTO} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
    stream.secondary ${AUTO} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
  }
}

${phoneStyle(DRAFT_HIDE, PHONE_HIDE)}
scene start
  [[open phone]]
  MIA [receive]: one
  SAM [send]: Got it. >
  [[close phone]]
  Sam puts the phone away.
end
`;
    const h = await startHeld(source, "Got it.");
    const drafts: string[] = draftIds(h);
    const mounts = [mountAt(h, "phone/0"), mountAt(h, "phone/1")];
    await pressHeld(h);
    expect(mounts.map(renderedTexts)).toEqual([
      ["one", "Got it."],
      ["one", "Got it."],
    ]);
    expect(emptied(h, drafts)).toBe(true);
    expect(bubblePresence(h)).toEqual([]);
  });
});

describe("the instant join across a save, a restore, an uncomposed close and other `#clear` elements (I-3171)", () => {
  const drafted = (h: Harness, id: string) => lastSent(h, id, "style", "display");

  test.each([
    ["no `#replace`", "", ["one", "two", "Got it."], []],
    ["`#replace=run` and `#carry=1`", " #replace=run #carry=1", ["one", "two", "Got it."], []],
  ] as const)("with %s a save taken at the story's end loads with the reply joined once and the draft empty", async (_, props, expected, kept) => {
    const source = script(
      `${AUTO}${props}`,
      `
MIA [receive]: one
MIA [receive]: two
SAM [send]: Got it. >
`,
    );
    const h = await play(source);
    await tickUntil(h, "Got it.");
    await finishThenPress(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 50);
    }
    expect(h.game.ending).not.toBeNull();
    expect(entries(h)).toEqual(expected);
    const saved = h.game.saveHere();
    expect(saved).not.toBeNull();
    const loaded = createHarness(source, 0, { autoOpenAll: false, connect: false });
    loaded.game.context.system.previewing = undefined;
    expect(loaded.game.loadToResume(saved!.data)).toBe(true);
    await loaded.reconnect();
    loaded.game.start();
    await flushMicrotasks(20);
    for (let i = 0; i < 5; i += 1) {
      await tick(loaded, 50);
    }
    expect(entries(loaded)).toEqual(expected);
    expect(carried(loaded)).toEqual(kept);
    const drafts: string[] = draftIds(loaded);
    expect(drafts).toHaveLength(1);
    expect(drafts.every((id) => drafted(loaded, id) === "none")).toBe(true);
    expect(draftText(loaded) ?? "").toBe("");
    expect(ui(loaded)._state.text?.dialogue).toBeUndefined();
  });

  test("a restore at the story's end leaves the `#clear` draft empty", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
`,
        MOVING,
      ),
      "Got it.",
    );
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    h.reset();
    await h.game.restore();
    await flushMicrotasks(20);
    expect(draftText(h) ?? "").toBe("");
    expect(drafts.every((id) => drafted(h, id) !== null)).toBe(true);
  });

  test("a close that opens no other layout empties the draft's words", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        `${MOVING}\n  (@hide) { opacity = 0 }`,
      ),
      "Got it.",
    );
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    expect(drafts.every((id) => drafted(h, id) === "none")).toBe(true);
    const writes = sent(h).filter(
      (m) =>
        m?.method === "ui/write-text" && (m.params?.elements ?? []).some((id: string) => drafts.includes(id)),
    );
    expect(writes.at(-1)?.params.instructions).toEqual([]);
  });

  test("an uncomposed close with a `using` exit keeps the joined thread while the exit plays", async () => {
    const source = `${DEFS(
      AUTO,
      "",
      `define animation.fade {
  keyframes {
    {
      opacity = "1"
    }
    {
      opacity = "0"
    }
  }
  timing {
    duration = 0.2
  }
}
`,
    )}
scene start
  [[open phone]]
  MIA [receive]: one
  SAM [send]: Got it. >
  [[close phone using fade]] Sam puts the phone away.
  Sam leaves.
end
`;
    const h = await startHeld(source, "Got it.", false);
    const mount = mountOf(h);
    await pressHeld(h);
    const created = sent(h)
      .filter((m) => m?.method === "ui/create" && /bubble_outgoing-\d+$/.test(m.params?.element))
      .map((m) => m.params.element);
    expect(created).toHaveLength(1);
    expect(sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === created[0])).toBe(false);
    expect(
      mount.rendered.map((signature: string) =>
        textOf(JSON.parse(signature.slice(signature.indexOf(":", signature.indexOf(":") + 1) + 1))),
      ),
    ).toEqual(["one", "Got it."]);
  });

  test("the story's end leaves a `#clear` element that holds no text alone", async () => {
    const source = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

define image.avatar {
  src = "avatar.png"
}

layout phone {
  handset {
    banner #clear { image }
    stream.thread ${AUTO} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
  }
}

${phoneStyle(DRAFT_HIDE, MOVING)}
scene start
  [[open phone]]
  MIA [receive]: one
  [[show banner avatar]]
  SAM [send]: Got it. >
end
`;
    const h = await startHeld(source, "Got it.");
    const banner = ui(h).findElements("banner")[0];
    expect([...ui(h).timeline.contentsOf(banner)]).toEqual(["image"]);
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    expect(drafted(h, banner.id)).not.toBe("none");
    expect([...ui(h).timeline.contentsOf(banner)]).toEqual(["image"]);
    expect(draftIds(h).every((id) => drafted(h, id) === "none")).toBe(true);
  });
});

describe("the story's end clears like the next line, and a closing layout's draft stays out of the next run (I-3171)", () => {
  const PHONE_HIDE = `${MOVING}\n  (@hide) { opacity = 0 }`;
  const textWrittenTo = (h: Harness, ids: readonly string[]): string | undefined => {
    let text: string | undefined;
    for (const m of sent(h)) {
      if (m?.method === "ui/write-text" && (m.params?.elements ?? []).some((id: string) => ids.includes(id))) {
        text = (m.params.instructions ?? []).map((i: any) => i.text).join("");
      }
    }
    return text;
  };

  test("a restore at the story's end leaves the draft empty when another layout holds an unmarked target of the same name", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
`,
        MOVING,
        `layout narrator {\n  box {\n    content #kind=dialogue { text }\n  }\n}\n`,
      ),
      "Got it.",
    );
    const drafts: string[] = draftIds(h);
    expect(ui(h).catalog.fullyMarked("dialogue")).toBe(false);
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    h.reset();
    await h.game.restore();
    await flushMicrotasks(20);
    expect(textWrittenTo(h, drafts) ?? "").toBe("");
    expect(drafts.every((id) => lastSent(h, id, "style", "display") !== null)).toBe(true);
  });

  test("a restore at the story's end keeps the words of an element that is not `#clear`", async () => {
    const source = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  handset {
    header {
      content.last_received #kind=dialogue #variant=receive { text }
    }
    stream.thread ${AUTO} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
  }
}

${phoneStyle(DRAFT_HIDE, MOVING)}
scene start
  [[open phone]]
  MIA [receive]: one
  SAM [send]: Got it. >
end
`;
    const h = await startHeld(source, "Got it.");
    const received: string[] = idsWithClass(h, "last_received");
    expect(received).toHaveLength(1);
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    h.reset();
    await h.game.restore();
    await flushMicrotasks(20);
    expect(textWrittenTo(h, received)).toBe("one");
  });

  test("a close and reopen on a beat whose run goes on leaves the closing layout's draft empty", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]] [[open phone]] MIA [receive]: fresh
SAM [send]: next >
`,
        PHONE_HIDE,
      ),
      "Got it.",
    );
    const [old] = draftIds(h);
    expect(old).toBeDefined();
    await pressHeld(h);
    expect(lastSent(h, old!, "style", "display")).toBe("none");
    expect(lastSent(h, old!, "attributes", "data-held-room")).toBeUndefined();
    expect(textWrittenTo(h, [old!]) ?? "").toBe("");
  });

  test("at the story's end the joined bubble is created and written in one beat's batch", async () => {
    const h = await startHeld(
      script(
        `${AUTO} #replace=run`,
        `
MIA [receive]: one
SAM [send]: Got it. >
`,
        MOVING,
      ),
      "Got it.",
    );
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    const root = sent(h).find(
      (m) => m?.method === "ui/create" && /bubble_outgoing-\d+$/.test(m.params?.element),
    )?.params.element as string | undefined;
    expect(root).toBeDefined();
    const together = h.messages.filter((m: any) => {
      const inner = wire([m]);
      return (
        (m?.method === "ui/batch" && m?.params?.beat !== undefined) &&
        inner.some((x) => x?.method === "ui/create" && x.params?.element === root) &&
        inner.some(
          (x) =>
            x?.method === "ui/write-text" &&
            (String(x.params?.target).startsWith(root!) ||
              (x.params?.elements ?? []).some((id: string) => id.startsWith(root!))) &&
            (x.params?.instructions ?? []).map((i: any) => i.text).join("") === "Got it.",
        )
      );
    });
    expect(together).toHaveLength(1);
  });

  test("a close that empties a `#clear` element still showing a picture ends its arrival look", async () => {
    const source = `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

define image.avatar {
  src = "avatar.png"
}

layout phone {
  handset {
    stream.thread ${AUTO} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        image
        text
      }
    }
  }
}

layout speech {
  speakername { text }
  content #kind=dialogue { text }
}

define style.phone {
  (>> draft) {
    (@initial) { opacity = 0 }
    (@hide) { opacity = 0 }
  }
${PHONE_HIDE}
}
scene start
  [[open phone]]
  MIA [receive]: one
  [[show dialogue avatar]]
  SAM [send]: Got it. >
  [[close phone]] [[open speech]] MIA: Hello.
end
`;
    const h = await startHeld(source, "Got it.");
    const draft = ui(h).findElements("draft")[0];
    expect([...ui(h).timeline.contentsOf(draft)].sort()).toEqual(["image", "text"]);
    ui(h).timeline._presence.set(draft, { presence: "show" });
    ui(h).elements.updateElement(draft, { attributes: { "data-presence": "initial" } });
    ui(h).composer.flush();
    h.reset();
    await pressHeld(h);
    expect(lastSent(h, draft.id, "attributes", "data-presence")).toBe(null);
    expect(lastSent(h, draft.id, "attributes", "text")).toBe(null);
  });
});

describe("the story's end across a step back, a reconnect and the preview (I-3171)", () => {
  const textWrittenTo = (h: Harness, ids: readonly string[]): string | undefined => {
    let text: string | undefined;
    for (const m of sent(h)) {
      if (m?.method === "ui/write-text" && (m.params?.elements ?? []).some((id: string) => ids.includes(id))) {
        text = (m.params.instructions ?? []).map((i: any) => i.text).join("");
      }
    }
    return text;
  };

  test.each([
    ["no `#replace`", "", ["one", "two", "Got it."], []],
    ["`#replace=run` and `#carry=1`", " #replace=run #carry=1", ["one", "two", "Got it."], []],
  ] as const)(
    "with %s a step back from the story's end shows the reply pending again, and moving on ends with it joined once",
    async (_, props, ended, kept) => {
      const h = await play(
        script(
          `${AUTO}${props}`,
          `
MIA [receive]: one
MIA [receive]: two >
SAM [send]: Got it. >
`,
        ),
      );
      await tickUntil(h, "two");
      await finishThenPress(h);
      await tickUntil(h, "Got it.");
      await finishThenPress(h);
      for (let i = 0; i < 10; i += 1) {
        await tick(h, 50);
      }
      expect(h.game.ending).not.toBeNull();
      expect(entries(h)).toEqual(ended);
      const back = await h.game.rollBack("beat");
      await flushMicrotasks(20);
      expect(back.moved).toBe(true);
      expect(h.game.ending).toBeNull();
      expect(entries(h)).toEqual(["one", "two"]);
      expect(Object.values(ui(h)._state.streams ?? {}).some((s: any) => s.ended)).toBe(false);
      const forward = await h.game.rollForward("beat");
      await flushMicrotasks(20);
      expect(forward.moved).toBe(true);
      expect(entries(h)).toEqual(["one", "two"]);
      expect(textWrittenTo(h, draftIds(h))).toBe("Got it.");
      await finishThenPress(h);
      for (let i = 0; i < 10; i += 1) {
        await tick(h, 50);
      }
      expect(h.game.ending).not.toBeNull();
      expect(entries(h)).toEqual(ended);
      expect(carried(h)).toEqual(kept);
      expect(draftIds(h).every((id) => lastSent(h, id, "style", "display") === "none")).toBe(true);
      expect(textWrittenTo(h, draftIds(h)) ?? "").toBe("");
    },
  );

  test.each([
    ["only `#clear` elements", ""],
    ["an unmarked element of the same name in another layout", `layout narrator {\n  box {\n    content #kind=dialogue { text }\n  }\n}\n`],
  ])("a reconnect at the story's end keeps the reply joined once and the draft empty, with %s", async (_, extra) => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
`,
        MOVING,
        extra,
      ),
      "Got it.",
    );
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    h.reset();
    await h.reconnect();
    await flushMicrotasks(20);
    const drafts: string[] = draftIds(h);
    expect(drafts).toHaveLength(1);
    expect(entries(h)).toEqual(["one", "Got it."]);
    expect(textWrittenTo(h, drafts) ?? "").toBe("");
    expect(drafts.every((id) => lastSent(h, id, "style", "display") === "none")).toBe(true);
  });

  test("the preview on the story's last line shows the reply in the draft and not yet in the thread", async () => {
    const source = script(
      `${AUTO} #replace=run #carry=1`,
      `
MIA [receive]: one
MIA [receive]: two
SAM [send]: Got it. >
`,
    );
    const line = source.split("\n").findIndex((row) => row.includes("Got it."));
    const h = createHarness(source, line, { reactive: true, autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(line);
    await flushMicrotasks(30);
    expect(entries(h)).toEqual(["one", "two"]);
    expect(textWrittenTo(h, draftIds(h))).toBe("Got it.");
  });
});

describe("the story's end on a preview of its ending, and beside the ending layout (I-3171)", () => {
  const textWrittenTo = (h: Harness, ids: readonly string[]): string | undefined => {
    let text: string | undefined;
    for (const m of sent(h)) {
      if (m?.method === "ui/write-text" && (m.params?.elements ?? []).some((id: string) => ids.includes(id))) {
        text = (m.params.instructions ?? []).map((i: any) => i.text).join("");
      }
    }
    return text;
  };

  test.each([
    ["fin", "fin"],
    ["done", "out"],
  ] as const)("the preview on a `%s` line after a reply joins the reply and empties the draft", async (word, kind) => {
    const source = script(
      `${AUTO} #replace=run #carry=1`,
      `
MIA [receive]: one
MIA [receive]: two
SAM [send]: Got it. >
${word}
`,
      MOVING,
    );
    const line = source.split("\n").findIndex((row) => row.trim() === word);
    expect(line).toBeGreaterThan(0);
    const h = createHarness(source, line, { reactive: true, autoOpenAll: false, connect: false });
    const game = h.game as any;
    h.game.setStartFrom({ file: MAIN_URI, line }, "last");
    const to = game.startAddress as number;
    const route = Game.planRoute(h.game.vm, game.program.chunks, game.routeStartOf(to), to);
    expect(route).toBeTruthy();
    h.game.patchAndSimulateRoute(route!);
    expect(h.game.simulation).toBe("success");
    expect(h.game.routeTargetEnding?.kind).toBe(kind);
    h.game.previewEnding = h.game.routeTargetEnding;
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(line);
    await flushMicrotasks(30);
    expect(entries(h)).toEqual(["one", "two", "Got it."]);
    expect(textWrittenTo(h, draftIds(h)) ?? "").toBe("");
  });

  test("a `fin` after a reply opens the ending layout with its own arrival, after the reply's beat", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
fin
`,
        MOVING,
        `override config.ui {
  ending_transition = ""
}

replace layout ending {
  panel {
    text "The End"
  }
}

override style.ending {
  transition = "opacity 0.4s"
  (@initial) { opacity = 0 }
}
`,
      ),
      "Got it.",
    );
    await pressHeld(h);
    await flushMicrotasks(20);
    expect(h.game.ending?.kind).toBe("fin");
    const ending = ui(h)._mountedLayouts.get("ending")?.element;
    expect(ending).toBeDefined();
    expect(presenceSent(h, "show", [ending.id])).toHaveLength(1);
    expect(lastSent(h, ending.id, "attributes", "data-presence")).toBe("initial");
    const batchAt = h.messages.findIndex(
      (m: any) =>
        (m?.method === "ui/batch" && m?.params?.beat !== undefined) &&
        wire([m]).some((x) => x?.method === "ui/create" && /bubble_outgoing-\d+$/.test(x.params?.element)),
    );
    const finished = h.messages.findIndex((m: any) => m?.method === "game/finished");
    expect(batchAt).toBeGreaterThan(-1);
    expect(finished).toBeGreaterThan(batchAt);
    expect(wire([h.messages[batchAt]]).some((x) => x?.method === "ui/create" && x.params?.element === ending.id)).toBe(
      false,
    );
  });
});
