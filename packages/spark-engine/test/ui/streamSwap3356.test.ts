import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { collectNodes } from "../../src/game/modules/ui/reactive/reactiveRegions";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { coordinator, press, tick } from "./harness/reactiveDrivers";

const source = (props: string, outgoing: string, lines: string) => `define character.MIA {
  name = "MIA"
}

define character.SAM {
  name = "SAM"
}

layout phone {
  handset {
    stream.thread #advance=auto #pause=0.2s ${props} {
      template.dialogue.bubble.incoming #variant=receive { text }
      template.dialogue.bubble.outgoing #variant=send ${outgoing} { text }
    }
    compose {
      dialogue.draft #variant=send #clear {
        rule
        text
      }
    }
  }
}

define style.draft {
  (@hide) { opacity = 0 }
}

define style.bubble {
  transition_property = "opacity, translate, layout"
  transition_duration = "0.38s"
  (@initial) { opacity = 0, translate = "0 12px" }
  (@hide) { opacity = 0, transition_duration = "0.22s" }
}

scene start
  [[open phone]]
${lines
  .trim()
  .split("\n")
  .map((line) => `  ${line.trim()}`)
  .join("\n")}
end
`;

const LINES = `
MIA [receive]: one
MIA [receive]: two
SAM [send]: reply >
MIA [receive]: three >
`;

type Harness = ReturnType<typeof createHarness>;

const lineText = (beat: Instructions | undefined): string =>
  (beat?.text?.["dialogue"] ?? []).map((event) => event.text).join("");

const shown = (h: Harness): string => lineText(coordinator(h)?._instructions);

const ui = (h: Harness): any => h.game.module.ui as any;

const textOf = (entry: any): string => (entry.text["dialogue"] ?? []).map((event: any) => event.text).join("");

const entries = (h: Harness): string[] => h.game.module.ui.streams.entries("phone").map(textOf);

const mountOf = (h: Harness): any => ui(h).streams._mounted.get("phone/0")?.[0];

const rootIdsOf = (h: Harness, text: string): string[] => {
  const all = h.game.module.ui.streams.entries("phone");
  return mountOf(h).entries.flatMap((view: any, index: number) =>
    all[index] && textOf(all[index]) === text ? collectNodes(view.group).map((root: any) => root.id) : [],
  );
};

const wire = (messages: any[]): any[] =>
  messages.flatMap((message) =>
    message?.method === "ui/batch" ? wire(message.params.messages) : [message],
  );

const sent = (h: Harness): any[] => wire(h.messages);

const swaps = (h: Harness): any[][] =>
  h.messages.filter((m) => (m?.method === "ui/batch" && m?.params?.beat !== undefined) && m.params?.swap === true).map((m) => wire(m.params.messages));

const writesOf = (ops: any[], text: string) =>
  ops.filter(
    (m) => m?.method === "ui/write-text" && (m.params?.instructions ?? []).map((i: any) => i.text).join("") === text,
  );

const destroyedIn = (ops: any[]): string[] =>
  ops.filter((m) => m?.method === "ui/destroy").map((m) => m.params.element as string);

const shownIn = (ops: any[]): string[] =>
  ops
    .filter((m) => m?.method === "ui/presence")
    .flatMap((m) => m.params.effects.filter((e: any) => e.presence === "show").map((e: any) => e.element as string));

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

async function pressHeld(h: Harness) {
  await press(h, 20);
  for (let i = 0; i < 5; i += 1) {
    await tick(h, 0, 20);
  }
}

async function settleHeld(h: Harness) {
  for (let i = 0; i < 10; i += 1) {
    h.releasePresence();
    h.releaseLayout();
    await flushMicrotasks(100);
    await tick(h, 100, 20);
  }
}

describe("a send into a `#replace=run` stream sends the next page to the player before the old one starts to leave (I-3356)", () => {
  test("the swap goes out with the click, while the leaving entries' @hide is unanswered: it removes the old page, brings the reply from the draft and holds the next line's text", async () => {
    const h = await startHeld(source("#replace=run", "#add=after #from=draft", LINES), "reply");
    const leaving = [...rootIdsOf(h, "one"), ...rootIdsOf(h, "two")];
    expect(leaving).toHaveLength(2);
    await pressHeld(h);
    expect(shown(h)).toBe("three");
    expect(h.heldPresence().length).toBeGreaterThan(0);
    const swap = swaps(h);
    expect(swap).toHaveLength(1);
    expect(destroyedIn(swap[0]!).sort()).toEqual([...leaving].sort());
    const named = h.messages.find((m) => (m?.method === "ui/batch" && m?.params?.beat !== undefined) && m.params?.swap === true)!.params.after;
    expect(named).toEqual(expect.arrayContaining(leaving));
    const reply = rootIdsOf(h, "reply");
    expect(reply).toHaveLength(1);
    expect(
      swap[0]!.some((m) => m?.method === "ui/update" && m.params?.element === reply[0] && m.params?.attributes?.["data-stream-from"]),
    ).toBe(true);
    expect(writesOf(swap[0]!, "three").length).toBeGreaterThan(0);
    expect(writesOf(swap[0]!, "three").every((m) => m.params.held === true)).toBe(true);

    await settleHeld(h);
    expect(entries(h)).toEqual(["reply", "three"]);
    const live = sent(h).filter((m) => m?.method === "ui/write-text" && !m.params?.held && !m.params?.instant);
    expect(writesOf(live, "three").length).toBeGreaterThan(0);
  });

  test("with `#carry=1` the swap removes only the entries that leave and keeps the carried one in place", async () => {
    const h = await startHeld(source("#replace=run #carry=1", "#add=after #from=draft", LINES), "reply");
    const gone = rootIdsOf(h, "one");
    const carried = rootIdsOf(h, "two");
    await pressHeld(h);
    const swap = swaps(h);
    expect(swap).toHaveLength(1);
    expect(destroyedIn(swap[0]!)).toEqual(gone);
    expect(destroyedIn(swap[0]!)).not.toContain(carried[0]);
    await settleHeld(h);
    expect(entries(h)).toEqual(["two", "reply", "three"]);
    expect(rootIdsOf(h, "two")).toEqual(carried);
  });

  test("an `#add=after` reply without `#from` shows in the swap, with the box's move", async () => {
    const h = await startHeld(source("#replace=run", "#add=after", LINES), "reply");
    await pressHeld(h);
    const swap = swaps(h);
    expect(swap).toHaveLength(1);
    const reply = rootIdsOf(h, "reply");
    expect(shownIn(swap[0]!)).toEqual(reply);
    expect(swap[0]!.some((m) => m?.method === "ui/layout")).toBe(true);
    await settleHeld(h);
    expect(entries(h)).toEqual(["reply", "three"]);
  });

  test("a click during the leave ends it in the player, does not advance or finish the line, and the next line then types out", async () => {
    const h = await startHeld(source("#replace=run", "#add=after #from=draft", LINES), "reply");
    await pressHeld(h);
    expect(shown(h)).toBe("three");
    await pressHeld(h);
    expect(sent(h).filter((m) => m?.method === "ui/end-leave")).toHaveLength(1);
    expect(shown(h)).toBe("three");
    expect(coordinator(h)._finishedExecution).toBe(false);
    expect(writesOf(sent(h), "three").filter((m) => m.params?.instant === true)).toEqual([]);
    await settleHeld(h);
    expect(shown(h)).toBe("three");
    const live = sent(h).filter((m) => m?.method === "ui/write-text" && !m.params?.held && !m.params?.instant);
    expect(writesOf(live, "three").length).toBeGreaterThan(0);
    expect(entries(h)).toEqual(["reply", "three"]);
  });

  test("when nothing moves after a swapped leave, the next line's text is retimed to start after the leave rather than at the click", async () => {
    const h = await startHeld(
      source("#replace=run", "#add=after", LINES).replace('(@initial) { opacity = 0, translate = "0 12px" }', ""),
      "reply",
    );
    let clock = 10_000;
    h.game.context.system.now = () => clock;
    await pressHeld(h);
    const held = writesOf(swaps(h).flat(), "three");
    expect(held.length).toBeGreaterThan(0);
    const clicked = held[0].params.time as number;
    clock += 220;
    await settleHeld(h);
    const live = sent(h).filter((m) => m?.method === "ui/write-text" && !m.params?.held && !m.params?.instant);
    const typing = writesOf(live, "three");
    expect(typing.length).toBeGreaterThan(0);
    expect(typing[0].params.time).toBeGreaterThan(clicked);
  });

  test("a click before the swap is on its way to the player sends the end of the leave after the swap", async () => {
    const h = await startHeld(source("#replace=run", "#add=after #from=draft", LINES), "reply");
    const endCompose = ui(h).composer.end.bind(ui(h).composer);
    ui(h).composer.end = (...args: unknown[]) => {
      if ((args[0] as { swap?: boolean } | undefined)?.swap) {
        expect(ui(h).endLeave()).toBe(true);
        expect(h.messages.some((m) => m?.method === "ui/end-leave")).toBe(false);
      }
      return endCompose(...args);
    };
    await pressHeld(h);
    const swapAt = h.messages.findIndex((m) => (m?.method === "ui/batch" && m?.params?.beat !== undefined) && m.params?.swap === true);
    const cutAt = h.messages.findIndex((m) => m?.method === "ui/end-leave");
    expect(swapAt).toBeGreaterThanOrEqual(0);
    expect(cutAt).toBeGreaterThan(swapAt);
    expect(h.messages.filter((m) => m?.method === "ui/end-leave")).toHaveLength(1);
  });

  test("a layout that closes with its own `@hide` keeps the order where its removal follows its exit, so no swap is sent for it", async () => {
    const h = await startHeld(
      source("", "#add=after", "MIA [receive]: one\nSAM [send]: reply >\n[[close phone]]\nMIA: later").replace(
        "define style.draft {",
        "define style.phone {\n  (@hide) { opacity = 0 }\n}\n\ndefine style.draft {",
      ),
      "reply",
    );
    await pressHeld(h);
    await settleHeld(h);
    expect(swaps(h)).toEqual([]);
  });

  test("settling the line while the swap's leave plays ends the leave in the player, once", async () => {
    const h = await startHeld(source("#replace=run", "#add=after #from=draft", LINES), "reply");
    await pressHeld(h);
    expect(swaps(h)).toHaveLength(1);
    ui(h).setMotion(false);
    await flushMicrotasks(30);
    expect(sent(h).filter((m) => m?.method === "ui/end-leave")).toHaveLength(1);
    await pressHeld(h);
    expect(sent(h).filter((m) => m?.method === "ui/end-leave")).toHaveLength(1);
  });

  test("a stream that clears on the line a styled layout closes still swaps its page at the click, and the layout is removed when its own @hide ends", async () => {
    const script = source(
      "#replace=run",
      "#add=after",
      "[[open note]]\nMIA [receive]: one\nMIA [receive]: two\nSAM [send]: reply >\n[[close note]] MIA [receive]: three >",
    ).replace(
      "define style.draft {",
      "layout note {\n  memo {\n    text \"memo\"\n  }\n}\n\ndefine style.note {\n  (@hide) { opacity = 0 }\n}\n\ndefine style.draft {",
    );
    const h = await startHeld(script, "reply");
    const note = ui(h)._mountedLayouts.get("note").element.id;
    const removed = () => sent(h).filter((m) => m?.method === "ui/destroy" && m.params.element === note);
    await pressHeld(h);
    expect(shown(h)).toBe("three");
    expect(swaps(h)).toHaveLength(1);
    expect(removed()).toEqual([]);
    await settleHeld(h);
    expect(removed()).toHaveLength(1);
    expect(entries(h)).toEqual(["reply", "three"]);
  });

  test("with no `#replace` a send only empties the draft's `#clear`, removes no entries and sends no swap", async () => {
    const h = await startHeld(source("", "#add=after #from=draft", LINES), "reply");
    await pressHeld(h);
    await settleHeld(h);
    expect(swaps(h)).toEqual([]);
    expect(entries(h)).toEqual(["one", "two", "reply", "three"]);
  });
});
