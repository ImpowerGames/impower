import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { coordinator, finishThenPress, press, tick, typed } from "./harness/reactiveDrivers";

const DRAFT_HIDE = "style draft {\n  @hide { opacity = 0 }\n}";

const DEFS = (bubble = "", draftStyle = DRAFT_HIDE) => `define MIA as character with
  name = "MIA"
end

define SAM as character with
  name = "SAM"
end

layout phone {
  handset {
    stream.thread {
      template.dialogue.bubble.incoming #variant=receive { text }
      template.dialogue.bubble.outgoing #variant=send #add=after { text }
    }
    compose {
      dialogue.draft #variant=send #clear {
        rule
        text
      }
    }
  }
}

${draftStyle}
${bubble}
`;

const block = (lines: string) => `stream phone {\n${lines}\n}\n`;

const AUTO = "  advance = auto\n  pause = 0.2s";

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
    ["ui/beat", "ui/batch"].includes(message?.method) ? wire(message.params.messages) : [message],
  );

const sent = (h: Harness): any[] => wire(h.messages);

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

const draftIds = (h: Harness): string[] => ui(h).findIds("draft");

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

const script = (settings: string, lines: string, bubble = "", draftStyle?: string) =>
  `${DEFS(bubble, draftStyle)}\n${block(settings)}\nscene start\n  [[open phone]]\n${lines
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

  test("with `clear = run` the entry is the new page's first entry with no `carry`, and leaves at the clear after that", async () => {
    const h = await play(script(`${AUTO}\n  clear = run`, REPLY));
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

  test("with `carry = 1` the entry is kept through the next clear and is `@carried`", async () => {
    const h = await play(script(`${AUTO}\n  clear = run\n  carry = 1`, REPLY));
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
    const roots = ui(h).collectNodes(kept.group);
    expect(roots.every((root: any) => lastSent(h, root.id, "attributes", "data-carried") === "")).toBe(true);
  });

  test.each(["top", "bottom"])(
    "with `clear = never` and `stack = %s` the entry joins after the entries already shown and before the next line's entry",
    async (stack) => {
      const h = await play(script(`${AUTO}\n  stack = ${stack}`, REPLY));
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
      const order = mountOf(h).entries.map((view: any) => children.indexOf(ui(h).collectNodes(view.group)[0].id));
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
    const h = await play(script(`${AUTO}\n  clear = run`, REPLY));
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
    const source = `define MIA as character with
  name = "MIA"
end

layout phone {
  stream.thread {
    template.dialogue.bubble { text }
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
  const SOURCE = script(`${AUTO}\n  clear = run`, REPLY);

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

const MOVING = `style bubble {
  transition-property = opacity, translate, layout
  transition-duration = 0.38s
  @initial { opacity = 0; translate = 0 12px }
  @hide { opacity = 0; transition-duration = 0.22s }
}
`;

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
    all[index] && textOf(all[index]) === text ? ui(h).collectNodes(view.group).map((root: any) => root.id) : [],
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

async function leaveDraft(h: Harness, drafts: string[]) {
  const hides = presenceOf(h, "hide", drafts);
  expect(hides).toHaveLength(1);
  for (const message of hides) {
    h.game.connection.receive({ jsonrpc: "2.0", id: message.id, method: message.method, result: [] } as never);
  }
  await flushMicrotasks(100);
}

async function releaseAll(h: Harness) {
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(100);
}

describe("the order of an `#add=after` entry's arrival with a renderer that reports motion (I-3171)", () => {
  test("at a clear the leaving entries' motion ends, then the carried entries move and the entry arrives together, then the next line starts", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run\n  carry = 1`,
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
    expect(h.heldPresence().filter((m: any) => m.params.effects.some((e: any) => e.presence === "show"))).toEqual([]);
    expect(liveWrites(h, "three")).toEqual([]);

    await releaseAll(h);
    const arriving = rootIdsOf(h, "reply");
    expect(arriving).toHaveLength(1);
    expect(presenceOf(h, "show", arriving)).toHaveLength(1);
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(presenceOf(h, "show", rootIdsOf(h, "three"))).toEqual([]);
    expect(liveWrites(h, "three")).toEqual([]);

    await settleHeld(h);
    expect(liveWrites(h, "three").length).toBeGreaterThan(0);
    expect(entries(h)).toEqual(["two", "reply", "three"]);
  });

  test("with `clear = never` the entry arrives before the next line's entry and the next line starts after both", async () => {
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
    expect(presenceOf(h, "show", arriving)).toEqual([]);
    await releaseAll(h);
    expect(presenceOf(h, "show", arriving)).toHaveLength(1);
    expect(presenceOf(h, "show", rootIdsOf(h, "three"))).toEqual([]);
    expect(liveWrites(h, "three")).toEqual([]);
    await releaseAll(h);
    expect(presenceOf(h, "show", rootIdsOf(h, "three"))).toHaveLength(1);
    await settleHeld(h);
    expect(liveWrites(h, "three").length).toBeGreaterThan(0);
  });

  test("a reply followed by `[[close phone]]`: the entry joins and its arrival ends before the layout's close starts", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        MOVING,
      ),
      "Got it.",
    );
    const layout = ui(h)._mountedLayouts.get("phone").element.id;
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    expect(h.heldPresence().filter((m: any) => m.params.effects.some((e: any) => e.presence === "show"))).toEqual([]);
    await leaveDraft(h, drafts);
    const arriving = h
      .heldPresence()
      .flatMap((message: any) => message.params.effects)
      .filter((effect: any) => effect.presence === "show" && /bubble_outgoing/.test(effect.element))
      .map((effect: any) => effect.element);
    expect(arriving).toHaveLength(1);
    expect(presenceOf(h, "show", arriving)).toHaveLength(1);
    expect(presenceOf(h, "hide", [layout])).toEqual([]);
    const shows = presenceOf(h, "show", arriving);
    for (const message of shows) {
      h.game.connection.receive({ jsonrpc: "2.0", id: message.id, method: message.method, result: [] } as never);
    }
    await flushMicrotasks(100);
    expect(presenceOf(h, "hide", [layout])).toEqual([]);
    h.releaseLayout();
    await flushMicrotasks(100);
    expect(presenceOf(h, "hide", [layout])).toHaveLength(1);
    for (let i = 0; i < 10; i += 1) {
      await releaseAll(h);
      await tick(h, 100, 20);
    }
    expect(ui(h)._mountedLayouts.has("phone")).toBe(false);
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

const MOVING_NO_LAYOUT = `style bubble {
  transition-property = opacity, translate
  transition-duration = 0.38s
  @initial { opacity = 0; translate = 0 12px }
}
`;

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

  test("with `clear = run` a click that finishes a continued line keeps the stream's place", async () => {
    const h = await play(script(`${AUTO}\n  clear = run`, CONTINUED));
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

  test("a click that settles a close while the entry arrives sends no hide for the removed layout", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        MOVING,
      ),
      "Got it.",
    );
    const layout = ui(h)._mountedLayouts.get("phone").element.id;
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    await leaveDraft(h, drafts);
    const shows = h
      .heldPresence()
      .filter((message: any) =>
        message.params.effects.some((effect: any) => effect.presence === "show" && /bubble_outgoing/.test(effect.element)),
      );
    expect(shows).toHaveLength(1);
    await pressHeld(h);
    expect(sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === layout)).toBe(true);
    for (const message of shows) {
      h.game.connection.receive({ jsonrpc: "2.0", id: message.id, method: message.method, result: [] } as never);
    }
    await flushMicrotasks(100);
    expect(presenceSent(h, "hide", [layout])).toEqual([]);
  });

  test("a click that settles a clear while the old page leaves sends no arrival for the joined entry", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run\n  carry = 1`,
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
    expect(mountOf(h).awaitingLeave).toBe(true);
    await press(h, 20);
    await flushMicrotasks(50);
    expect(presenceSent(h, "show", rootIdsOf(h, "reply"))).toEqual([]);
    expect(started(h)).toEqual(["two", "reply", "three"]);
  });

  test("restoring the text of the beat with no words leaves the `#clear` draft hidden", async () => {
    const h = await play(
      script(
        `${AUTO}\n  clear = run`,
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
    const source = `define SAM as character with
  name = "SAM"
end

layout stage {
  cast.actors {
    template.actor {
      dialogue #clear { text }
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
        .entryTargets(ui(h).collectNodes(view.group), "dialogue")
        .map((el: any) => el.id),
    );
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => lastSent(h, id, "style", "display") === "none")).toBe(true);
  });

  test("with `clear = run` the page stays while an `#add=after` line that starts a run is on screen", async () => {
    const h = await play(
      script(
        `${AUTO}\n  clear = run`,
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

  test("with `clear = run` the page stays through a continued `#add=after` line", async () => {
    const h = await play(
      script(
        `${AUTO}\n  clear = run`,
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

describe("`#add=after` with a page that has not turned, the story's end under `clear = run`, and a plain close (I-3171)", () => {
  test("with `clear = run` a run that starts on an `#add=after` line holds no room on the old page", async () => {
    const h = await play(
      script(
        `${AUTO}\n  clear = run`,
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
    ["no `carry`", "", ["Got it."], []],
    ["`carry = 1`", "\n  carry = 1", ["doors locked", "Got it."], ["doors locked"]],
  ] as const)("with `clear = run` and %s the story's end joins the entry to a fresh page", async (_, carry, expected, kept) => {
    const h = await play(
      script(
        `${AUTO}\n  clear = run${carry}`,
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

  test("a close with no `@hide` and no `using` starts the next line after the entry's arrival", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
[[open notes]]
It is late. >>
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]] Sam puts the phone away.
`,
        `${MOVING_NO_LAYOUT}\nlayout notes {\n  action { text }\n}\n`,
        "",
      ),
      "Got it.",
    );
    const clock = { now: 1000 };
    h.game.context.system.now = () => clock.now;
    await pressHeld(h);
    const shows = h
      .heldPresence()
      .filter((message: any) =>
        message.params.effects.some((effect: any) => effect.presence === "show" && /bubble_outgoing/.test(effect.element)),
      );
    expect(shows).toHaveLength(1);
    expect(liveWrites(h, "Sam puts the phone away.")).toEqual([]);
    clock.now = 1600;
    await releaseAll(h);
    await settleHeld(h);
    const notes: string[] = ui(h).findIds("action");
    expect(presenceSent(h, "show", notes)).toEqual([]);
    const [write] = liveWrites(h, "Sam puts the phone away.");
    expect(write?.params.time).toBeGreaterThanOrEqual(1600);
  });
});

describe("a close joins the entry through the same bookkeeping as any other join (I-3171)", () => {
  const answer = (h: Harness, messages: any[]) => {
    for (const message of messages) {
      h.game.connection.receive({ jsonrpc: "2.0", id: message.id, method: message.method, result: [] } as never);
    }
  };

  test("with `clear = run` a close turns the page: the old entries leave, then the entry arrives, then the layout closes", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run`,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        MOVING,
      ),
      "Got it.",
    );
    const layout = ui(h)._mountedLayouts.get("phone").element.id;
    const old = rootIdsOf(h, "one");
    expect(old).toHaveLength(1);
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    const arrivals = () =>
      h
        .heldPresence()
        .filter((message: any) =>
          message.params.effects.some((effect: any) => effect.presence === "show" && /bubble_outgoing/.test(effect.element)),
        );
    const leaves = presenceOf(h, "hide", old);
    expect(leaves).toHaveLength(1);
    expect(arrivals()).toEqual([]);
    expect(presenceOf(h, "hide", [layout])).toEqual([]);
    answer(h, [...leaves, ...presenceOf(h, "hide", drafts)]);
    await flushMicrotasks(100);
    expect(sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === old[0])).toBe(true);
    expect(arrivals()).toHaveLength(1);
    expect(presenceOf(h, "hide", [layout])).toEqual([]);
    answer(h, arrivals());
    await flushMicrotasks(100);
    expect(presenceOf(h, "hide", [layout])).toEqual([]);
    h.releaseLayout();
    await flushMicrotasks(100);
    expect(presenceOf(h, "hide", [layout])).toHaveLength(1);
  });

  test("with `clear = run` the story's end turns the page: the old entries leave, then the entry arrives", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run`,
        `
MIA [receive]: one
SAM [send]: Got it. >
`,
        MOVING,
      ),
      "Got it.",
    );
    const old = rootIdsOf(h, "one");
    expect(old).toHaveLength(1);
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    const arrivals = () =>
      h
        .heldPresence()
        .filter((message: any) =>
          message.params.effects.some((effect: any) => effect.presence === "show" && /bubble_outgoing/.test(effect.element)),
        );
    const leaves = presenceOf(h, "hide", old);
    expect(leaves).toHaveLength(1);
    expect(arrivals()).toEqual([]);
    answer(h, leaves);
    await flushMicrotasks(100);
    expect(sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === old[0])).toBe(true);
    expect(arrivals()).toHaveLength(1);
    expect(viewTexts(h)).toEqual(["Got it."]);
  });

  test("with `clear = never` a close adds the entry after the shown ones and closes after its arrival", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        MOVING,
      ),
      "Got it.",
    );
    const layout = ui(h)._mountedLayouts.get("phone").element.id;
    const old = rootIdsOf(h, "one");
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    expect(presenceOf(h, "hide", old)).toEqual([]);
    await leaveDraft(h, drafts);
    const arrivals = h
      .heldPresence()
      .filter((message: any) =>
        message.params.effects.some((effect: any) => effect.presence === "show" && /bubble_outgoing/.test(effect.element)),
      );
    expect(arrivals).toHaveLength(1);
    expect(presenceOf(h, "hide", [layout])).toEqual([]);
    answer(h, arrivals);
    await flushMicrotasks(100);
    expect(presenceOf(h, "hide", [layout])).toEqual([]);
    h.releaseLayout();
    await flushMicrotasks(100);
    expect(presenceOf(h, "hide", [layout])).toHaveLength(1);
  });
});

describe("the close and story-end joins after review round 2 (I-3171)", () => {
  const answer = (h: Harness, messages: any[]) => {
    for (const message of messages) {
      h.game.connection.receive({ jsonrpc: "2.0", id: message.id, method: message.method, result: [] } as never);
    }
  };
  const outgoingShows = (h: Harness) =>
    sent(h).filter(
      (m) =>
        m?.method === "ui/presence" &&
        m.params.effects.some((effect: any) => effect.presence === "show" && /bubble_outgoing/.test(effect.element)),
    );

  test("a click that settles a `clear = run` close while the old page hides sends nothing for the removed elements afterwards", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run`,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        MOVING,
      ),
      "Got it.",
    );
    const old = rootIdsOf(h, "one");
    await pressHeld(h);
    const leaves = presenceOf(h, "hide", old);
    expect(leaves).toHaveLength(1);
    await pressHeld(h);
    const before = sent(h).length;
    answer(h, leaves);
    await flushMicrotasks(100);
    const after = sent(h).slice(before);
    expect(after.filter((m) => m?.method === "ui/presence")).toEqual([]);
    expect(after.filter((m) => m?.method === "ui/destroy" && m.params?.element === old[0])).toEqual([]);
  });

  test.each([
    ["a close", "[[close phone]]\nSam puts the phone away."],
    ["the story's end", ""],
    ["narration", "Sam sighs.\nMIA [receive]: later >"],
  ])("with `clear = run` a reply with no `>` that joins at %s joins a fresh page", async (_, after) => {
    const h = await play(
      script(
        `${AUTO}\n  clear = run`,
        `
MIA [receive]: one
SAM [send]: Got it.
${after}
`,
      ),
    );
    await tickUntil(h, "Got it.");
    const old: string[] = rootIdsOf(h, "one");
    expect(old).toHaveLength(1);
    await finishThenPress(h);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 50);
    }
    if (after.startsWith("[[close")) {
      expect(sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === old[0])).toBe(true);
    } else {
      expect(h.game.module.ui.streams.entries("phone").map(textOf)).toEqual(["Got it."]);
    }
  });

  test("with `clear = run` the story's end writes the new entry once the old page has left, marked for its initial look before its words", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run`,
        `
MIA [receive]: one
SAM [send]: Got it. >
`,
        MOVING,
      ),
      "Got it.",
    );
    const old = rootIdsOf(h, "one");
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    expect(liveWrites(h, "Got it.")).toEqual([]);
    const leaves = presenceOf(h, "hide", old);
    expect(leaves).toHaveLength(1);
    const before = sent(h).length;
    answer(h, leaves);
    await flushMicrotasks(100);
    const ids: string[] = ui(h).collectNodes(mountOf(h).entries.at(-1).group).map((root: any) => root.id);
    const messages = sent(h).slice(before);
    const marked = messages.findIndex(
      (m) =>
        (m?.method === "ui/create" || m?.method === "ui/update") &&
        ids.includes(m.params?.element) &&
        m.params?.attributes?.["data-presence"] === "initial",
    );
    const written = messages.findIndex(
      (m) => m?.method === "ui/write-text" && !m.params?.held && (m.params?.elements ?? []).some((id: string) => ids.includes(id) || id.startsWith(ids[0]!)),
    );
    expect(marked).toBeGreaterThan(-1);
    expect(written).toBeGreaterThan(marked);
  });

  test("a close that opens a text layout on the same beat still empties the `#clear` draft by its `@hide`", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]] [[open notes]] Sam puts the phone away.
`,
        `${MOVING}\nlayout notes {\n  action { text }\n}\n`,
      ),
      "Got it.",
    );
    const drafts: string[] = draftIds(h);
    expect(drafts.length).toBeGreaterThan(0);
    await pressHeld(h);
    expect(presenceOf(h, "hide", drafts)).toHaveLength(1);
  });

  test("with `carry = 1` the story's end marks the carried entry once the old page has left", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run\n  carry = 1`,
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
    const leaves = presenceOf(h, "hide", old);
    expect(leaves).toHaveLength(1);
    expect(lastSent(h, kept[0]!, "attributes", "data-carried")).toBeUndefined();
    expect(outgoingShows(h)).toEqual([]);
    answer(h, leaves);
    await flushMicrotasks(100);
    expect(lastSent(h, kept[0]!, "attributes", "data-carried")).toBe("");
    expect(outgoingShows(h)).toHaveLength(1);
  });
});

describe("the close's join after review round 2's last reviewer (I-3171)", () => {
  const answer = (h: Harness, messages: any[]) => {
    for (const message of messages) {
      h.game.connection.receive({ jsonrpc: "2.0", id: message.id, method: message.method, result: [] } as never);
    }
  };
  const CLOSE = `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`;

  test("a close that opens a dialogue layout on the same beat leaves no words in the `#clear` draft while the entry arrives", async () => {
    const h = await startHeld(
      script(
        AUTO,
        `
MIA [receive]: one
SAM [send]: Got it. >
[[close phone]] [[open speech]] MIA: Hello.
`,
        `${MOVING}\nlayout speech {\n  character_name { text }\n  dialogue { text }\n}\n`,
      ),
      "Got it.",
    );
    expect([...ui(h)._mountedLayouts.keys()]).not.toContain("speech");
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    expect(presenceOf(h, "hide", drafts)).toHaveLength(1);
    expect(
      sent(h).filter(
        (m) =>
          m?.method === "ui/presence" &&
          m.params.effects.some((effect: any) => effect.presence === "show" && /bubble_outgoing/.test(effect.element)),
      ),
    ).toEqual([]);
  });

  test("a draft with no `@hide` of its own is removed before the entry arrives at a close", async () => {
    const h = await startHeld(script(AUTO, CLOSE, MOVING, ""), "Got it.");
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    await leaveDraft(h, drafts);
    expect(drafts.every((id) => sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === id))).toBe(true);
  });

  test("a close waits for the carried entries' layout motion before it starts", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run\n  carry = 1`,
        `
MIA [receive]: one
MIA [receive]: two
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        `style bubble {\n  transition-property = opacity, layout\n  transition-duration = 0.38s\n  @hide { opacity = 0; transition-duration = 0.22s }\n}\n`,
      ),
      "Got it.",
    );
    const layout = ui(h)._mountedLayouts.get("phone").element.id;
    const old = rootIdsOf(h, "one");
    const drafts: string[] = draftIds(h);
    await pressHeld(h);
    const leaves = presenceOf(h, "hide", old);
    expect(leaves).toHaveLength(1);
    answer(h, [...leaves, ...presenceOf(h, "hide", drafts)]);
    await flushMicrotasks(100);
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(presenceOf(h, "hide", [layout])).toEqual([]);
    h.releaseLayout();
    await flushMicrotasks(100);
    expect(presenceOf(h, "hide", [layout])).toHaveLength(1);
  });

  test("the leaving page keeps `@latest` until it has left", async () => {
    const h = await startHeld(script(`${AUTO}\n  clear = run`, CLOSE, MOVING), "Got it.");
    const old = rootIdsOf(h, "one");
    await pressHeld(h);
    expect(lastSent(h, old[0]!, "attributes", "data-latest")).not.toBe(null);
    const leaves = presenceOf(h, "hide", old);
    answer(h, leaves);
    await flushMicrotasks(100);
    expect(sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === old[0])).toBe(true);
  });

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

  test("a beat with no words is not part of a stream's run, so the line before it waits for a click", async () => {
    const source = `layout phone {
  stream.thread {
    template.action.note { text }
  }
}

stream phone {
  advance = auto
  pause = 0.2s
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

describe("the close and story-end joins after review round 3 (I-3171)", () => {
  const answer = (h: Harness, messages: any[]) => {
    for (const message of messages) {
      h.game.connection.receive({ jsonrpc: "2.0", id: message.id, method: message.method, result: [] } as never);
    }
  };
  const outgoingCreated = (h: Harness) =>
    sent(h).filter((m) => m?.method === "ui/create" && /bubble_outgoing-\d+$/.test(m.params?.element));
  const outgoingShows = (h: Harness) =>
    h
      .heldPresence()
      .flatMap((m: any) => m.params.effects)
      .filter((effect: any) => effect.presence === "show" && /bubble_outgoing/.test(effect.element));
  const FADING = `style bubble {\n  transition-property = opacity, layout\n  transition-duration = 0.38s\n  @hide { opacity = 0; transition-duration = 0.22s }\n}\n`;
  const hides = (h: Harness) =>
    h.heldPresence().filter((message: any) => message.params.effects.some((effect: any) => effect.presence === "hide"));
  const renderedTexts = (h: Harness): string[] =>
    mountOf(h).rendered.map((signature: string) =>
      textOf(JSON.parse(signature.slice(signature.indexOf(":", signature.indexOf(":") + 1) + 1))),
    );

  test("with `clear = run` and no `@initial`, a close keeps the entry hidden and unwritten until the old page has left", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run\n  carry = 1`,
        `
MIA [receive]: one
MIA [receive]: two
SAM [send]: Got it. >
[[close phone]]
Sam puts the phone away.
`,
        FADING,
      ),
      "Got it.",
    );
    const old = rootIdsOf(h, "one");
    await pressHeld(h);
    const leaves = presenceOf(h, "hide", old);
    expect(leaves).toHaveLength(1);
    const created = outgoingCreated(h);
    expect(created).toHaveLength(1);
    const id = created[0].params.element;
    expect(lastSent(h, id, "style", "display")).toBe("none");
    expect(liveWrites(h, "Got it.")).toEqual([]);
    answer(h, hides(h));
    await flushMicrotasks(100);
    expect(lastSent(h, id, "style", "display")).toBe(null);
    expect(liveWrites(h, "Got it.")).toHaveLength(1);
  });

  test("a step back while the story's end turns the page leaves the old page in the stream, with nothing orphaned", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run`,
        `
MIA [receive]: one
MIA [receive]: two
SAM [send]: Got it. >
`,
        MOVING,
      ),
      "Got it.",
    );
    const old = [...rootIdsOf(h, "one"), ...rootIdsOf(h, "two")];
    await pressHeld(h);
    expect(h.game.ending).not.toBeNull();
    expect(presenceOf(h, "hide", old)).toHaveLength(1);
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    const matches = () => {
      const roots = mountOf(h).entries.flatMap((view: any) => ui(h).collectNodes(view.group).map((root: any) => root.id));
      const children = (mountOf(h).element.children as any[]).map((child: any) => child.id);
      expect(mountOf(h).awaitingLeave).toBeFalsy();
      expect(children).toEqual(roots);
      expect(renderedTexts(h)).toEqual(entries(h));
    };
    matches();
    answer(h, hides(h));
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 0, 20);
    }
    matches();
  });

  test("a settle while the story's end turns the page shows the entry at once as the stream's latest", async () => {
    const h = await startHeld(
      script(
        `${AUTO}\n  clear = run\n  carry = 1`,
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
    expect(presenceOf(h, "hide", old)).toHaveLength(1);
    ui(h).setMotion(false);
    expect(mountOf(h).awaitingLeave).toBeFalsy();
    expect(renderedTexts(h)).toEqual(["two", "Got it."]);
    await flushMicrotasks(10);
    expect(sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === old[0])).toBe(true);
    const latest = ui(h).collectNodes(mountOf(h).entries.at(-1).group)[0].id;
    expect(lastSent(h, latest, "attributes", "data-latest")).toBe("");
    expect(lastSent(h, kept[0]!, "attributes", "data-latest")).toBe(null);
    expect(lastSent(h, kept[0]!, "attributes", "data-carried")).toBe("");
    const children = () => (mountOf(h).element.children as any[]).map((child: any) => child.id);
    const before = children();
    answer(h, hides(h));
    await flushMicrotasks(100);
    expect(children()).toEqual(before);
    expect(renderedTexts(h)).toEqual(["two", "Got it."]);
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

  test("with two streams in a closing layout, neither entry arrives before the `#clear` draft has left", async () => {
    const source = `define MIA as character with
  name = "MIA"
end

define SAM as character with
  name = "SAM"
end

layout phone {
  handset {
    stream.primary {
      template.dialogue.bubble.incoming #variant=receive { text }
      template.dialogue.bubble.outgoing #variant=send #add=after { text }
    }
    stream.secondary {
      template.dialogue.bubble.incoming #variant=receive { text }
      template.dialogue.bubble.outgoing #variant=send #add=after { text }
    }
    compose {
      dialogue.draft #variant=send #clear {
        rule
        text
      }
    }
  }
}

${DRAFT_HIDE}
${MOVING}
stream phone {
${AUTO}
}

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
    await pressHeld(h);
    const hides = presenceOf(h, "hide", drafts);
    expect(hides).toHaveLength(1);
    expect(outgoingShows(h)).toEqual([]);
    answer(h, hides);
    await flushMicrotasks(100);
    expect(outgoingShows(h)).toHaveLength(2);
  });

  test("without composed beats, a settle during a close's join removes the layout without waiting on the carried entries' layout motion", async () => {
    const source = `${DEFS(
      `${MOVING}
style phone {
  @hide { opacity = 0 }
}
animation fade {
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
    )}\nstream phone {\n${AUTO}\n  clear = run\n  carry = 1\n}\n\nscene start\n  [[open phone]]\n  MIA [receive]: one\n  MIA [receive]: two\n  SAM [send]: Got it. >\n  [[close phone using fade]] Sam puts the phone away.\n  Sam leaves.\nend\n`;
    const h = await startHeld(source, "Got it.", false);
    const layout = ui(h)._mountedLayouts.get("phone").element.id;
    const old = rootIdsOf(h, "one");
    await pressHeld(h);
    const leaves = presenceOf(h, "hide", old);
    expect(leaves).toHaveLength(1);
    answer(h, hides(h));
    await flushMicrotasks(100);
    expect(h.heldLayout().length).toBeGreaterThan(0);
    ui(h).setMotion(false);
    h.releasePresence();
    await flushMicrotasks(100);
    expect(sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === layout)).toBe(true);
    const animations = sent(h).filter((m) => m?.method === "ui/animate").length;
    h.releaseLayout();
    await flushMicrotasks(100);
    expect(sent(h).filter((m) => m?.method === "ui/animate")).toHaveLength(animations);
  });
});

describe("a close's join without composed beats after review round 3's last reviewer (I-3171)", () => {
  const source = `${DEFS(
    `${MOVING}
animation fade {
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
  )}\nstream phone {\n${AUTO}\n  clear = run\n  carry = 1\n}\n\nscene start\n  [[open phone]]\n  MIA [receive]: one\n  MIA [receive]: two\n  SAM [send]: Got it. >\n  [[close phone using fade]] Sam puts the phone away.\n  Sam leaves.\nend\n`;

  test("a step back while a close with no `@hide` waits on its join keeps the reopened layout and plays no exit", async () => {
    const h = await startHeld(source, "Got it.", false);
    await pressHeld(h);
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0, 20);
    }
    expect(ui(h)._mountedLayouts.has("phone")).toBe(true);
    const layout = ui(h)._mountedLayouts.get("phone").element.id;
    const after = sent(h).length;
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(100);
    expect(ui(h)._mountedLayouts.has("phone")).toBe(true);
    const later = sent(h).slice(after);
    expect(later.filter((m) => m?.method === "ui/destroy" && m.params?.element === layout)).toEqual([]);
    expect(later.filter((m) => m?.method === "ui/animate")).toEqual([]);
  });

  test("a settle while a close with no `@hide` waits on its join removes the layout and plays no exit", async () => {
    const h = await startHeld(source, "Got it.", false);
    const layout = ui(h)._mountedLayouts.get("phone").element.id;
    await pressHeld(h);
    ui(h).setMotion(false);
    h.releasePresence();
    await flushMicrotasks(100);
    expect(ui(h)._mountedLayouts.has("phone")).toBe(false);
    expect(sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === layout)).toBe(true);
    h.releaseLayout();
    await flushMicrotasks(100);
    expect(sent(h).filter((m) => m?.method === "ui/animate")).toEqual([]);
  });
});
