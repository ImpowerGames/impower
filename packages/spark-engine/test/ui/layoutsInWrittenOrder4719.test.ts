import { describe, expect, test } from "vitest";
import { besideStage } from "./harness/besideStage";
import { clickToContinue, typed, wroteText } from "./harness/reactiveDrivers";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks, MAIN_URI, type UIHarness } from "./harness/uiTestHarness";

const font = (name: string) => ({
  uri: `inmemory:///${name}.ttf`,
  type: "font",
  name,
  ext: "ttf",
  src: `/file:/proj/${name}.ttf?v=1`,
});

const HEAD = `layout menu {
  slot { pause | settings }
}
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
  }
}
define style.pause {
  font_family = "Fancy"
}
define style.notes {
  font_family = "Script"
}
layout pause {
  text "Pause"
}
layout settings {
  text "Settings"
}
layout notes {
  text "Notes"
}

scene start
`;

const scene = (lines: readonly string[]) => `${HEAD}${lines.map((line) => `  ${line}\n`).join("")}end\n`;

const recorded = (h: UIHarness): string[] =>
  ((h.game.module.ui.state.layout ?? []) as { path: string[] }[]).map(({ path }) => path.join("/")).sort();

const own = (layouts: readonly string[]) => layouts.filter((layout) => /^(menu|notes)/.test(layout));

const shown = (h: UIHarness): string[] => besideStage((h.game.module.ui as any)._mountedLayouts.keys()).sort();

const agreed = (h: UIHarness, open: readonly string[]) => {
  const keys = open.flatMap((path) => path.split("/").map((_, at, names) => names.slice(0, at + 1).join("/")));
  expect({ recorded: own(recorded(h)), shown: own(shown(h)) }).toEqual({
    recorded: [...open].sort(),
    shown: [...new Set(keys)].sort(),
  });
};

const previewed = async (lines: readonly string[]): Promise<UIHarness> => {
  const source = scene(lines);
  const line = source.split("\n").findIndex((text) => text.includes("Four."));
  const h = createHarness(source, line, { reactive: true, autoOpenAll: false, connect: false });
  expect(h.errors).toEqual([]);
  h.game.setStartFrom({ file: MAIN_URI, line });
  h.game.simulate();
  await h.reconnect();
  await flushMicrotasks(10);
  await h.preview(line);
  await flushMicrotasks(30);
  return h;
};

const started = async (lines: readonly string[]): Promise<UIHarness> => {
  const h = createHarness(scene(lines), 0, {
    reactive: true,
    autoOpenAll: false,
    assets: [font("Fancy"), font("Script")],
    holdAssets: true,
    beforeConnect: (game: Game) => {
      game.context.system.previewing = undefined;
    },
  } as never);
  expect(h.errors).toEqual([]);
  h.releaseAssets();
  await flushMicrotasks(40);
  await h.ready;
  h.game.start();
  await flushMicrotasks(20);
  await typed(h);
  return h;
};

const nextLine = async (h: UIHarness) => {
  await clickToContinue(h);
  await typed(h);
};

const fontsArrive = async (h: UIHarness) => {
  while (h.releaseAssets() > 0) {
    await flushMicrotasks(40);
  }
};

describe("a line's layout instructions apply in the order they are written (#3092)", () => {
  test.each<[string[], string[]]>([
    [["[[open menu to pause]]", "[[open menu to settings]]", "[[open menu to pause]]"], ["menu/pause"]],
    [["[[open menu to settings]]", "[[open menu to pause]]", "[[open menu to settings]]"], ["menu/settings"]],
    [["[[open menu to pause]]", "[[close menu]]", "[[open menu to settings]]"], ["menu/settings"]],
    [["[[open menu to pause]]", "[[open notes]]", "[[close menu]]"], ["notes"]],
    [["[[open menu to pause]]", "[[open menu to settings]]", "[[close menu]]"], []],
  ])("%j leaves %j open, on one line and on separate lines", async (instructions, open) => {
    agreed(await previewed([...instructions, "Four."]), open);
    agreed(await previewed([`${instructions.join(" ")} Four.`]), open);
  });
});

describe("a line's layout instructions are over before the next line's (#4390)", () => {
  const LINES: [string, string, string[]][] = [
    ["[[open notes]] [[close notes]]", "[[open notes]]", ["notes"]],
    ["[[open notes]] [[close notes]] [[open notes]]", "[[close notes]]", []],
    ["[[open menu to pause]] [[open menu to settings]]", "[[open menu to pause]]", ["menu/pause"]],
    ["[[open menu to pause]] [[close menu]]", "[[open menu to settings]]", ["menu/settings"]],
  ];

  test.each(LINES)("%s then %s, with the font there before each line", async (second, third, open) => {
    const h = await started(["First.", `${second} Second.`, `${third} Third.`]);
    await nextLine(h);
    await fontsArrive(h);
    await nextLine(h);
    await fontsArrive(h);
    agreed(h, open);
  });

  test.each(LINES)("%s then %s, with the font arriving during the later line", async (second, third, open) => {
    const h = await started(["First.", `${second} Second.`, `${third} Third.`]);
    await nextLine(h);
    await nextLine(h);
    await fontsArrive(h);
    agreed(h, open);
  });

  test("a line shows its text without the font of a layout an earlier line opened and closed", async () => {
    const h = await started(["First.", "[[open notes]] [[close notes]] Second.", "Third."]);
    await nextLine(h);
    await nextLine(h);
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(wroteText(h, "Third.")).toBe(true);
    await fontsArrive(h);
    agreed(h, []);
  });
});

describe("layouts opened on one line arrive together", () => {
  test("no layout waits for the font of one written before it", async () => {
    const h = await started(["First.", "[[open menu to pause]] [[open notes]] Second."]);
    await clickToContinue(h);
    expect(h.heldAssetLoadCount()).toBe(2);
    expect(own(shown(h))).toEqual([]);
    await fontsArrive(h);
    agreed(h, ["menu/pause", "notes"]);
  });
});
