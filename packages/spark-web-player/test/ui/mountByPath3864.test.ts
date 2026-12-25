import type { LayoutInstruction } from "@impower/spark-engine/src/game/core/types/Instruction";
import { SHOWING_ATTRIBUTE } from "@impower/spark-dom/src/utils/getStyleContent";
import { describe, expect, test } from "vitest";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";

const LISTS = {
  phone: ["chat", "map"],
  chat: ["room", "people"],
  tablet: ["notes", "card"],
  desk: ["card"],
};

const INTERFACE = `layout phone {
  handset { slot }
}

layout chat {
  heading { text "Chat" }
  body { slot }
}

layout map {
  text "Map"
}

layout room {
  note { text "Room" }
}

layout people {
  text "People"
}

layout tablet {
  sheet { slot }
}

layout desk {
  drawer { slot }
}

layout notes {
  text "Notes"
}

layout card {
  badge { text "Card" }
}

define style.badge {
  (@showing(card)) {
    color = "red"
  }
  (@showing(notes)) {
    color = "blue"
  }
}
`;

const STORY = `${INTERFACE}
scene start
  [[open phone]] [[open desk]] [[open tablet to card]] MIA: One.
end
`;

const open = (name: string, ...to: string[]): LayoutInstruction => ({
  control: "open",
  name,
  ...(to.length > 0 ? { to } : {}),
});

const close = (name: string): LayoutInstruction => ({ control: "close", name });

const apply = async (h: DOMHarness, ...instructions: LayoutInstruction[]) => {
  await h.game.module.ui.applyLayoutInstructions(instructions, true);
  await flushMicrotasks(20);
};

const showing = (h: DOMHarness): string[] => (h.overlay.getAttribute(SHOWING_ATTRIBUTE) ?? "").split(" ").filter(Boolean);

const at = (h: DOMHarness, selector: string): HTMLElement => {
  const found = h.overlay.querySelectorAll<HTMLElement>(selector);
  expect(found.length, selector).toBe(1);
  return found[0]!;
};

describe("one layout that shows in two places (I-3864)", () => {
  test("keeps `@showing` true until it has left both", async () => {
    const h = createDOMHarness(STORY, 0, { reactive: true, autoOpenAll: false, lists: LISTS });
    await h.ready;
    expect(showing(h)).toEqual([]);
    await apply(h, open("desk"));
    expect(showing(h)).toEqual(["card"]);
    await apply(h, open("tablet", "card"));
    expect(h.overlay.querySelectorAll(".badge").length).toBe(2);
    expect(showing(h)).toEqual(["card"]);
    await apply(h, open("tablet", "notes"));
    expect(h.overlay.querySelectorAll(".badge").length).toBe(1);
    expect(showing(h)).toEqual(["card", "notes"]);
    await apply(h, open("tablet", "card"));
    await apply(h, close("desk"));
    expect(h.overlay.querySelectorAll(".badge").length).toBe(1);
    expect(showing(h)).toEqual(["card"]);
    await apply(h, close("tablet"));
    expect(h.overlay.querySelectorAll(".badge").length).toBe(0);
    expect(showing(h)).toEqual([]);
  });
});

describe("the page of a tree of layouts (I-3864)", () => {
  test("holds each layout in the slot it shows in, and turning a slot leaves the nodes around it", async () => {
    const h = createDOMHarness(STORY, 0, { reactive: true, autoOpenAll: false, lists: LISTS });
    await h.ready;
    await apply(h, open("phone"));
    const outer = [at(h, ".phone"), at(h, ".phone .handset .chat"), at(h, ".phone .chat .heading")];
    at(h, ".phone .handset .chat .body .room");
    await apply(h, open("phone", "chat", "people"));
    expect([at(h, ".phone"), at(h, ".phone .handset .chat"), at(h, ".phone .chat .heading")]).toEqual(outer);
    at(h, ".phone .handset .chat .body .people");
    expect(h.overlay.querySelectorAll(".room").length).toBe(0);
    await apply(h, open("phone", "map"));
    at(h, ".phone .handset .map");
    expect(h.overlay.querySelectorAll(".chat, .people").length).toBe(0);
  });

  test("an edit to one layout's body changes that layout wherever it shows, and no other node", async () => {
    const line = STORY.split("\n").findIndex((text) => text.includes("One."));
    const h = createDOMHarness(STORY, line, { reactive: true, autoOpenAll: false, lists: LISTS });
    await h.ready;
    await h.edit(STORY, line);
    const roots = [...h.overlay.querySelectorAll<HTMLElement>(".card")];
    expect(roots).toHaveLength(2);
    const around = [".phone", ".chat", ".room", ".desk", ".drawer", ".tablet", ".sheet", ".note", ".heading"];
    const nodes = around.map((selector) => at(h, selector));
    const inside = nodes.map((node) => [...node.children]);
    const changed: Node[] = [];
    const { MutationObserver } = h.overlay.ownerDocument.defaultView as any;
    const observer = new MutationObserver((records: MutationRecord[]) => changed.push(...records.map(({ target }) => target)));
    observer.observe(h.overlay, { childList: true, characterData: true, subtree: true });
    await h.edit(STORY.replace(`text "Card"`, `text "Edited"`), line);
    await new Promise((resolve) => setTimeout(resolve, 0));
    observer.disconnect();
    expect([...h.overlay.querySelectorAll(".badge")].map((node) => node.textContent)).toEqual(["Edited", "Edited"]);
    expect(around.map((selector) => at(h, selector))).toEqual(nodes);
    expect(nodes.map((node) => [...node.children])).toEqual(inside);
    const cards = [...h.overlay.querySelectorAll(".card")];
    const within = changed.filter((node) => nodes.some((around) => around.contains(node)));
    expect(within.length).toBeGreaterThan(0);
    expect(within.filter((node) => !cards.some((card) => card.contains(node)))).toEqual([]);
  });
});
