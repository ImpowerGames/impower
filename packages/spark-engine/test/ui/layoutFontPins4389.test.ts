import { describe, expect, test } from "vitest";
import type { File } from "@impower/sparkdown/src/compiler/types";
import { close, keys, open, start, ui, type Harness } from "./harness/showings";
import { createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const FONT: File = {
  uri: "inmemory:///fancy.ttf",
  type: "font",
  name: "Fancy",
  ext: "ttf",
  src: "/file:/proj/fancy.ttf?v=1",
} as File;

const SOURCE = `define style.hud {
  font_family = "Fancy"
}
define style.bag {
  font_family = "Fancy"
}
layout hud {
  panel { slot { bag } }
}
layout bag {
  text "Bag"
}
scene start
  First.
  [[open hud]] Second.
  Third.
  [[close hud]] Fourth.
end
`;

const lineOf = (text: string): number => SOURCE.split("\n").findIndex((line) => line.endsWith(text));

const HUD = ["layout:hud", "layout:hud/bag"];

const pinMessages = (h: Harness): { load: string[]; release: string[]; held: string[] } => {
  const load: string[] = [];
  const release: string[] = [];
  const held = new Set<string>();
  for (const { method, params } of wire(h.messages)) {
    if (method === "assets/load" && params.pin.startsWith("layout:")) {
      load.push(params.pin);
      held.add(params.pin);
    }
    if (method === "assets/release") {
      for (const pin of params.pins.filter((name: string) => name.startsWith("layout:"))) {
        release.push(pin);
        held.delete(pin);
      }
    }
  }
  return { load, release, held: [...held].sort() };
};

const stopped = async (): Promise<Harness> => {
  const h = createHarness(SOURCE, lineOf("Second."), { reactive: true, autoOpenAll: false, assets: [FONT] });
  await h.ready;
  expect(h.errors).toEqual([]);
  await moveTo(h, "Second.");
  expect([keys(h), pinMessages(h).held]).toEqual([["hud", "hud/bag"], HUD]);
  return h;
};

const moveTo = async (h: Harness, text: string): Promise<void> => {
  const line = lineOf(text);
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  await h.reconnect();
  await flushMicrotasks(10);
  await h.preview(line);
  await flushMicrotasks(40);
};

describe("a layout holds its fonts only while it is open", () => {
  test.each(["First.", "Fourth."])("moving the stopped preview to a line where it is not open: %s", async (text) => {
    const h = await stopped();
    await moveTo(h, text);
    expect([keys(h), pinMessages(h).held]).toEqual([[], []]);
  });

  test("moving to a line where it is still open keeps its fonts throughout", async () => {
    const h = await stopped();
    await moveTo(h, "Third.");
    const { release, held } = pinMessages(h);
    expect([keys(h), held, release]).toEqual([["hud", "hud/bag"], HUD, []]);
  });

  test("a reset", async () => {
    const h = await stopped();
    h.game.reset();
    await flushMicrotasks(10);
    expect([keys(h), pinMessages(h).held]).toEqual([[], []]);
  });

  test("a reset and a reconnect, then opening it again", async () => {
    const h = await start(SOURCE, { assets: [FONT] });
    await ui(h).applyLayoutInstructions([open("hud")], true);
    expect(pinMessages(h).held).toEqual(HUD);
    h.game.reset();
    await h.reconnect();
    await flushMicrotasks(40);
    expect([keys(h), pinMessages(h).held]).toEqual([[], []]);

    await ui(h).applyLayoutInstructions([open("hud")], true);
    expect([keys(h), pinMessages(h).held]).toEqual([["hud", "hud/bag"], HUD]);
    await ui(h).applyLayoutInstructions([close("hud")], true);
    expect([keys(h), pinMessages(h).held]).toEqual([[], []]);
  });

  test("a reconnect that finds it open keeps its fonts throughout", async () => {
    const h = await start(SOURCE, { assets: [FONT] });
    await ui(h).applyLayoutInstructions([open("hud")], true);
    await h.reconnect();
    await flushMicrotasks(40);
    const { release, held } = pinMessages(h);
    expect([keys(h), held, release]).toEqual([["hud", "hud/bag"], HUD, []]);
  });
});
