import { describe, expect, test, vi } from "vitest";
import { connected, type Harness, next, scene, start, ui } from "./harness/showings";
import { clickToContinue, typed } from "./harness/reactiveDrivers";
import { idsWithClass } from "./harness/idsWithClass";
import { flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

vi.setConfig({ testTimeout: 60_000 });

const PICTURES = ["DAY", "NIGHT"]
  .map((name) => `define image.${name} {\n  src = "https://example.com/${name.toLowerCase()}.png"\n}\n`)
  .join("");

const styled = (names: readonly string[], before: string, story: string) => `${PICTURES}${before}
override style.stage {
${names.map((name) => `  (@showing(${name})) { image = "NIGHT" }\n`).join("")}}
${story}`;

const play = (h: Harness, names: readonly string[]): string[] => {
  const truth: Record<string, boolean> = ui(h).styleImages.styleConditionTruth();
  return names.filter((name) => truth[`showing:${name}`]);
};

const search = (h: Harness, names: readonly string[]): string[] => {
  h.game.context.system.simulating = "start";
  const found = play(h, names);
  h.game.context.system.simulating = undefined;
  return found;
};

const told = (h: Harness, names: readonly string[]): string[] => {
  const counts = new Map<string, number>();
  for (const { method, params } of wire(h.messages) as any[]) {
    if (method === "ui/showing") {
      if (params.reset) {
        counts.clear();
      }
      for (const [name, change] of Object.entries<number>(params.changes)) {
        counts.set(name, (counts.get(name) ?? 0) + change);
      }
    }
  }
  return names.filter((name) => (counts.get(name) ?? 0) > 0);
};

const agreed = (h: Harness, names: readonly string[]): string[] => {
  const found = play(h, names);
  expect({ search: search(h, names), told: told(h, names) }).toEqual({ search: found, told: found });
  return found;
};

const readBeats = async (source: string, names: readonly string[], beats: number): Promise<string[][]> => {
  const h = await start(source);
  const seen = [agreed(h, names)];
  while (seen.length < beats) {
    await next(h);
    seen.push(agreed(h, names));
  }
  return seen;
};

describe("`@showing` stops counting a line's picture once a line hides it by another name (I-5114)", () => {
  const NAMES = ["emblem", "outer", "other"];

  const reading = (hud: string, ...lines: string[]) => styled(NAMES, `layout hud {\n  ${hud}\n}`, scene("[[open hud]] One.", ...lines));

  const read = (hud: string, ...lines: string[]) => readBeats(reading(hud, ...lines), NAMES, lines.length + 1);

  test.each([
    ["emblem", "emblem#0"],
    ["emblem#0", "emblem"],
    ["emblem", "emblem"],
    ["emblem#0", "emblem#0"],
  ])("shown as `%s` and hidden as `%s`", async (shown, hidden) => {
    expect(await read("emblem { image }", `[[show ${shown} NIGHT]] Two.`, `[[hide ${hidden}]] Three.`, "Four.")).toEqual([
      [],
      ["emblem"],
      [],
      [],
    ]);
  });

  test("the newest show or hide decides, and an animation changes nothing", async () => {
    expect(
      await read(
        "emblem { image }",
        "[[show emblem NIGHT]] Two.",
        "[[hide emblem#0]] Three.",
        "[[animate emblem with bounce]] Four.",
        "[[show emblem#0]] Five.",
        "[[hide emblem]] Six.",
        "[[show emblem#0 DAY]] Seven.",
        "[[hide emblem]] Eight.",
        "[[show emblem]] Nine.",
      ),
    ).toEqual([[], ["emblem"], [], [], ["emblem"], [], ["emblem"], [], ["emblem"]]);
  });

  test("two elements of one name are hidden one by one", async () => {
    const source = reading(
      "outer { emblem { image } }\n  other { emblem { image } }",
      "[[show emblem NIGHT]] Two.",
      "[[hide emblem#0]] Three.",
      "[[hide emblem#1]] Four.",
      "[[show emblem#1 DAY]] Five.",
      "[[hide emblem]] Six.",
      "[[show emblem#0]] Seven.",
    );
    expect(await readBeats(source, ["emblem"], 7)).toEqual([[], ["emblem"], ["emblem"], [], ["emblem"], [], ["emblem"]]);
  });

  test("two elements a loop draws are hidden one by one", async () => {
    const source = `store marks = { 1, 2 }\n${reading(
      "for mark in marks do\n    emblem { image }\n  end",
      "[[show emblem NIGHT]] Two.",
      "[[hide emblem#0]] Three.",
      "[[hide emblem#1]] Four.",
    )}`;
    expect(await readBeats(source, NAMES, 4)).toEqual([[], ["emblem"], ["emblem"], []]);
  });

  test.each([
    ["an `if` stops drawing", "store on = true", "if on then\n    emblem { image }\n  end", "& on = false"],
    ["a loop stops drawing", "store marks = { 1 }", "for mark in marks do\n    emblem { image }\n  end", "& marks = {}"],
  ])("a picture on an element %s", async (_, stored, hud, stop) => {
    const source = `${stored}\n${reading(hud, "[[show emblem NIGHT]] Two.", stop, "Three.")}`;
    expect(await readBeats(source, NAMES, 3)).toEqual([[], ["emblem"], []]);
  });

  test("a picture shown while its layout is closed", async () => {
    expect(await read("emblem { image }", "[[close hud]] Two.", "[[show emblem NIGHT]] Three.")).toEqual([[], [], []]);
  });

  test("a picture that each line clears", async () => {
    expect(
      await read("emblem #clear { image }", "[[show emblem NIGHT]] Two.", "Three.", "[[show emblem#0 DAY]] Four.", "[[hide emblem]] Five."),
    ).toEqual([[], ["emblem"], [], ["emblem"], []]);
  });

  test("a picture hidden by another name before a save stays uncounted once the save is loaded", async () => {
    for (const [shown, hidden] of [
      ["emblem", "emblem#0"],
      ["emblem#0", "emblem"],
    ]) {
      const source = reading("emblem { image }", `[[show ${shown} NIGHT]] Two.`, `[[hide ${hidden}]] Three.`);
      const h = await start(source);
      await next(h);
      await next(h);
      const loaded = await connected(source, { loadCheckpoint: h.game.save() });
      await flushMicrotasks(20);
      expect(play(loaded, NAMES)).toEqual([]);
      expect(search(loaded, NAMES)).toEqual([]);
    }
  });

  test.each([
    ["emblem", "emblem#0"],
    ["emblem#0", "emblem"],
  ])("a picture shown as `%s` counts until the fade that hides `%s` has ended", async (shown, hidden) => {
    const h = await start(
      reading("emblem { image }", `[[show ${shown} NIGHT]] Two.`, `[[hide ${hidden} with fadeout over 0.5s]] Three.`),
      { holdExits: true } as never,
    );
    await next(h);
    await next(h);
    expect(h.heldExits().length).toBe(1);
    expect(play(h, NAMES)).toEqual(["emblem"]);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(agreed(h, NAMES)).toEqual([]);
  });

  test("a hide of a picture another name has already hidden is no exit", async () => {
    const h = await start(
      reading("emblem { image }", "[[show emblem NIGHT]] Two.", "[[hide emblem#0]] Three.", "[[hide emblem with fadeout over 0.5s]] Four."),
      { holdExits: true } as never,
    );
    await next(h);
    await next(h);
    await next(h);
    expect(h.heldExits().length).toBe(0);
    expect(play(h, NAMES)).toEqual([]);
  });

  test.each(["emblem", "emblem#0"])("a hide of `%s` inside an element that is not showing is no exit", async (hidden) => {
    const h = await start(
      reading(
        "outer #clear {\n    image\n    emblem { image }\n  }",
        "[[show emblem NIGHT]] Two.",
        `[[hide ${hidden} with fadeout over 0.5s]] Three.`,
      ),
      { holdExits: true } as never,
    );
    await next(h);
    expect(play(h, NAMES)).toEqual([]);
    await next(h);
    expect(h.heldExits().length).toBe(0);
    expect(play(h, NAMES)).toEqual([]);
  });

  test.each(["emblem", "emblem#0"])("a hide of `%s` inside an element that each line clears and fills is an exit", async (hidden) => {
    const names = ["action", "emblem"];
    const layout = "replace layout action {\n  content #clear {\n    text\n    emblem { image }\n  }\n}";
    const story = scene("One.", "[[show emblem NIGHT]] Two.", `[[hide ${hidden} with fadeout over 0.5s]] Three.`);
    const h = await start(styled(names, layout, story), { holdExits: true } as never);
    await next(h);
    expect(play(h, names)).toEqual(names);
    await next(h);
    expect(h.heldExits().length).toBe(1);
    expect(play(h, names)).toEqual(names);
    h.releaseExits();
    await flushMicrotasks(20);
    expect(play(h, names)).toEqual(["action"]);
  });

  test.each<[string, string, string, string, boolean[], number]>([
    ["a line's picture that a style took away", "none", "[[show box NIGHT]] Two.", "box", [true, true, false, false, false], 0],
    ["a line's picture that a style took away, by another name", "none", "[[show box NIGHT]] Two.", "box#0", [true, true, false, false, false], 0],
    ["a picture a style put over a line's", "NIGHT", "[[show box NIGHT]] Two.", "box", [true, true, true, true, false], 1],
    ["a picture only a style shows", "DAY", "Two.", "box", [true, true, true, true, false], 1],
  ])("a fade that hides %s", async (_, picture, shown, hidden, seen, exits) => {
    const layout = `layout hud {
  box { image }
  other { image }
}
define style.box {
  image = "DAY"
  (@showing(other)) { image = "${picture}" }
}`;
    const lines = ["[[open hud]] One.", shown, "[[show other NIGHT]] Three.", `[[hide ${hidden} with fadeout over 0.5s]] Four.`];
    const h = await start(styled(["box"], layout, scene(...lines)), { holdExits: true } as never);
    const found: boolean[] = [];
    for (const [beat] of lines.entries()) {
      if (beat > 0) {
        await next(h);
      }
      if (beat < 3) {
        h.game.connection.receive({
          jsonrpc: "2.0",
          method: "ui/style-image",
          params: { element: idsWithClass(h, "box")[0], image: beat === 2 ? picture : "DAY" },
        } as never);
        await flushMicrotasks(20);
      }
      found.push(play(h, ["box"]).length > 0);
    }
    expect(h.heldExits().length).toBe(exits);
    h.releaseExits();
    await flushMicrotasks(20);
    expect([...found, play(h, ["box"]).length > 0]).toEqual(seen);
  });
});

describe("`@showing` counts what the `textstream` page shows (I-5124)", () => {
  const NAMES = ["textstream", "page", "line", "name", "picks", "pick", "chosen", "closing", "rule"];

  const OPEN = `override config.ui {
  layouts_initial = { "textstream" }
}
define character.MARA {
  name = "MARA"
}
`;

  const reading = (...lines: string[]) => styled(NAMES, OPEN, scene(...lines));

  const LINE = ["textstream", "page", "line"];

  const SPOKEN = [...LINE, "name"];

  test.each<[string, string[], string[][]]>([
    ["narration only", ["The train rattles on.", "Cold air.", "A third line."], [LINE, LINE, LINE]],
    ["a speaker on a later line", ["The train rattles on.", "MARA: Did you hear?", "Then quiet."], [LINE, SPOKEN, SPOKEN]],
    ["a speaker on the first line", ["MARA: Did you hear?", "Cold air."], [SPOKEN, SPOKEN]],
    ["a cleared page", ["MARA: Did you hear?", "[[clear textstream]]", "Cold air."], [SPOKEN, LINE]],
    ["a page cleared by a line with words", ["MARA: Did you hear?", "[[clear textstream]] Cold air."], [SPOKEN, LINE]],
    ["a closed page", ["Cold air.", "[[close textstream]] [[open textbox]] Gone."], [LINE, []]],
  ])("%s", async (_, lines, seen) => {
    expect(await readBeats(reading(...lines), NAMES, seen.length)).toEqual(seen);
  });

  test("a heading, and the rule between two scenes", async () => {
    const source = `${reading("$: THE PLATFORM", "-> next")}
scene next
  $: THE TRAIN
end
`;
    const h = await start(source);
    expect(agreed(h, NAMES)).toEqual(LINE);
    await next(h);
    expect(ui(h).state.page.entries.map(({ kind }: { kind: string }) => kind)).toEqual(["heading", "rule", "heading"]);
    expect(agreed(h, NAMES)).toEqual(LINE);
  });

  test("options, and the one that was chosen", async () => {
    const h = await start(reading("choose", "  + [Run.]", "    You run.", "  + [Wait.]", "    You wait.", "end"));
    expect(agreed(h, NAMES)).toEqual(["textstream", "page", "picks", "pick"]);
    const pick = (wire(h.messages) as any[]).find(({ method, params }) => method === "ui/create" && params.name === "pick");
    h.emitEvent("click", pick.params.element);
    await flushMicrotasks(20);
    await typed(h);
    expect(agreed(h, NAMES)).toEqual([...LINE, "chosen"]);
  });

  test("the closing line, on a page with a line and on an empty page", async () => {
    for (const [lines, seen] of [
      [["Cold air."], [...LINE, "closing"]],
      [["Cold air.", "[[clear textstream]]"], ["textstream", "page", "closing"]],
    ] as const) {
      const h = await start(reading(...lines));
      await clickToContinue(h);
      expect(ui(h).state.page.ending).toBeDefined();
      expect(agreed(h, NAMES)).toEqual(seen);
    }
  });

  test.each([
    ["around the page", "outer { page }\n  aside { image }"],
    ["around the page that is drawn", "if off then\n    aside { page }\n  else\n    outer { page }\n  end"],
  ])("an element an author puts %s", async (_, body) => {
    const names = [...NAMES, "outer", "aside"];
    const layout = `store off = false\nreplace layout textstream {\n  ${body}\n}\n`;
    expect(await readBeats(styled(names, `${OPEN}${layout}`, scene("Cold air.")), names, 1)).toEqual([[...LINE, "outer"]]);
  });

  test("a page with a speaker once a save is loaded", async () => {
    const source = reading("Cold air.", "MARA: Did you hear?");
    const h = await start(source);
    await next(h);
    const loaded = await connected(source, { loadCheckpoint: h.game.save() });
    await flushMicrotasks(20);
    expect(play(loaded, NAMES)).toEqual(SPOKEN);
    expect(search(loaded, NAMES)).toEqual(SPOKEN);
  });
});
