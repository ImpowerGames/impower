import { describe, expect, test, vi } from "vitest";
import { type Harness, next, scene, start, ui } from "./harness/showings";
import { flushMicrotasks } from "./harness/uiTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const PICTURES = ["DAY", "NIGHT"]
  .map((name) => `define image.${name} {\n  src = "https://example.com/${name.toLowerCase()}.png"\n}\n`)
  .join("");

const NAMES = ["emblem", "outer", "badge", "mask", "backdrop", "portrait", "continuemark", "hud"];

const story = (hud: string, ...lines: string[]) => `${PICTURES}store pic = "DAY"
component medal() {
  emblem { image "DAY" }
}
layout hud {
  ${hud}
}
override style.stage {
${NAMES.map((name) => `  (@showing(${name})) { image = "NIGHT" }\n`).join("")}}
${scene("[[open hud]] One.", ...lines)}`;

const showing = (h: Harness): string[] => {
  const truth: Record<string, boolean> = ui(h).styleImages.styleConditionTruth();
  return NAMES.filter((name) => truth[`showing:${name}`]);
};

const bothWays = (h: Harness) => {
  const play = showing(h);
  h.game.context.system.simulating = "start";
  const search = showing(h);
  h.game.context.system.simulating = undefined;
  return { play, search };
};

const ownNames = ["emblem", "outer", "badge"];

const read = async (hud: string, lines: readonly string[]) => {
  const h = await start(story(hud, ...lines));
  const seen: string[][] = [];
  for (let beat = 0; beat <= lines.length; beat += 1) {
    if (beat > 0) {
      await next(h);
    }
    const { play, search } = bothWays(h);
    expect(search).toEqual(play);
    seen.push(play.filter((name) => ownNames.includes(name)));
  }
  return seen;
};

describe("`@showing` answers while a route is searched as it does in play for what a layout writes itself (I-4915)", () => {
  test.each<[string, string, string[]]>([
    ["a picture in the element's `image`", `emblem { image "DAY" }`, ["emblem"]],
    ["a picture in an element around it", `outer { emblem { image "DAY" } }`, ["emblem", "outer"]],
    ["a picture named by a value", `emblem { image "{pic}" }`, ["emblem"]],
    ["a picture in a component's body", "medal", ["emblem"]],
    ["a mask", `emblem { mask "DAY" }`, ["emblem"]],
    ["a text", `emblem { text "Hi" }`, ["emblem"]],
    ["a text beside its name", `emblem "Hi"`, ["emblem"]],
    ["a `content` of a kind", `content #kind=badge { image "DAY" }`, ["badge"]],
    ["an `image` that waits for a picture", "emblem { image }", []],
  ])("%s", async (_, hud, names) => {
    expect(await read(hud, [])).toEqual([names]);
  });

  test("a picture in an element that a line fills shows only while the element holds the line's own", async () => {
    expect(await read(`emblem #clear { image "DAY" }`, ["[[show emblem NIGHT]] Two.", "Three."])).toEqual([[], ["emblem"], []]);
    expect(await read(`outer #clear {\n    text\n    emblem { image "DAY" }\n  }`, ["@outer: Two.", "Three."])).toEqual([
      [],
      ["emblem", "outer"],
      [],
    ]);
    expect(await read(`outer {\n    image\n    emblem { image "DAY" }\n  }`, ["[[show outer NIGHT]] Two.", "Three."])).toEqual([
      [],
      ["emblem", "outer"],
      ["emblem", "outer"],
    ]);
  });

  test("a picture beside one that a line shows and then hides", async () => {
    const lines = ["[[show outer NIGHT]] Two.", "[[hide outer]] Three."];
    const shown = [[], ["emblem", "outer"], ["emblem", "outer"]];
    expect(await read(`outer {\n    image\n    emblem { image "DAY" }\n  }`, lines)).toEqual(shown);
    expect(await read(`outer #clear {\n    image\n    emblem { image "DAY" }\n  }`, lines)).toEqual(shown);
  });

  test("a hidden and a closed picture", async () => {
    expect(await read(`emblem { image "DAY" }`, ["[[hide emblem]] Two.", "[[show emblem NIGHT]] Three.", "[[close hud]] Four."])).toEqual([
      ["emblem"],
      [],
      ["emblem"],
      [],
    ]);
  });

  test("the built-in `backdrop`, whose picture is transparent, and the built-in `continuemark`", async () => {
    const h = await start(story(`emblem { image "DAY" }`, "[[show backdrop DAY]] Two.", "[[hide backdrop]] Three."));
    for (const last of [false, false, true]) {
      const { play, search } = bothWays(h);
      expect(search).toEqual(play);
      expect(play).toContain("continuemark");
      expect(play.includes("backdrop")).toBe(!last);
      expect(play).not.toContain("portrait");
      if (!last) {
        await next(h);
      }
    }
  });

  test("a picture written as `#image=` once the player has reported it", async () => {
    const h = await start(story("emblem #image=DAY { image }"));
    const [element] = ui(h).findIds("emblem");
    h.game.connection.receive({ jsonrpc: "2.0", method: "ui/style-image", params: { element, image: "DAY" } } as any);
    await flushMicrotasks(20);
    const { play, search } = bothWays(h);
    expect(play).toContain("emblem");
    expect(search).toEqual(play);
  });
});
