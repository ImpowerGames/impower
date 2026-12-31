import { describe, expect, test } from "vitest";
import { initialLayouts } from "../../src/game/core/classes/presenters/textLayouts";
import { drawnElements, drawnInLayouts } from "./harness/drawnElements";
import { type Harness, connected, elementOf, next, scene, start, ui } from "./harness/showings";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { wire } from "./harness/wireMessages";

const PICTURES = ["DAY", "NIGHT", "HERO", "RIVAL"]
  .map((name) => `define image.${name} {\n  src = "https://example.com/${name.toLowerCase()}.png"\n}\n`)
  .join("");

const HUD = `replace layout main {
  row.hud {
    text "Health"
  }
}
`;

const roots = (h: Harness): string[] => [...ui(h)._mountedLayouts.keys()];

const stored = (h: Harness) => ui(h).state.layout ?? [];

const layoutHolding = (h: Harness, id: string): string | undefined => {
  const holds = (element: any): boolean => element.id === id || element.children.some(holds);
  return roots(h).find((key) => holds(elementOf(h, key)));
};

const pictures = (h: Harness) => {
  const drawn = drawnElements(h);
  return { backdrop: drawn("backdrop"), portrait: drawn("portrait") };
};

const story = (rest: string, ...text: string[]) => `${PICTURES}${rest}${scene(...text)}`;

describe("the pictures in `stage` and the fade in `curtain` (I-3606)", () => {
  test("the layouts always open are mounted in the order they paint", async () => {
    const h = await start(story("", "Hello."));
    expect(initialLayouts(h.game)).toEqual(["stage", "main", "curtain"]);
    expect(roots(h).slice(0, 3)).toEqual(["stage", "main", "curtain"]);
    expect(stored(h)).toEqual([{ path: ["textbox", "action"], auto: true }]);
  });

  test("`@showing` finds the layouts always open while a route is searched, as it does in play, and the pictures they always hold", async () => {
    const conditions = ["stage", "main", "curtain", "emblem", "compass"].map((name) => `  (@showing(${name})) { image = "NIGHT" }\n`).join("");
    const h = await start(
      story(
        `replace layout stage {
  portrait #clear { image }
  emblem #image=DAY { image }
}
replace layout main {
  compass #image=DAY { image }
}
override style.stage {
  (>> portrait) {
  ${conditions}}
}
`,
        "Hello.",
      ),
    );
    const { styleImages } = ui(h);
    const open = { "showing:stage": true, "showing:main": true, "showing:curtain": true };
    expect(styleImages.styleConditionTruth()).toMatchObject(open);
    h.game.context.system.simulating = "start";
    expect(styleImages.styleConditionTruth()).toEqual({ ...open, "showing:emblem": true, "showing:compass": true });
  });

  test("a story's own `main` keeps the pictures and the fade", async () => {
    const h = await start(
      story(HUD, "[[show backdrop DAY]]", "[[show portrait HERO]]", "One.", "[[show backdrop NIGHT using screenfade over 1s]]", "Two."),
    );
    expect(drawnInLayouts(h)).toMatchObject({ stage: ["DAY", "HERO"] });
    expect(ui(h).findIds("hud")).toHaveLength(1);
    expect(ui(h).findIds("screen").map((id: string) => layoutHolding(h, id))).toEqual(["curtain"]);
    await next(h);
    expect(pictures(h).backdrop).toEqual(["NIGHT"]);
  });

  test("a story's own `stage` replaces the built-in one, and its portrait takes the lines' pictures", async () => {
    const h = await start(
      story("replace layout stage {\n  frame {\n    portrait #clear { image }\n  }\n}\n", "[[show portrait HERO]]", "One.", "[[show portrait RIVAL]]", "Two."),
    );
    expect(ui(h).findIds("backdrop")).toEqual([]);
    expect(ui(h).findIds("portrait")).toHaveLength(1);
    expect(pictures(h).portrait).toEqual(["HERO"]);
    await next(h);
    expect(pictures(h).portrait).toEqual(["RIVAL"]);
  });

  test("`[[animate stage …]]` moves the whole layout", async () => {
    const h = await start(story("", "One.", "[[animate stage with shake]]", "Two."));
    h.reset();
    await next(h);
    expect(ui(h).findIds("stage")).toEqual([elementOf(h, "stage").id]);
    const moved = (wire(h.messages) as any[]).filter((m) => m?.method === "ui/write-image" && m.params.target === "stage");
    expect(moved.flatMap((m) => m.params.instructions)).toMatchObject([
      { control: "animate", targetAnimations: [{ $name: "shake" }] },
    ]);
  });

  test("a story's own `stage` or `curtain` holding `content` takes lines as `main` does", async () => {
    for (const name of ["stage", "main", "curtain"]) {
      const h = await start(story(`replace layout ${name} {\n  content #kind=action { text }\n}\n`, "One.", "Two."));
      expect(drawnInLayouts(h)).toEqual({ [name]: ["One."] });
      expect(roots(h)).toEqual(["stage", "main", "curtain"]);
      expect(stored(h)).toEqual([]);
    }
  });
});

describe("what a story writes with `stage` or `curtain` does what it does with `main` (I-3606)", () => {
  const reading = async (source: string) => {
    const h = await start(source);
    const seen = [[roots(h), stored(h)]];
    await next(h);
    seen.push([roots(h), stored(h)]);
    return JSON.stringify(seen);
  };

  test.each([
    ["`open`", (name: string) => story("", "One.", `[[open ${name}]]`, "Two.")],
    [
      "`layouts_initial`",
      (name: string) => story(`override define config.ui {\n  layouts_initial = { "${name}" }\n}\n`, "One.", "Two."),
    ],
  ])("%s", async (_, source) => {
    const main = await reading(source("main"));
    expect(await reading(source("stage"))).toBe(main);
    expect(await reading(source("curtain"))).toBe(main);
  });
});

test.each(["stage", "main", "curtain"])("`[[close %s]]` takes that layout away and saves nothing (I-3606)", async (name) => {
  const h = await start(story("", "One.", `[[close ${name}]]`, "Two.", `[[open ${name}]]`, "Three."));
  const [open, saved] = [roots(h), stored(h)];
  await next(h);
  expect(roots(h)).toEqual(open.filter((key) => key !== name));
  expect(stored(h)).toEqual(saved);
  await next(h);
  expect(roots(h).sort()).toEqual(open.sort());
  expect(stored(h)).toEqual(saved);
});

describe("a save and a checkpoint (I-3606)", () => {
  const SOURCE = story(
    `${HUD}replace layout stage {\n  backdrop { image }\n  portrait { image }\n}\nlayout map {\n  text "Map"\n}\n`,
    "[[show backdrop DAY]]",
    "[[show portrait HERO]]",
    "[[open map]]",
    "One.",
    "Two.",
    "Three.",
  );

  const played = async () => {
    const h = await start(SOURCE);
    await next(h);
    expect(pictures(h)).toEqual({ backdrop: ["DAY"], portrait: ["HERO"] });
    return h;
  };

  const same = (restored: Harness, h: Harness) => {
    expect(pictures(restored)).toEqual(pictures(h));
    expect(roots(restored).sort()).toEqual(roots(h).sort());
    expect(roots(restored)).toEqual(expect.arrayContaining(["curtain", "main", "map", "stage"]));
    expect(stored(restored)).toEqual(stored(h));
    expect(stored(h).flatMap(({ path }: any) => path)).toEqual(expect.not.arrayContaining(["stage"]));
    expect(stored(h).flatMap(({ path }: any) => path)).toEqual(expect.not.arrayContaining(["curtain"]));
  };

  test("a checkpoint loads its pictures and its open layouts", async () => {
    const h = await played();
    const restored = createHarness(SOURCE, 0, {
      reactive: true,
      autoOpenAll: false,
      loadCheckpoint: h.game.checkpointJson(h.game.newestCheckpoint())!,
    });
    await restored.ready;
    await flushMicrotasks(30);
    same(restored, h);
  });

  test("a save loads its pictures and its open layouts", async () => {
    const h = await played();
    const restored = await connected(SOURCE);
    restored.game.context.system.previewing = undefined;
    expect(restored.game.loadToResume(h.game.save())).toBe(true);
    await restored.reconnect();
    restored.game.start();
    await flushMicrotasks(30);
    same(restored, h);
  });
});
