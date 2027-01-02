import { describe, expect, test, vi } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";
import { withTravels } from "./harness/pictureTravels";

type Harness = ReturnType<typeof createHarness>;

const story = (options: { clear?: boolean } = {}) => `define character.ada {
  name = "ADA"
}

define image.landscape {
  src = "https://example.com/landscape.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    picture${options.clear ? " #clear" : ""} { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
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

const HOLDER = SOURCE.replace("scene start", "override style.picture { image = \"landscape\" }\n\nscene start").replace(
  "  [[show picture landscape]]\n  ADA: Ready.",
  "  [[show picture landscape]] [[animate picture#0 with shake]] ADA: Ready.",
);

const SHARED_HOLDERS = SOURCE.replace("picture { image }", "picture #clear { image }\n    picture { image }").replace(
  "scene start",
  "override style.picture { image = \"landscape\" }\n\nscene start",
);

const SAME_BEAT_SHARED_HOLDERS = SHARED_HOLDERS.replace(
  "[[show picture landscape]]\n  ADA: Ready.",
  "[[show picture landscape]] [[animate picture with shake]] ADA: Ready.",
);

const withPoster = (source: string, pictureMark = "") =>
  source
    .replace(
      "define ui as config",
      'define image.poster_art {\n  src = "https://example.com/poster.png"\n}\n\ndefine ui as config',
    )
    .replace("picture { image }", `picture${pictureMark} { image }\n    poster #clear { image }`)
    .replace("[[animate picture with shake]]", "[[show poster poster_art]] [[animate picture with shake]]");

const POSTER = withPoster(SOURCE);

const CLEARED_POSTER = withPoster(SOURCE, " #clear");

const STYLED_CLEARED = story({ clear: true })
  .replace("scene start", "override style.picture { image = \"landscape\" }\n\nscene start")
  .replace("  [[show picture landscape]]\n", "");

const HOVER_STYLED = `define image.landscape {
  src = "https://example.com/landscape.png"
}

define image.other {
  src = "https://example.com/other.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

replace layout dialogue {
  content #clear { text }
}

replace layout main {
  picture { image }
}

override style.picture {
  image = "landscape"
  (@hovered) { image = "other" }
}

scene start
  Ready.
  [[animate picture with shake]] A long enough line to stop at.
  Finished. >
end
`;

const ASSETS = `define image.landscape {
  src = "https://example.com/landscape.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout dialogue {
  content #clear { text }
}
`;

const MAIN_HOLDER = `${ASSETS}
replace layout textbox {
  frame { slot { dialogue | action | title | heading | transitional | exchange } }
}

replace layout main {
  picture { image }
}

override style.picture {
  image = "landscape"
  (@hovered) { image = "none" }
}
`;

const CLEARED_HOLDER = `${ASSETS}
replace layout textbox {
  frame {
    picture #clear { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

override style.picture { image = "landscape" }

scene start
  Ready.
  [[animate picture to left over 1s]] First move.
  [[animate picture with shake]] Later line.
  Finished. >
end
`;


const TWO_IMAGES = `define image.landscape {
  src = "https://example.com/landscape.png"
}

define image.other {
  src = "https://example.com/other.png"
}

override config.ui {
  layouts_initial = { }
}

replace layout dialogue {
  content #clear { text }
}
`;

const SHARED_TRAVEL = `${TWO_IMAGES}
replace layout textbox {
  frame {
    picture #clear { image }
    picture { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

override style.picture { image = "landscape" }

scene start
  [[show picture landscape at left]] Ready.
  [[animate picture to right over 1s]] The second line stops here.
  Finished. >
end
`;

const PERSISTENT_TRAVEL = `${TWO_IMAGES}
replace layout textbox {
  frame { slot { dialogue | action | title | heading | transitional | exchange } }
}

replace layout main {
  picture { image }
}

override style.picture {
  image = "landscape"
  (@hovered) { image = "other" }
}

scene start
  [[show picture landscape at left]] Ready.
  [[animate picture to right over 1s]] The second line stops here.
  Finished. >
end
`;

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

const saveData = (h: Harness) => h.game.saveHere()!.data;

const saved = (h: Harness) => JSON.parse(saveData(h));

const liveState = (h: Harness) => (h.game.module.ui as any).state;

const pictureRecords = (h: Harness) => structuredClone(liveState(h).image?.picture ?? []);

const animates = (records: any[]) => records.filter((r) => r.control === "animate");

const holderAnimateCounts = (h: Harness) =>
  Object.values(liveState(h).styleImage ?? {})
    .map((entry: any) => animates(entry.shows ?? []).length)
    .sort();

const reportStyle = async (h: Harness, image: string) => {
  const ids = (h.game.module.ui as any).findIds("picture");
  expect(ids).toHaveLength(1);
  h.game.connection.receive({
    jsonrpc: "2.0",
    method: "ui/style-image",
    params: { element: ids[0], image },
  } as any);
  await flushMicrotasks(30);
};

const holderRecords = (h: Harness) =>
  Object.values(liveState(h).styleImage ?? {}).map((entry: any) =>
    (entry.shows ?? []).map((r: any) => [r.control, r.assets ?? []]),
  );

const visiblePicture = (h: Harness) => {
  let visible: unknown;
  const sent = h.messages
    .flatMap((m: any) => ((m.method === "ui/batch" && m.params?.beat !== undefined) ? m.params.messages : [m]))
    .filter((m: any) => m.method === "ui/write-image" && m.params.target === "picture");
  for (const m of sent) {
    if (m.params.instructions.length === 0) {
      visible = undefined;
    }
    for (const instruction of m.params.instructions) {
      if (instruction.control === "hide") {
        visible = undefined;
      }
      if (instruction.content?.imageNames?.length) {
        visible = instruction.content.imageNames;
      }
    }
  }
  return visible;
};

const holderId = (h: Harness) => {
  const ids = (h.game.module.ui as any).findIds("picture");
  expect(ids).toHaveLength(1);
  return ids[0];
};

const holderShows = (h: Harness) => (h.game.module.ui as any).state.styleImage?.[holderId(h)]?.shows;

const imageWrites = (h: Harness, target: string, from = 0) =>
  h.messages
    .slice(from)
    .flatMap((m: any) => ((m.method === "ui/batch" && m.params?.beat !== undefined) ? m.params.messages : [m]))
    .filter((m: any) => m.method === "ui/write-image" && m.params.target === target)
    .map((m: any): any[] => withTravels(m.params).instructions);

const lastShow = (h: Harness, target = "picture") =>
  imageWrites(h, target)
    .flat()
    .findLast((instruction: any) => instruction.content?.imageNames);

const pictureIds = (h: Harness): string[] => (h.game.module.ui as any).findIds("picture");

const framingByHolder = (h: Harness, from = 0, previous = new Map<string, unknown>()) => {
  const framing = new Map(previous);
  const writes = h.messages
    .slice(from)
    .flatMap((m: any) => ((m.method === "ui/batch" && m.params?.beat !== undefined) ? m.params.messages : [m]))
    .filter((m: any) => m.method === "ui/write-image" && m.params.target === "picture")
    .map((m: any): any => withTravels(m.params));
  for (const write of writes) {
    for (const id of write.elements ?? pictureIds(h)) {
      if (write.instructions.length === 0) {
        framing.delete(id);
      }
      for (const instruction of write.instructions) {
        if (instruction.content?.imageNames) {
          framing.set(id, instruction.framing);
        } else if (instruction.control === "hide") {
          framing.delete(id);
        } else if (instruction.travel?.framing) {
          framing.set(id, instruction.travel.framing);
        }
      }
    }
  }
  return pictureIds(h).map((id) => framing.get(id));
};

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

describe("redrawing a beat records its pictures once (#3136)", () => {
  test("a resume records the shown beat's picture animation once, and a save after it equals the original", async () => {
    const original = await open(SOURCE);
    await click(original);
    const records = pictureRecords(original);
    expect(animates(records)).toHaveLength(1);
    const save = saveData(original);
    expect(animates(JSON.parse(save).modules.ui.image.picture)).toHaveLength(0);

    const resumed = await open(SOURCE, save);
    expect(pictureRecords(resumed)).toEqual(records);
    const recordKeys = (ui: any) => ({
      image: ui.image,
      styleImage: ui.styleImage,
      styleImageNames: ui.styleImageNames,
      styleConditions: ui.styleConditions,
      pictureCleared: ui.pictureCleared,
    });
    expect(recordKeys(saved(resumed).modules.ui)).toEqual(recordKeys(JSON.parse(save).modules.ui));
  });

  test("playing on after a resume records the next animation once", async () => {
    const original = await open(SOURCE);
    const save = saveData(original);
    expect(animates(pictureRecords(original))).toHaveLength(0);

    const resumed = await open(SOURCE, save);
    expect(animates(pictureRecords(resumed))).toHaveLength(0);
    await click(resumed);
    expect(animates(pictureRecords(resumed))).toHaveLength(1);
  });

  test("a resume keeps a #clear picture the saved beat showed", async () => {
    const source = story({ clear: true });
    const original = await open(source);
    const records = pictureRecords(original);
    expect(records).toEqual([expect.objectContaining({ control: "show", assets: ["landscape"] })]);

    const resumed = await open(source, saveData(original));
    expect(pictureRecords(resumed)).toEqual(records);
  });

  test("a resume at a menu records the menu's picture animation once", async () => {
    const original = await open(MENU);
    await click(original);
    const save = saved(original);
    expect(save.shown.choices).toHaveLength(2);
    const records = pictureRecords(original);
    expect(animates(records)).toHaveLength(1);

    const resumed = await open(MENU, JSON.stringify(save));
    expect(saved(resumed).shown.choices).toHaveLength(2);
    expect(pictureRecords(resumed)).toEqual(records);
  });

  test("a resume keeps a style holder's indexed animation from the same beat", async () => {
    const original = await open(HOLDER);
    expect(saved(original).shown.image["picture#0"]).toBeDefined();
    expect(holderAnimateCounts(original)).toEqual([1]);

    const resumed = await open(HOLDER, saveData(original));
    expect(holderAnimateCounts(resumed)).toEqual([1]);
  });

  test("a resume keeps both holders of a shared picture when connect cleared one of them", async () => {
    const original = await open(SAME_BEAT_SHARED_HOLDERS);
    const records = pictureRecords(original);
    expect(records.map((r: any) => r.control)).toEqual(["show", "animate"]);
    expect(holderAnimateCounts(original)).toEqual([1, 1]);

    const resumed = await open(SAME_BEAT_SHARED_HOLDERS, saveData(original));
    expect(pictureRecords(resumed)).toEqual(records);
    expect(holderAnimateCounts(resumed)).toEqual([1, 1]);
  });

  test("a resume keeps a later beat's animation in both holders of a shared picture", async () => {
    const original = await open(SHARED_HOLDERS);
    await click(original);
    expect(saved(original).shown.image.picture.map((r: any) => r.control)).toEqual(["animate"]);
    const records = pictureRecords(original);
    expect(holderAnimateCounts(original)).toEqual([1, 1]);

    const resumed = await open(SHARED_HOLDERS, saveData(original));
    expect(pictureRecords(resumed)).toEqual(records);
    expect(holderAnimateCounts(resumed)).toEqual([1, 1]);
  });

  test("a resume from a save taken while the beat waited for its assets records the beat", async () => {
    const original = await open(SOURCE);
    gateNextBeat(original);
    original.game.clickedToContinue();
    const save = saved(original);
    expect(save.shown.image.picture[0].control).toBe("animate");
    expect(animates(save.modules.ui.image.picture)).toHaveLength(0);

    const resumed = await open(SOURCE, JSON.stringify(save));
    expect(animates(pictureRecords(resumed))).toHaveLength(1);
  });

  test("a display switch or a save while a resumed beat waits for its assets records nothing again", async () => {
    const original = await open(POSTER);
    await click(original);
    const records = pictureRecords(original);
    expect(liveState(original).image.poster[0].assets).toEqual(["poster_art"]);
    expect(animates(records)).toHaveLength(1);
    const save = saveData(original);

    const switched = await open(POSTER, save, (h) => {
      gateNextBeat(h);
    });
    expect(switched.game.setStartingDisplayMode("textstream")).toBe(true);
    await settle(switched);
    expect(pictureRecords(switched)).toEqual(records);

    const waiting = await open(POSTER, save, (h) => {
      gateNextBeat(h);
    });
    const reopened = await open(POSTER, saveData(waiting));
    expect(pictureRecords(reopened)).toEqual(records);
  });

  test("a save while a resumed beat waits for its assets keeps an earlier #clear picture's show", async () => {
    const original = await open(CLEARED_POSTER);
    await click(original);
    const records = pictureRecords(original);
    expect(records.map((r: any) => r.control)).toEqual(["show", "animate"]);
    const save = saveData(original);

    const direct = await open(CLEARED_POSTER, save);
    expect(pictureRecords(direct)).toEqual(records);

    const waiting = await open(CLEARED_POSTER, save, (h) => {
      gateNextBeat(h);
    });
    const reopened = await open(CLEARED_POSTER, saveData(waiting));
    expect(pictureRecords(reopened)).toEqual(records);
  });

  test("saving twice while a resumed beat waits for its assets keeps an earlier #clear picture's show", async () => {
    const original = await open(CLEARED_POSTER);
    const release = gateNextBeat(original);
    original.game.clickedToContinue();
    const first = saveData(original);
    await release();
    const records = pictureRecords(original);
    expect(records.map((r: any) => r.control)).toEqual(["show", "animate"]);

    const waiting = await open(CLEARED_POSTER, first, (h) => {
      gateNextBeat(h);
    });
    const reopened = await open(CLEARED_POSTER, saveData(waiting));
    expect(pictureRecords(reopened)).toEqual(records);
  });

  test("a resume keeps and draws a later beat's animation on a #clear picture its style supplies", async () => {
    const original = await open(STYLED_CLEARED);
    await reportStyle(original, "landscape");
    expect(holderRecords(original)).toEqual([[["show", ["landscape"]]]]);
    await click(original);
    const expected = [[["show", ["landscape"]], ["animate", []]]];
    expect(holderRecords(original)).toEqual(expected);
    expect(visiblePicture(original)).toEqual("landscape");
    expect(saved(original).modules.ui.image?.picture).toBeUndefined();

    const resumed = await open(STYLED_CLEARED, saveData(original));
    await reportStyle(resumed, "landscape");
    expect(holderRecords(resumed)).toEqual(expected);
    expect(visiblePicture(resumed)).toEqual("landscape");
  });

  test("switching the display mode keeps a style picture the player reported after the beat drew", async () => {
    const h = await open(HOVER_STYLED);
    await reportStyle(h, "landscape");
    await click(h);
    await reportStyle(h, "other");
    expect(holderRecords(h)).toEqual([[["show", ["other"]]]]);
    const [element] = (h.game.module.ui as any).findIds("picture");
    expect(h.game.setStartingDisplayMode("textstream")).toBe(true);
    await settle(h);
    expect((h.game.module.ui as any).findIds("picture")).toEqual([element]);
    expect(holderRecords(h)).toEqual([[["show", ["other"]]]]);
    expect(visiblePicture(h)).toEqual("other");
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
});

describe("style holders through a display switch and a resume (#3136)", () => {
  test("a display switch keeps a mounted holder's first style report", async () => {
    const h = await open(`${MAIN_HOLDER}
scene start
  Ready.
  [[animate picture to left over 1s]] Finished. >
end
`);
    expect(holderShows(h)).toBeUndefined();
    await reportStyle(h, "landscape");
    const before = structuredClone(holderShows(h));
    expect(before).toEqual([expect.objectContaining({ control: "show", assets: ["landscape"] })]);
    const element = holderId(h);
    expect(h.game.setStartingDisplayMode("textstream")).toBe(true);
    await settle(h);
    expect(holderId(h)).toBe(element);
    expect(holderShows(h)).toEqual(before);
    await click(h);
    expect(holderShows(h)?.[0].at).toBe("left");
  });

  test("a display switch keeps a mounted holder's later style hide on screen and in its record", async () => {
    const h = await open(`${MAIN_HOLDER}
scene start
  Ready.
  [[show picture landscape]] A long enough line to stop at.
  Finished. >
end
`);
    await reportStyle(h, "landscape");
    await click(h);
    await reportStyle(h, "none");
    expect(holderShows(h)).toEqual([]);
    const element = holderId(h);
    const from = h.messages.length;
    expect(h.game.setStartingDisplayMode("textstream")).toBe(true);
    await settle(h);
    expect(holderId(h)).toBe(element);
    expect(holderShows(h)).toEqual([]);
    const visibility = imageWrites(h, "picture", from).filter(
      (instructions: any[]) => instructions.length === 0 || instructions.some((i: any) => i.content?.imageNames),
    );
    expect(visibility.length).toBeGreaterThan(0);
    expect(visibility.at(-1)).toEqual([]);
  });

  test("a display switch that drops a holder does not bring its record back", async () => {
    const h = await open(CLEARED_HOLDER);
    await reportStyle(h, "landscape");
    await click(h);
    const old = holderId(h);
    expect(holderShows(h)?.[0].at).toBe("left");
    expect(h.game.setStartingDisplayMode("textstream")).toBe(true);
    await settle(h);
    expect((h.game.module.ui as any).findIds("picture")).toEqual([]);
    expect((h.game.module.ui as any).state.styleImage?.[old]).toBeUndefined();
    expect(h.game.setStartingDisplayMode("textbox")).toBe(true);
    await settle(h);
    expect(holderId(h)).not.toBe(old);
    await reportStyle(h, "landscape");
    expect(holderShows(h)).toEqual([expect.objectContaining({ control: "show", assets: ["landscape"] })]);
    expect(holderShows(h)?.[0].at).toBeUndefined();
  });

  test("a resume redraws a style-supplied #clear holder with its framing", async () => {
    const h = await open(CLEARED_HOLDER);
    await reportStyle(h, "landscape");
    await click(h);
    await click(h);
    const save = h.game.saveHere()!.data;
    const travel = imageWrites(h, "picture")
      .flat()
      .find((instruction: any) => instruction.travel?.framing);
    expect(travel?.travel.framing).toBeDefined();

    const resumed = await open(CLEARED_HOLDER, save);
    expect(holderShows(resumed)).toEqual([
      expect.objectContaining({ control: "show", at: "left" }),
      expect.objectContaining({ control: "animate" }),
    ]);
    expect(lastShow(resumed)?.framing).toEqual(travel.travel.framing);
  });

  test("a resume draws both holders of a shared picture at the saved beat's travel destination", async () => {
    const original = await open(SHARED_TRAVEL);
    await click(original);
    const save = saveData(original);
    const expected = framingByHolder(original);
    expect(expected).toHaveLength(2);
    expect(expected[0]).toBeDefined();
    expect(expected[1]).toEqual(expected[0]);

    const resumed = await open(SHARED_TRAVEL, save);
    expect(framingByHolder(resumed)).toEqual(expected);
  });

  test("a save keeps a style picture the player reported after the beat, and a resume draws it", async () => {
    const original = await open(PERSISTENT_TRAVEL);
    await reportStyle(original, "landscape");
    await reportStyle(original, "other");
    expect(holderShows(original)?.[0]?.assets).toEqual(["other"]);

    const resumed = await open(PERSISTENT_TRAVEL, saveData(original));
    expect(holderShows(resumed)?.[0]?.assets).toEqual(["other"]);
    await reportStyle(resumed, "other");
    expect(holderShows(resumed)?.[0]?.assets).toEqual(["other"]);
    expect(lastShow(resumed)?.content?.imageNames).toEqual("other");
  });

  test("a display switch while a resumed beat waits for its assets keeps a held holder at its saved framing", async () => {
    const original = await open(PERSISTENT_TRAVEL);
    await click(original);
    expect(holderShows(original)?.[0]?.at).toBe("right");
    const expected = framingByHolder(original);
    const save = saveData(original);

    const waiting = await open(PERSISTENT_TRAVEL, save, (h) => {
      gateNextBeat(h);
    });
    const element = holderId(waiting);
    const from = waiting.messages.length;
    expect(waiting.game.setStartingDisplayMode("textstream")).toBe(true);
    await settle(waiting);
    expect(holderId(waiting)).toBe(element);
    expect(liveState(waiting).image?.picture?.[0]?.at).toBe("right");
    expect(holderShows(waiting)?.[0]?.at).toBe("right");
    expect(framingByHolder(waiting, from, new Map())).toEqual(expected);
  });

  test("a save while a resumed beat waits for its assets keeps a style report received during the wait", async () => {
    const original = await open(PERSISTENT_TRAVEL);
    await reportStyle(original, "landscape");
    await click(original);
    const save = saveData(original);

    const waiting = await open(PERSISTENT_TRAVEL, save, (h) => {
      gateNextBeat(h);
    });
    await reportStyle(waiting, "other");
    expect(holderShows(waiting)?.[0]?.assets).toEqual(["other"]);
    expect(saved(waiting).modules.ui.styleImage[holderId(waiting)].shows[0].assets).toEqual(["other"]);
  });

  test("a style report of the same picture while a resumed beat waits keeps the holder's saved framing", async () => {
    const original = await open(CLEARED_HOLDER);
    await reportStyle(original, "landscape");
    await click(original);
    expect(holderShows(original)?.[0]?.at).toBe("left");
    const save = saveData(original);

    let release: (() => Promise<void>) | undefined;
    const waiting = await open(CLEARED_HOLDER, save, (h) => {
      release = gateNextBeat(h);
    });
    await reportStyle(waiting, "landscape");
    const holder = holderId(waiting);
    expect(saved(waiting).modules.ui.styleImage[holder].shows[0].at).toBe("left");
    await release!();
    expect(holderShows(waiting)?.[0]?.at).toBe("left");
  });

  test("a style report received while a resumed beat waits for its assets survives the beat drawing", async () => {
    const original = await open(PERSISTENT_TRAVEL);
    await reportStyle(original, "landscape");
    await click(original);
    const save = saveData(original);

    let release: (() => Promise<void>) | undefined;
    const waiting = await open(PERSISTENT_TRAVEL, save, (h) => {
      release = gateNextBeat(h);
    });
    await reportStyle(waiting, "other");
    expect(holderShows(waiting)?.[0]?.assets).toEqual(["other"]);
    await release!();
    expect(holderShows(waiting)?.[0]?.assets).toEqual(["other"]);
    expect(lastShow(waiting)?.content?.imageNames).toEqual("other");
  });
});
