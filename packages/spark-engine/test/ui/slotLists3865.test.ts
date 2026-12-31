import { describe, expect, test } from "vitest";
import { typed } from "./harness/reactiveDrivers";
import { elementOf, keys, next, start, ui, type Harness } from "./harness/showings";
import { compileUI, createHarness, flushMicrotasks, MAIN_URI } from "./harness/uiTestHarness";

const INTERFACE = `layout menu {
  panel {
    header { text "My Game" }
    slot { home | settings }
  }
}

layout home {
  text "Home"
}

layout settings {
  text "Settings"
  slot {
    | audio
    | controls
  }
}

layout audio {
  text "Audio"
}

layout controls {
  text "Controls"
}

layout desk {
  slot { tile }
}

layout tablet {
  slot { notes | tile }
}

layout notes {
  text "Notes"
}

layout tile {
  stream {
    template.bubble #kind=dialogue { text }
  }
}
`;

const twice = (line: string): string[] => [line, `MIA: ${line.split("MIA: ")[1]!.replace(".", " again.")}`];

const story = (...lines: string[]) => `${INTERFACE}
scene start
${lines.flatMap(twice).map((line) => `  ${line}`).join("\n")}
end
`;

const options = { reactive: true, autoOpenAll: false };

const words = (entry: any): string => (entry?.text?.dialogue ?? []).map(({ text }: any) => text).join("");

const streams = (h: Harness): Record<string, string[]> =>
  Object.fromEntries(Object.entries<any>(ui(h).state.streams ?? {}).map(([key, { entries }]) => [key, entries.map(words)]));

const read = (h: Harness) => ({ open: keys(h).filter((key) => key !== "dialogue"), streams: streams(h) });

const line = (h: Harness): string => words((h.game as any)._shownBeatOnScreen);

const advance = async (h: Harness, text: string) => {
  for (let beat = 0; beat < 20 && line(h) !== text; beat += 1) {
    await next(h);
  }
  expect(line(h)).toBe(text);
  return h;
};

const playTo = async (source: string, text: string) => advance(await start(source), text);

const loaded = async (source: string, save: string) => {
  const h = createHarness(source, 0, options);
  await h.ready;
  h.game.context.system.previewing = undefined;
  expect(h.game.loadToResume(save)).toBe(true);
  await h.reconnect();
  h.game.start();
  await flushMicrotasks(20);
  await typed(h);
  return h;
};

const restored = async (source: string, checkpoint: string) => {
  const h = createHarness(source, 0, { ...options, loadCheckpoint: checkpoint });
  await h.ready;
  await flushMicrotasks(30);
  return h;
};

const previewed = async (source: string, text: string) => {
  const row = source.split("\n").findIndex((written) => written.endsWith(text));
  const h = createHarness(source, row, { ...options, connect: false });
  h.game.setStartFrom({ file: MAIN_URI, line: row });
  h.game.simulate();
  expect(h.game.simulation).toBe("success");
  await h.reconnect();
  await h.game.preview(MAIN_URI, row);
  await flushMicrotasks(30);
  return h;
};

const everyWay = async (source: string, text: string, expected: ReturnType<typeof read>) => {
  const played = await playTo(source, text);
  expect({ way: "played", ...read(played) }).toEqual({ way: "played", ...expected });
  const save = played.game.saveHere()!.data;
  expect({ way: "loaded", ...read(await loaded(source, save)) }).toEqual({ way: "loaded", ...expected });
  const checkpoint = played.game.checkpointJson(played.game.newestCheckpoint())!;
  expect({ way: "restored", ...read(await restored(source, checkpoint)) }).toEqual({ way: "restored", ...expected });
  expect({ way: "previewed", ...read(await previewed(source, text)) }).toEqual({ way: "previewed", ...expected });
};

const MENU = story(
  "[[open menu]] MIA: Default.",
  "[[open menu to settings to controls]] MIA: Path.",
  "[[open menu]] [[open menu to settings]] MIA: Same.",
  "[[open menu to home]] MIA: Turned.",
  "[[open menu to settings]] MIA: Fresh.",
  "[[open menu to settings to controls]] [[close menu]] MIA: Closed.",
  "[[open menu]] MIA: Reopened.",
  "[[open menu to settings]] MIA: Inside.",
);

const HOME = ["menu", "menu/home"];
const CONTROLS = ["menu", "menu/settings", "menu/settings/controls"];
const AUDIO = ["menu", "menu/settings", "menu/settings/audio"];

describe("a menu written with `slot { a | b }` (I-3865)", { timeout: 300_000 }, () => {
  test("compiles with no report", () => {
    const { program } = compileUI(MENU);
    const messages = Object.values(program.diagnostics ?? {}).flat().map(({ message }) => JSON.stringify(message));
    expect(messages.filter((message) => /slot|layout/.test(message))).toEqual([]);
  });

  test.each([
    ["Default again.", "`open` shows the default of each list", HOME],
    ["Path again.", "a path shows the layouts it names", CONTROLS],
    ["Same again.", "`open` on what is open changes nothing", CONTROLS],
    ["Turned again.", "a turn closes what leaves the slot", HOME],
    ["Fresh again.", "a layout that comes back starts from its default", AUDIO],
    ["Closed again.", "`close` closes everything inside", []],
    ["Reopened again.", "a closed menu starts from its defaults", HOME],
    ["Inside again.", "and its layouts from theirs", AUDIO],
  ])("%s %s, played, loaded, restored and previewed", async (text, _, open) => {
    await everyWay(MENU, text, { open, streams: {} });
  });

  test("the elements around the slot stay the same while the layout in it changes", async () => {
    const h = await playTo(MENU, "Default.");
    const menu = elementOf(h, "menu");
    await advance(h, "Path.");
    expect(elementOf(h, "menu")).toBe(menu);
    const [settings, controls] = [elementOf(h, "menu/settings"), elementOf(h, "menu/settings/controls")];
    await advance(h, "Same.");
    expect([elementOf(h, "menu/settings"), elementOf(h, "menu/settings/controls")]).toEqual([settings, controls]);
    await advance(h, "Turned.");
    expect(elementOf(h, "menu")).toBe(menu);
    expect(ui(h).findElementById(settings.id)).toBeUndefined();
    expect(ui(h).findElementById(controls.id)).toBeUndefined();
  });
});

const CARDS = story(
  "[[open desk]] MIA: One.",
  "[[open tablet to tile]] MIA: Two.",
  "[[open tablet to notes]] MIA: Three.",
  "[[open tablet to tile]] MIA: Four.",
);

const UP_TO_TWO = ["One.", "One again.", "Two.", "Two again."];
const UP_TO_THREE = [...UP_TO_TWO, "Three.", "Three again."];

describe("one layout in the lists of two layouts (I-3865)", { timeout: 300_000 }, () => {
  test.each([
    ["One again.", ["desk", "desk/tile"], { "desk/tile/0": ["One.", "One again."] }],
    [
      "Two again.",
      ["desk", "desk/tile", "tablet", "tablet/tile"],
      { "desk/tile/0": UP_TO_TWO, "tablet/tile/0": ["Two.", "Two again."] },
    ],
    ["Three again.", ["desk", "desk/tile", "tablet", "tablet/notes"], { "desk/tile/0": UP_TO_THREE }],
    [
      "Four again.",
      ["desk", "desk/tile", "tablet", "tablet/tile"],
      { "desk/tile/0": [...UP_TO_THREE, "Four.", "Four again."], "tablet/tile/0": ["Four.", "Four again."] },
    ],
  ])("on `%s` it shows in each with its own lines, played, loaded, restored and previewed", async (text, open, lines) => {
    await everyWay(CARDS, text, { open, streams: lines as Record<string, string[]> });
  });
});

describe("where a layout can write its `slot` (I-3865)", { timeout: 300_000 }, () => {
  const AROUND = "  panel {\n    header { text \"My Game\" }\n    slot { home | settings }\n  }";
  const FRAME = "component frame {\n  box { slot body }\n}\n\n";

  test.each([
    ["in the `fill` of a component", "  frame {\n    fill body {\n      slot { home | settings }\n    }\n  }"],
    ["in an `if`", "  if true then\n    slot { home | settings }\n  end"],
  ])("%s", async (_, body) => {
    const source = `${FRAME}${MENU.replace(AROUND, body)}`;
    expect(source).toContain(body);
    await everyWay(source, "Default again.", { open: HOME, streams: {} });
    const h = await playTo(source, "Path again.");
    expect(read(h).open).toEqual(CONTROLS);
    const inside = elementOf(h, "menu/settings");
    await advance(h, "Turned again.");
    expect(read(h).open).toEqual(HOME);
    expect(ui(h).findElementById(inside.id)).toBeUndefined();
  });
});
