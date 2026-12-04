import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

type Harness = ReturnType<typeof createHarness>;

const ASSETS = `define landscape as image with
  src = "https://example.com/landscape.png"
end

define ui as config with
  layouts_initial = { "textbox" }
end

layout dialogue in textbox {
  dialogue #clear { text }
}
`;

const MAIN_HOLDER = `${ASSETS}
screen textbox {
  frame { slot }
}

layout main {
  picture { image }
}

style picture {
  image = landscape
  @hovered { image = none }
}
`;

const CLEARED_HOLDER = `${ASSETS}
screen textbox {
  frame {
    picture #clear { image }
    slot
  }
}

style picture { image = landscape }

scene start
  Ready.
  [[animate picture to left over 1s]] First move.
  [[animate picture with shake]] Later line.
  Finished. >
end
`;

const settle = async (h: Harness) => {
  for (let i = 0; i < 5; i += 1) {
    h.game.update({ deltaMS: 10000 } as any);
    await flushMicrotasks(30);
  }
};

const open = async (source: string, save?: string) => {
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
  h.game.start();
  await settle(h);
  return h;
};

const click = async (h: Harness) => {
  h.game.clickedToContinue();
  await settle(h);
};

const holderId = (h: Harness) => {
  const ids = (h.game.module.ui as any).findIds("picture");
  expect(ids).toHaveLength(1);
  return ids[0];
};

const reportStyle = async (h: Harness, image: string) => {
  h.game.connection.receive({
    jsonrpc: "2.0",
    method: "ui/style-image",
    params: { element: holderId(h), image },
  } as any);
  await flushMicrotasks(30);
};

const holderShows = (h: Harness) => (h.game.module.ui as any).state.styleImage?.[holderId(h)]?.shows;

const imageWrites = (h: Harness, target: string, from = 0) =>
  h.messages
    .slice(from)
    .flatMap((m: any) => (m.method === "ui/beat" ? m.params.messages : [m]))
    .filter((m: any) => m.method === "ui/write-image" && m.params.target === target)
    .map((m: any) => m.params.instructions);

const lastShow = (h: Harness, target = "picture") =>
  imageWrites(h, target)
    .flat()
    .findLast((instruction: any) => instruction.content?.imageNames);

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
});
