import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { collectNodes } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { idsWithClass } from "./harness/idsWithClass";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { coordinator, finishThenPress, press, tick } from "./harness/reactiveDrivers";

const FROM = "data-stream-from";

const ORIGIN = "data-stream-origin";

const source = (props: string, lines: string, styles = "") => `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  handset {
    stream.thread #advance=auto #pause=0.2s ${props} {
      template.bubble.incoming #kind=dialogue #variant=receive { text }
      template.bubble.outgoing #kind=dialogue #variant=send #add=after #from=draft { text }
    }
    compose {
      content.draft #kind=dialogue #variant=send #clear {
        rule
        text
      }
    }
  }
}

define style.phone {
  (>> draft) {
    (@hide) { opacity = 0 }
  }
  (>> bubble) {
    transition_property = "opacity, translate, layout"
    transition_duration = "0.38s"
    (@initial) { opacity = 0, translate = "0 12px" }
    (@hide) { opacity = 0, transition_duration = "0.22s" }
  }
}

${styles}

scene start
  [[open phone]]
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

type Harness = ReturnType<typeof createHarness>;

const lineText = (beat: Instructions | undefined): string =>
  (beat?.text?.["dialogue"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => lineText(coordinator(h)?._instructions);

const ui = (h: Harness): any => h.game.module.ui as any;

const textOf = (entry: any): string => (entry.text["dialogue"] ?? []).map((event: any) => event.text).join("");

const entries = (h: Harness): string[] => h.game.module.ui.streams.entries("phone").map(textOf);

const mountOf = (h: Harness): any => ui(h).streams._mounted.get("phone/0")?.[0];

const wire = (messages: any[]): any[] =>
  messages.flatMap((message) =>
    message?.method === "ui/batch" ? wire(message.params.messages) : [message],
  );

const sent = (h: Harness): any[] => wire(h.messages);

const marks = (h: Harness, attribute: string) =>
  sent(h).flatMap((m) =>
    (m?.method === "ui/create" || m?.method === "ui/update") && m.params?.attributes?.[attribute] != null
      ? [{ element: m.params.element as string, value: m.params.attributes[attribute] as string }]
      : [],
  );

const swapped = (h: Harness, attribute: string): string[] =>
  h.messages
    .filter((m) => (m?.method === "ui/batch" && m?.params?.beat !== undefined) && m.params?.swap === true)
    .flatMap((m) => wire(m.params.messages))
    .flatMap((m) =>
      (m?.method === "ui/create" || m?.method === "ui/update") && m.params?.attributes?.[attribute] != null
        ? [m.params.element as string]
        : [],
    );

const draftIds = (h: Harness): string[] => idsWithClass(h, "draft");

const rootIdsOf = (h: Harness, text: string): string[] => {
  const all = h.game.module.ui.streams.entries("phone");
  return mountOf(h).entries.flatMap((view: any, index: number) =>
    all[index] && textOf(all[index]) === text ? collectNodes(view.group).map((root: any) => root.id) : [],
  );
};

const liveWrites = (h: Harness, text: string) =>
  sent(h).filter(
    (m) =>
      m?.method === "ui/write-text" &&
      !m.params?.held &&
      (m.params?.instructions ?? []).map((i: any) => i.text).join("") === text,
  );

async function startHeld(script: string, until: string) {
  const h = createHarness(script, 0, {
    autoOpenAll: false,
    holdPresence: true,
    holdLayout: true,
    beforeConnect(game) {
      game.context.system.previewing = undefined;
      game.context.system.composeBeats = true;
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
  for (let i = 0; i < 5; i += 1) {
    h.releasePresence();
    h.releaseLayout();
    await tick(h, 0, 20);
  }
  h.reset();
  return h;
}

async function releaseAll(h: Harness) {
  h.releasePresence();
  h.releaseLayout();
  await flushMicrotasks(100);
}

async function settleHeld(h: Harness) {
  for (let i = 0; i < 10; i += 1) {
    await releaseAll(h);
    await tick(h, 100, 20);
  }
}

describe("the order of a `#from` entry's move with a renderer that reports motion (I-3197)", () => {
  test.each([
    ["the entry's travel from the draft goes to the player in the batch that empties the draft", "", false],
    ["with `#swap=wait` the draft's place is kept at the click and the travel is in the swap sent with it", " #swap=wait", true],
  ])("at a clear %s; the next line starts after the move", async (_name, swap, waits) => {
    const h = await startHeld(
      source(
        `#replace=run #carry=1${swap}`,
        `
MIA [receive]: one
MIA [receive]: two
SAM [send]: reply >
MIA [receive]: three >
`,
      ),
      "reply",
    );
    const draft = draftIds(h);
    expect(draft).toHaveLength(1);
    await press(h, 20);
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0, 20);
    }
    expect(shown(h)).toBe("three");
    expect(marks(h, ORIGIN).map((mark) => mark.element)).toEqual(waits ? draft : []);
    const arriving = rootIdsOf(h, "reply");
    expect(arriving).toHaveLength(1);
    expect(marks(h, FROM)).toEqual([{ element: arriving[0], value: draft[0] }]);
    expect(swapped(h, FROM)).toEqual(waits ? [arriving[0]] : []);
    expect(h.heldPresence().length).toBeGreaterThan(0);
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(liveWrites(h, "three")).toEqual([]);

    await releaseAll(h);
    expect(presenceOf(h, "show", rootIdsOf(h, "three"))).toHaveLength(1);
    expect(h.startedTexts().filter(({ text }) => text === "three")).toHaveLength(1);

    await settleHeld(h);
    expect(h.startedTexts().filter(({ text }) => text === "three")).toHaveLength(1);
    expect(entries(h)).toEqual(["two", "reply", "three"]);
  });

  test("with no `#replace` the entry travels from the draft in the beat that empties it", async () => {
    const h = await startHeld(
      source(
        "",
        `
MIA [receive]: one
SAM [send]: reply >
MIA [receive]: two >
`,
      ),
      "reply",
    );
    const draft = draftIds(h);
    await press(h, 20);
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0, 20);
    }
    const arriving = rootIdsOf(h, "reply");
    expect(marks(h, FROM)).toEqual([{ element: arriving[0], value: draft[0] }]);
    expect(marks(h, ORIGIN)).toEqual([]);
    await settleHeld(h);
    expect(entries(h)).toEqual(["one", "reply", "two"]);
  });

  test("a reply followed by `[[close phone]]`: the entry travels, and the layout's close starts after the move ends", async () => {
    const h = await startHeld(
      source(
        "#replace=run",
        `
MIA [receive]: one
SAM [send]: reply >
[[close phone]]
MIA: later
`,
      ),
      "reply",
    );
    const draft = draftIds(h);
    const root = ui(h)._mountedLayouts.get("phone").element.id;
    await press(h, 20);
    for (let i = 0; i < 5; i += 1) {
      await tick(h, 0, 20);
    }
    expect(marks(h, FROM).map((mark) => mark.value)).toEqual(draft);
    const destroyed = () => sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === root);
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(destroyed()).toBe(false);
    await settleHeld(h);
    expect(destroyed()).toBe(true);
  });
});

const PHONE_HIDE = `define style.phone {
  (@hide) { opacity = 0 }
}`;

const presenceOf = (h: Harness, presence: "show" | "hide", ids: readonly string[]) =>
  h.heldPresence().filter((message: any) =>
    message.params.effects.some((effect: any) => effect.presence === presence && ids.includes(effect.element)),
  );

const destroyed = (h: Harness, id: string) => sent(h).some((m) => m?.method === "ui/destroy" && m.params?.element === id);

const marksOn = (h: Harness, attribute: string, id: string) =>
  sent(h).flatMap((m) =>
    (m?.method === "ui/create" || m?.method === "ui/update") &&
    m.params?.element === id &&
    m.params?.attributes &&
    Object.hasOwn(m.params.attributes, attribute)
      ? [m.params.attributes[attribute] as string | null]
      : [],
  );

async function pressHeld(h: Harness) {
  await press(h, 20);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0, 20);
  }
}

describe("a `#from` entry's appearance, a close's own exit and a click (I-3197)", () => {
  test("a picture held in a layout that closes while its entry travels is neither saved nor passed to the layout that replaces it (#3541)", async () => {
    const script = `define image.SEAL {
  src = "https://example.com/seal.svg"
}

define image.PLAIN {
  src = "https://example.com/plain.svg"
}

define style.phone { (>> emblem) { image = "PLAIN" } }

${source(
  "#replace=run",
  `
MIA [receive]: one
[[show emblem SEAL]]
SAM [send]: reply >
[[close phone]] [[open phone]] MIA [receive]: later
`,
).replace("  handset {", "  emblem { image }\n  handset {")}`;
    const h = await startHeld(script, "reply");
    const held = () => JSON.stringify(ui(h)._state.styleImage ?? {});
    expect(held()).toContain("SEAL");
    const leaving = ui(h)._mountedLayouts.get("phone").element;
    await pressHeld(h);
    expect(ui(h).attached(leaving)).toBe(false);
    expect(destroyed(h, leaving.id)).toBe(true);
    expect(ui(h)._mountedLayouts.get("phone").element === leaving).toBe(false);
    expect(held()).not.toContain("SEAL");
    expect(JSON.stringify(JSON.parse(h.game.save()).modules.ui)).not.toContain("SEAL");
  });

  test("a layout that closes while its entry travels neither refills nor records the picture of the layout that replaces it (#3541)", async () => {
    const script = `define image.SEAL {
  src = "https://example.com/seal.svg"
}

define image.PLAIN {
  src = "https://example.com/plain.svg"
}

layout holder { emblem { image } }

define style.holder { (>> emblem) { image = "PLAIN" } }

${source(
  "#replace=run",
  `
MIA [receive]: one
[[show emblem SEAL]]
SAM [send]: reply >
[[close phone]] [[open phone]] MIA [receive]: later
`,
)
  .replace("  handset {", "  emblem { image }\n  handset {")
  .replace("  [[open phone]]\n", "  [[open phone]] [[open holder]]\n")}`;
    const h = await startHeld(script, "reply");
    const leaving = ui(h)._mountedLayouts.get("phone").element;
    const emblem = ui(h).findIds("emblem").find((id: string) => id.startsWith(`${leaving.id}-`));
    await pressHeld(h);
    expect(ui(h).attached(leaving)).toBe(false);
    expect(destroyed(h, leaving.id)).toBe(true);
    const cleared = [...(ui(h)._state.pictureCleared ?? [])];
    expect(cleared).toHaveLength(1);
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: emblem, image: "PLAIN" },
    } as any);
    await flushMicrotasks(20);
    expect(ui(h)._state.pictureCleared).toEqual(cleared);
    ui(h).styleImages.recordNamedStyleImages();
    expect(ui(h)._state.styleImage?.[emblem]).toBeUndefined();
  });

  test("a layout that closes while its entry travels keeps no style picture record from a report the player sends meanwhile (#3541)", async () => {
    const script = `define image.SEAL {
  src = "https://example.com/seal.svg"
}

define image.PLAIN {
  src = "https://example.com/plain.svg"
}

layout holder { emblem { image } }

define style.holder { (>> emblem) { image = "PLAIN" } }

${source(
  "#replace=run",
  `
MIA [receive]: one
[[show emblem SEAL]]
SAM [send]: reply >
[[close phone]] MIA: away >
`,
)
  .replace("  handset {", "  emblem { image }\n  handset {")
  .replace("  [[open phone]]\n", "  [[open phone]] [[open holder]]\n")}`;
    const h = await startHeld(script, "reply");
    const leaving = ui(h)._mountedLayouts.get("phone").element;
    const emblem = ui(h).findIds("emblem").find((id: string) => id.startsWith(`${leaving.id}-`));
    await pressHeld(h);
    expect(ui(h).attached(leaving)).toBe(false);
    expect(destroyed(h, leaving.id)).toBe(false);
    expect(ui(h)._state.styleImage?.[emblem]).toBeUndefined();
    h.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: emblem, image: "PLAIN" },
    } as any);
    await flushMicrotasks(20);
    expect(ui(h)._state.styleImage?.[emblem]).toBeUndefined();
  });

  test("with no clear the entry's `@show` starts with its move rather than after it", async () => {
    const h = await startHeld(
      source(
        "",
        `
MIA [receive]: one
SAM [send]: reply >
MIA [receive]: two >
`,
      ),
      "reply",
    );
    await pressHeld(h);
    const arriving = rootIdsOf(h, "reply");
    expect(marks(h, FROM).map((mark) => mark.element)).toEqual(arriving);
    expect(h.heldLayout().length).toBeGreaterThan(0);
    expect(presenceOf(h, "show", arriving)).toHaveLength(1);
  });

  test.each([
    ["does not wait for it", "[[close phone]]", false],
    ["waits for it when the close says `wait`", "[[close phone wait]]", true],
  ])("a close with a styled exit starts its `@hide` after the move, and the next line %s", async (_, close, waits) => {
    const h = await startHeld(
      source(
        "#replace=run",
        `
MIA [receive]: one
SAM [send]: reply >
${close}
MIA: later
`,
        PHONE_HIDE,
      ),
      "reply",
    );
    const root = ui(h)._mountedLayouts.get("phone").element.id;
    await pressHeld(h);
    expect(marks(h, FROM)).toHaveLength(1);
    expect(presenceOf(h, "hide", [root])).toEqual([]);
    await tick(h, 100, 20);
    expect(liveWrites(h, "later").length > 0).toBe(!waits);
    h.releaseLayout();
    await flushMicrotasks(100);
    for (let i = 0; i < 10; i += 1) {
      await tick(h, 100, 20);
    }
    expect(presenceOf(h, "hide", [root])).toHaveLength(1);
    expect(destroyed(h, root)).toBe(false);
    expect(liveWrites(h, "later").length > 0).toBe(!waits);
    h.game.context.system.now = () => 1000;
    await settleHeld(h);
    expect(destroyed(h, root)).toBe(true);
    expect(liveWrites(h, "later").length).toBeGreaterThan(0);
  });

  test("a click while the close's `@hide` plays closes the layout at once", async () => {
    const h = await startHeld(
      source(
        "#replace=run",
        `
MIA [receive]: one
SAM [send]: reply >
[[close phone]]
MIA: later
`,
        PHONE_HIDE,
      ),
      "reply",
    );
    const root = ui(h)._mountedLayouts.get("phone").element.id;
    await pressHeld(h);
    h.releaseLayout();
    await flushMicrotasks(100);
    await tick(h, 0, 20);
    expect(presenceOf(h, "hide", [root])).toHaveLength(1);
    expect(destroyed(h, root)).toBe(false);
    await pressHeld(h);
    expect(destroyed(h, root)).toBe(true);
  });

  test("a click during the move before a close closes the layout at once", async () => {
    const h = await startHeld(
      source(
        "#replace=run",
        `
MIA [receive]: one
SAM [send]: reply >
[[close phone]]
MIA: later
`,
        PHONE_HIDE,
      ),
      "reply",
    );
    const root = ui(h)._mountedLayouts.get("phone").element.id;
    await pressHeld(h);
    expect(marks(h, FROM)).toHaveLength(1);
    expect(destroyed(h, root)).toBe(false);
    await pressHeld(h);
    expect(destroyed(h, root)).toBe(true);
  });

  test("a click while the old page leaves ends the leave in the player, keeps the line, and the draft's origin mark is lifted once the leave has played", async () => {
    const h = await startHeld(
      source(
        "#replace=run #swap=wait",
        `
MIA [receive]: one
SAM [send]: reply >
MIA [receive]: two >
`,
      ),
      "reply",
    );
    const draft = draftIds(h);
    await pressHeld(h);
    expect(marksOn(h, ORIGIN, draft[0]!)).toEqual([""]);
    await pressHeld(h);
    expect(sent(h).filter((m) => m?.method === "ui/end-leave")).toHaveLength(1);
    expect(shown(h)).toBe("two");
    await settleHeld(h);
    expect(marksOn(h, ORIGIN, draft[0]!).at(-1)).toBeNull();
    expect(entries(h)).toEqual(["reply", "two"]);
  });
});

describe("a checkpoint, a step back and the preview with a `#from` entry (I-3197)", () => {
  const SOURCE = source(
    "#replace=run",
    `
MIA [receive]: slight problem
SAM [send]: Anything you can do about it? >
MIA [receive]: maybe
MIA [receive]: could try picking it >
MIA [receive]: ok
`,
  );

  test("the preview on a later line shows the entry at its own place with no move", async () => {
    const line = SOURCE.split("\n").findIndex((row) => row.includes("could try picking it"));
    const h = createHarness(SOURCE, line, { reactive: true, autoOpenAll: false, connect: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    await h.reconnect();
    await flushMicrotasks(10);
    await h.preview(line);
    await flushMicrotasks(30);
    expect(entries(h)).toEqual(["Anything you can do about it?", "maybe", "could try picking it"]);
    expect(marks(h, FROM)).toEqual([]);
  });

  test("a save taken on a later line loads with the entry settled, with no move", async () => {
    const h = createHarness(SOURCE, 0, { autoOpenAll: false });
    await h.ready;
    h.game.context.system.previewing = undefined;
    h.game.start();
    for (let elapsed = 0; elapsed < 20000 && shown(h) !== "Anything you can do about it?"; elapsed += 50) {
      await tick(h, 50);
    }
    await finishThenPress(h);
    for (let elapsed = 0; elapsed < 20000 && shown(h) !== "maybe"; elapsed += 50) {
      await tick(h, 50);
    }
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
    expect(entries(loaded)).toContain("Anything you can do about it?");
    expect(marks(loaded, FROM)).toEqual([]);
  });

  test("a step back onto the line after a reply shows the entry with no move", async () => {
    const h = createHarness(SOURCE, 0, { autoOpenAll: false });
    await h.ready;
    h.game.context.system.previewing = undefined;
    h.game.start();
    for (let elapsed = 0; elapsed < 20000 && shown(h) !== "Anything you can do about it?"; elapsed += 50) {
      await tick(h, 50);
    }
    await finishThenPress(h);
    for (let elapsed = 0; elapsed < 20000 && shown(h) !== "could try picking it"; elapsed += 50) {
      await tick(h, 50);
    }
    await finishThenPress(h);
    for (let elapsed = 0; elapsed < 20000 && shown(h) !== "ok"; elapsed += 50) {
      await tick(h, 50);
    }
    h.reset();
    const back = await h.game.rollBack("beat");
    expect(back.moved).toBe(true);
    await flushMicrotasks(10);
    expect(shown(h)).toBe("could try picking it");
    expect(entries(h)).toContain("Anything you can do about it?");
    expect(marks(h, FROM)).toEqual([]);
  });
});
