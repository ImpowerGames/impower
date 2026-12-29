import { describe, expect, test } from "vitest";
import type { Game } from "../../src/game/core/classes/Game";
import type { Instructions } from "../../src/game/core/types/Instructions";
import {
  createHarness,
  flattenMessages,
  flushMicrotasks,
  MAIN_URI,
  type UIHarness,
} from "./harness/uiTestHarness";

const OWN_LINE = `layout hud {
  text "HUD"
}

scene start
  [[open hud using fade over 1.5s]]
  Four.
end
`;

const SAME_LINE = `layout hud {
  text "HUD"
}

scene start
  Four. [[open hud using fade over 1.5s]]
end
`;

const lineOf = (source: string, text: string) =>
  source.split("\n").findIndex((line) => line.trim().startsWith(text));

const opened = [expect.objectContaining({ control: "open", using: "fade", over: 1.5 })];

const hudFades = (h: UIHarness): string[] =>
  flattenMessages(h.messages)
    .filter((m) => m?.method === "ui/animate")
    .flatMap((m) => m.params.effects)
    .filter((effect: { element: string }) => effect.element.includes("-hud-"))
    .flatMap((effect: { animations: { $name: string; timing: { duration: string } }[] }) =>
      effect.animations.filter((a) => a.$name === "fadein").map((a) => a.timing.duration),
    );

interface Previewed {
  h: UIHarness;
  held: Instructions | null;
  ui: unknown;
}

async function preview(source: string, text: string, play: boolean): Promise<Previewed> {
  const line = lineOf(source, text);
  const h = createHarness(source, line, {
    reactive: true,
    autoOpenAll: false,
    connect: false,
    beforeConnect: (game: Game) => {
      game.context.system.now = () => 0;
    },
  });
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await flushMicrotasks(30);
  const assets = h.game.module.assets;
  const gate = assets.gatePreviewBeat.bind(assets);
  const held: (Instructions | null)[] = [];
  assets.gatePreviewBeat = ((instructions: Instructions | null) => {
    held.push(instructions);
    return gate(instructions);
  }) as typeof assets.gatePreviewBeat;
  h.reset();
  const shown = await h.game.preview(MAIN_URI, line, undefined, undefined, play ? { playId: 7 } : undefined);
  expect(shown).not.toBeNull();
  await flushMicrotasks(30);
  return {
    h,
    held: held.at(-1) ?? null,
    ui: JSON.parse(JSON.stringify(h.game.module.ui.state)),
  };
}

describe("Replay beat plays a screen line written before the text (#3085)", () => {
  test("a screen line on its own line is in the replayed beat, as it is on the text's line", async () => {
    const same = await preview(SAME_LINE, "Four.", true);
    expect(same.held?.layout).toEqual(opened);

    const own = await preview(OWN_LINE, "Four.", true);
    expect(own.held?.layout).toEqual(opened);
    expect(own.held?.text?.["action"]?.length).toBeGreaterThan(0);
    expect(own.h.game.playingBeat).toBe(true);
    expect(hudFades(own.h)).toEqual(["1.5s"]);
    expect(hudFades(own.h)).toEqual(hudFades(same.h));
  });

  test("the stopped still of the text line shows the screen line at its end, as on the text's line", async () => {
    const own = await preview(OWN_LINE, "Four.", false);
    const same = await preview(SAME_LINE, "Four.", false);
    expect(own.held?.layout).toEqual(opened);
    expect((own.ui as { layout: unknown }).layout).toEqual((same.ui as { layout: unknown }).layout);
    expect((own.ui as { layout: { path: string[] }[] }).layout.map((l) => l.path.at(-1))).toContain("hud");
  });

  test("the screen line's own line still previews the screen line alone", async () => {
    const own = await preview(OWN_LINE, "[[open hud", false);
    expect(own.held?.layout).toEqual(opened);
    expect(own.held?.text).toBeUndefined();
  });
});

const MENUS = `layout menu {
  slot { pause | settings }
}
layout pause {
  text "Pause"
}
layout settings {
  text "Settings"
}
layout hud {
  text "HUD"
}
define video.intro {
  src = "intro.webm"
}
`;

const scene = (lines: string[]) =>
  [MENUS, "scene start", ...lines.map((line) => "  " + line), "end", ""].join("\n");

const heldOpens = (held: Instructions | null) =>
  (held?.layout ?? []).map(({ name, to }) => to?.at(-1) ?? name);

const openNames = (ui: unknown) =>
  ((ui as { layout?: { path: string[] }[] }).layout ?? []).map(({ path }) => path.at(-1)).sort();

describe("screen lines before the previewed line that are not merged into it (#3085)", () => {
  const swapped = scene([
    "[[open menu to pause]]",
    "[[open menu to settings]]",
    "[[open menu to pause]]",
    "Four.",
    "Five.",
  ]);

  test("screen lines keep their order: a layout reopened after its slot swapped it out stays open", async () => {
    const four = await preview(swapped, "Four.", true);
    expect(heldOpens(four.held)).toEqual(["pause"]);
    const still = await preview(swapped, "Four.", false);
    expect(openNames(still.ui)).toContain("pause");
    expect(openNames(still.ui)).not.toContain("settings");
  });

  test("a checkpoint saved for a later line keeps a layout reopened after its slot swapped it out", async () => {
    const line = lineOf(swapped, "Five.");
    const h = createHarness(swapped, line, { connect: false, reactive: true, autoOpenAll: false });
    h.game.setStartFrom({ file: MAIN_URI, line });
    h.game.simulate();
    expect(h.game.simulation).toBe("success");
    const restored = createHarness(swapped, 0, {
      autoOpenAll: false,
      reactive: true,
      loadCheckpoint: h.game.save(),
    });
    await restored.ready;
    const names = openNames(JSON.parse(JSON.stringify(restored.game.module.ui.state)));
    expect(names).toContain("pause");
    expect(names).not.toContain("settings");
  });

  test("a cutscene line keeps its own preview, with the screen line above it already shown", async () => {
    const cutscene = await preview(scene(["[[open hud]]", "[[play intro]]", "After."]), "[[play intro]]", false);
    expect(cutscene.held?.cutscene).toEqual([expect.objectContaining({ name: "intro" })]);
    expect(cutscene.held?.layout).toBeUndefined();
    expect(openNames(cutscene.ui)).toContain("hud");
  });

  test("a screen line above a text line that changes the same layout is shown before it, keeping their order", async () => {
    const reopened = await preview(
      scene(["[[open menu to pause]]", "Four. [[open menu to settings]] [[open menu to pause]]"]),
      "Four.",
      false,
    );
    expect(openNames(reopened.ui)).toContain("pause");
    expect(openNames(reopened.ui)).not.toContain("settings");
    const swappedAbove = await preview(
      scene(["[[open menu to pause]]", "[[open menu to pause]] [[open menu to settings]]", "Four. [[open menu to pause]]"]),
      "Four.",
      false,
    );
    expect(openNames(swappedAbove.ui)).toContain("pause");
    expect(openNames(swappedAbove.ui)).not.toContain("settings");
  });

  test("a screen line that swaps a slot's layouts is replayed ahead of a text line that swaps them back", async () => {
    const replayed = await preview(
      scene(["[[open menu to pause]] [[open menu to settings]]", "Four. [[open menu to pause]]"]),
      "Four.",
      true,
    );
    expect(heldOpens(replayed.held)).toEqual(["pause", "settings", "pause"]);
    expect(openNames(replayed.ui)).toContain("pause");
    expect(openNames(replayed.ui)).not.toContain("settings");
  });

  test("a screen line joined to the text keeps its layouts ahead of the text line's", async () => {
    const swap = scene(["[[open menu to pause]]", "Four. [[open menu to settings]]"]);
    const replayed = await preview(swap, "Four.", true);
    expect(heldOpens(replayed.held)).toEqual(["pause", "settings"]);
    const still = await preview(swap, "Four.", false);
    expect(openNames(still.ui)).toContain("settings");
    expect(openNames(still.ui)).not.toContain("pause");
  });

  test("a screen line is replayed with a text line that changes the same layout right after it", async () => {
    const reopened = await preview(scene(["[[open hud using fade over 1.5s]]", "Four. [[open hud]]"]), "Four.", true);
    expect(reopened.held?.layout).toEqual([
      expect.objectContaining({ control: "open", using: "fade", over: 1.5 }),
      expect.objectContaining({ control: "open" }),
    ]);
    expect(hudFades(reopened.h)).toEqual(["1.5s"]);
  });

  test("a layout named like an object property is joined by its own name only", async () => {
    const source = scene(["[[open constructor using fade over 1.5s]]", "Four. [[open hud]]"]).replace(
      "scene start",
      'layout constructor {\n  text "Constructor"\n}\n\nscene start',
    );
    const replayed = await preview(source, "Four.", true);
    expect(heldOpens(replayed.held)).toEqual(["constructor", "hud"]);
  });

  test("a screen line above a text line that also plays a cutscene is replayed with the text", async () => {
    const withCutscene = await preview(scene(["[[open hud using fade over 1.5s]]", "Four. [[play intro]]"]), "Four.", true);
    expect(withCutscene.held?.layout).toEqual(opened);
    expect(hudFades(withCutscene.h)).toEqual(["1.5s"]);
  });

  test("a screen line reached through a divert or an assignment before the text is not replayed with it", async () => {
    const diverted = scene(["[[open hud using fade over 1.5s]]", "-> next", "branch next", "  Four.", "end"]);
    const viaDivert = await preview(diverted, "Four.", true);
    expect(viaDivert.held?.layout).toBeUndefined();
    expect(hudFades(viaDivert.h)).toEqual([]);
    const assigned = `store x = 0\n${scene(["[[open hud using fade over 1.5s]]", "& x = 1", "Four."])}`;
    const viaAssignment = await preview(assigned, "Four.", true);
    expect(viaAssignment.held?.layout).toBeUndefined();
    expect(hudFades(viaAssignment.h)).toEqual([]);
  });

  test("replaying a screen line holds only its own change, not the screen line above it", async () => {
    const second = await preview(
      scene(["[[open menu to pause]]", "[[open menu to settings]]", "After."]),
      "[[open menu to settings]]",
      true,
    );
    expect(heldOpens(second.held)).toEqual(["settings"]);
  });
});
