import { describe, expect, test, vi } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

type Harness = ReturnType<typeof createHarness>;

const story = (options: { clear?: boolean } = {}) => `define ada as character with
  name = "ADA"
end

define landscape as image with
  src = "https://example.com/landscape.png"
end

define ui as config with
  layouts_initial = { "textbox" }
end

screen textbox {
  frame {
    picture${options.clear ? " #clear" : ""} { image }
    slot
  }
}

layout dialogue in textbox {
  dialogue #clear { text }
}

scene start
  [[show picture landscape]]
  ADA: Ready.
  [[animate picture with shake]] ADA: This line still has words to reveal when the next click arrives.
  ADA: Done. >
end
`;

const SOURCE = story();

const MENU = SOURCE.replace(
  "  [[animate picture with shake]] ADA: This line still has words to reveal when the next click arrives.\n  ADA: Done. >",
  "  [[animate picture with shake]]\n  choose\n    + [Yes.]\n      ADA: Yes. >\n    + [No.]\n      ADA: No. >\n  end",
);

const HOLDER = SOURCE.replace("scene start", "style picture { image = landscape }\n\nscene start").replace(
  "  [[show picture landscape]]\n  ADA: Ready.",
  "  [[show picture landscape]] [[animate picture#0 with shake]] ADA: Ready.",
);

const MIXED_HOLDERS = SOURCE.replace("picture { image }", "picture #clear { image }\n    picture { image }")
  .replace("scene start", "style picture { image = landscape }\n\nscene start")
  .replace("[[show picture landscape]]\n  ADA: Ready.", "[[show picture landscape]] [[animate picture with shake]] ADA: Ready.");

const POSTER = SOURCE.replace(
  "define ui as config",
  'define poster_art as image with\n  src = "https://example.com/poster.png"\nend\n\ndefine ui as config',
)
  .replace("picture { image }", "picture { image }\n    poster #clear { image }")
  .replace("[[animate picture with shake]]", "[[show poster poster_art]] [[animate picture with shake]]");

const settle = async (h: Harness) => {
  for (let i = 0; i < 5; i += 1) {
    h.game.update({ deltaMS: 10000 } as any);
    await flushMicrotasks(30);
  }
};

const open = async (source: string, save?: string, beforeStart?: (h: Harness) => void) => {
  const h = createHarness(source, 0, {
    beforeConnect: (game) => {
      if (save !== undefined) {
        expect(game.loadToResume(save)).toBe(true);
      }
    },
  });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  beforeStart?.(h);
  h.game.start();
  await settle(h);
  return h;
};

const click = async (h: Harness) => {
  h.game.clickedToContinue();
  await settle(h);
};

const saved = (h: Harness) => JSON.parse(h.game.saveHere()!.data);

const pictureRecords = (h: Harness) => structuredClone((h.game.module.ui as any).state.image?.picture ?? []);

const animates = (records: any[]) => records.filter((r) => r.control === "animate");

const holderAnimates = (save: any) =>
  Object.values(save.modules.ui.styleImage ?? {})
    .flatMap((entry: any) => entry.shows ?? [])
    .filter((entry: any) => entry.control === "animate");

const gateNextBeat = (h: Harness) => {
  const assets = h.game.module.assets;
  const isReady = assets.isReady.bind(assets);
  const trigger = assets.trigger.bind(assets);
  let released = false;
  const spies = [
    vi.spyOn(assets, "prepareBeat").mockReturnValueOnce(-3136),
    vi.spyOn(assets, "isReady").mockImplementation((id) => (id === -3136 ? released : isReady(id))),
    vi.spyOn(assets, "trigger").mockImplementation((id) => {
      if (id !== -3136) {
        trigger(id);
      }
    }),
  ];
  return async () => {
    released = true;
    await settle(h);
    for (const spy of spies) {
      spy.mockRestore();
    }
  };
};

describe("redrawing a beat keeps its saved picture records (#3136)", () => {
  test("a resume records the shown beat's picture animation once", async () => {
    const original = await open(SOURCE);
    await click(original);
    const records = pictureRecords(original);
    expect(animates(records)).toHaveLength(1);
    const save = original.game.saveHere()!.data;
    expect(JSON.parse(save).shown).toBeDefined();
    expect(JSON.parse(save).shownStaged).toBe(true);

    const resumed = await open(SOURCE, save);
    expect(pictureRecords(resumed)).toEqual(records);
    expect(saved(resumed).modules.ui.image).toEqual(JSON.parse(save).modules.ui.image);
  });

  test("playing on after a resume records the next animation once", async () => {
    const original = await open(SOURCE);
    const save = original.game.saveHere()!.data;
    expect(animates(pictureRecords(original))).toHaveLength(0);

    const resumed = await open(SOURCE, save);
    expect(animates(pictureRecords(resumed))).toHaveLength(0);
    await click(resumed);
    expect(animates(pictureRecords(resumed))).toHaveLength(1);
  });

  test("a resume keeps a #clear picture the saved beat showed", async () => {
    const source = story({ clear: true });
    const original = await open(source);
    const save = saved(original);
    expect(save.shown.image.picture).toEqual([expect.objectContaining({ control: "show", assets: ["landscape"] })]);
    expect(save.modules.ui.image.picture).toHaveLength(1);

    const resumed = await open(source, JSON.stringify(save));
    expect(pictureRecords(resumed)).toEqual(save.modules.ui.image.picture);
  });

  test("a resume at a menu records the menu's picture animation once", async () => {
    const original = await open(MENU);
    await click(original);
    const save = saved(original);
    expect(save.shown.choices).toHaveLength(2);
    expect(animates(save.modules.ui.image.picture)).toHaveLength(1);

    const resumed = await open(MENU, JSON.stringify(save));
    expect(saved(resumed).shown.choices).toHaveLength(2);
    expect(pictureRecords(resumed)).toEqual(save.modules.ui.image.picture);
  });

  test("a resume keeps a style holder's indexed animation from the same beat", async () => {
    const original = await open(HOLDER);
    const save = saved(original);
    expect(save.shown.image["picture#0"]).toBeDefined();
    expect(holderAnimates(save)).toHaveLength(1);

    const resumed = await open(HOLDER, JSON.stringify(save));
    expect(holderAnimates(saved(resumed))).toEqual(holderAnimates(save));
  });

  test("a resume from a save taken while the beat waited for its assets records the beat", async () => {
    const original = await open(SOURCE);
    gateNextBeat(original);
    original.game.clickedToContinue();
    const save = saved(original);
    expect(save.shown.image.picture[0].control).toBe("animate");
    expect(save.shownStaged).toBeUndefined();
    expect(animates(save.modules.ui.image.picture)).toHaveLength(0);

    const resumed = await open(SOURCE, JSON.stringify(save));
    expect(animates(pictureRecords(resumed))).toHaveLength(1);
  });

  test("switching the display mode redraws the shown beat without recording it again", async () => {
    const h = await open(SOURCE);
    await click(h);
    const before = pictureRecords(h);
    expect(animates(before)).toHaveLength(1);
    expect(h.game.setStartingDisplayMode("textstream")).toBe(true);
    await settle(h);
    expect(h.game.setStartingDisplayMode("textbox")).toBe(true);
    await settle(h);
    expect(pictureRecords(h)).toEqual(before);
  });

  test("switching the display mode while the beat waits for its assets records the beat once", async () => {
    const h = await open(SOURCE);
    const release = gateNextBeat(h);
    h.game.clickedToContinue();
    expect(animates(pictureRecords(h))).toHaveLength(0);
    expect(h.game.setStartingDisplayMode("textstream")).toBe(true);
    await release();
    expect(animates(pictureRecords(h))).toHaveLength(1);
  });

  test("rolling forward onto a beat whose drawing waited for its assets restores its animation", async () => {
    const h = await open(SOURCE);
    const release = gateNextBeat(h);
    h.game.clickedToContinue();
    expect(animates(pictureRecords(h))).toHaveLength(0);
    await release();
    expect(animates(pictureRecords(h))).toHaveLength(1);
    expect((await h.game.rollBack("beat")).moved).toBe(true);
    await settle(h);
    expect(animates(pictureRecords(h))).toHaveLength(0);
    expect((await h.game.rollForward("beat")).moved).toBe(true);
    await settle(h);
    expect(animates(pictureRecords(h))).toHaveLength(1);
  });

  test("a resume keeps both holders of a shared picture when connect cleared one of them", async () => {
    const counts = (data: any) =>
      Object.values(data.modules.ui.styleImage ?? {})
        .map((entry: any) => (entry.shows ?? []).filter((r: any) => r.control === "animate").length)
        .sort();
    const original = await open(MIXED_HOLDERS);
    const save = saved(original);
    expect(save.modules.ui.image.picture.map((r: any) => r.control)).toEqual(["show", "animate"]);
    expect(counts(save)).toEqual([1, 1]);

    const resumed = await open(MIXED_HOLDERS, JSON.stringify(save));
    const after = saved(resumed);
    expect(after.modules.ui.image.picture).toEqual(save.modules.ui.image.picture);
    expect(counts(after)).toEqual([1, 1]);
  });

  test("a display switch or a save while a resumed beat waits for its assets records nothing again", async () => {
    const original = await open(POSTER);
    await click(original);
    const save = saved(original);
    expect(save.modules.ui.image.poster[0].assets).toEqual(["poster_art"]);
    expect(animates(save.modules.ui.image.picture)).toHaveLength(1);

    const switched = await open(POSTER, JSON.stringify(save), (h) => {
      gateNextBeat(h);
    });
    expect(animates(pictureRecords(switched))).toHaveLength(1);
    expect(switched.game.setStartingDisplayMode("textstream")).toBe(true);
    await settle(switched);
    expect(animates(pictureRecords(switched))).toHaveLength(1);

    const waiting = await open(POSTER, JSON.stringify(save), (h) => {
      gateNextBeat(h);
    });
    const again = saved(waiting);
    expect(again.shownStaged).toBe(true);
    const reopened = await open(POSTER, JSON.stringify(again));
    expect(animates(pictureRecords(reopened))).toHaveLength(1);
  });
});
