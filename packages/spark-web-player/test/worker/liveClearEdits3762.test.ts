import { afterEach, describe, expect, it } from "vitest";
import { atRest, createPlayerHarness, lettersIn, MAIN_URI, settle } from "./playerHarness";

const story = (clear: string, flag = "true") => `define image.sky {
  src = "https://example.com/sky.png"
}

store flag = true

layout stage_ui {
  photo.brief ${clear} { image }
  photo.kept { image }
  content.left #kind=action ${clear} { text }
  content.right #kind=action { text }
  content.said #kind=dialogue #clear { text }
}

scene start
  [[open stage_ui]]
  flag = ${flag}
  [[show photo sky]]
  Rain falls.
  HERO: One.
  HERO: Two.
  The wind rises.
  HERO: Three.
end
`;

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

const harnesses: Harness[] = [];

afterEach(() => {
  for (const h of harnesses.splice(0)) {
    h.dispose();
  }
});

const lineOf = (text: string, words: string) => text.split("\n").findIndex((line) => line.includes(words));

const frameOf = (h: Harness) => {
  const frame = atRest(h.snapshotDOM());
  const pictures: boolean[] = [];
  const walk = (node: any) => {
    if (node?.class?.split(" ").includes("photo")) {
      pictures.push(JSON.stringify(node).includes("sky.png"));
    }
    node?.children?.forEach(walk);
  };
  walk(frame);
  return {
    pictures,
    left: lettersIn(frame, "left"),
    right: lettersIn(frame, "right"),
    dialogue: lettersIn(frame, "said"),
  };
};

async function openedAt(text: string, words: string) {
  const line = lineOf(text, words);
  const h = await createPlayerHarness({ files: [{ uri: MAIN_URI, text }], startFrom: { file: MAIN_URI, line } });
  harnesses.push(h);
  await h.compile();
  await h.select(line);
  await settle(40);
  return h;
}

const close = (h: Harness) => {
  harnesses.splice(harnesses.indexOf(h), 1);
  h.dispose();
};

async function freshAt(text: string, words: string) {
  const h = await openedAt(text, words);
  const frame = frameOf(h);
  close(h);
  return frame;
}

async function rewrite(h: Harness, from: string, to: string) {
  const before = from.split("\n");
  const after = to.split("\n");
  const changes = before.flatMap((line, index) =>
    line === after[index]
      ? []
      : [
          {
            range: { start: { line: index, character: 0 }, end: { line: index, character: line.length } },
            text: after[index]!,
          },
        ],
  );
  await h.edit(changes);
  await h.compile();
  await settle(40);
}

const LINES = ["Rain falls.", "One.", "Two.", "The wind rises.", "Three."];

const WRITTEN = story("#clear");
const LIVE = story("#clear={flag}");
const UNMARKED = story("", "false");
const LIVE_OFF = story("#clear={flag}", "false");

describe("the preview across an edit of `#clear` (I-3762)", () => {
  it.each([
    ["a written mark to a live one", WRITTEN, LIVE],
    ["a live mark to a written one", LIVE, WRITTEN],
    ["no mark to a live one that is false", UNMARKED, LIVE_OFF],
    ["a live mark that is false to none", LIVE_OFF, UNMARKED],
  ])("an edit from %s keeps what each line shows", async (_edit, from, to) => {
    for (const words of ["Two.", "Three."]) {
      const h = await openedAt(from, words);
      const shown = frameOf(h);
      expect(shown.pictures, words).toHaveLength(2);
      await rewrite(h, from, to);
      expect(frameOf(h), words).toEqual(shown);
      close(h);
      expect(await freshAt(to, words), words).toEqual(shown);
    }
  }, 240_000);

  it("an edit of the line that sets the variable shows what a fresh preview shows", async () => {
    for (const [from, to] of [
      [LIVE, LIVE_OFF],
      [LIVE_OFF, LIVE],
    ] as const) {
      for (const words of ["Two.", "Three."]) {
        const h = await openedAt(from, words);
        await rewrite(h, from, to);
        const shown = frameOf(h);
        close(h);
        expect(shown, words).toEqual(await freshAt(to, words));
      }
    }
    expect(await freshAt(LIVE, "Two.")).toEqual({
      pictures: [false, true],
      left: "",
      right: "Rain falls.",
      dialogue: "Two.",
    });
    expect(await freshAt(LIVE_OFF, "Two.")).toEqual({
      pictures: [true, true],
      left: "Rain falls.",
      right: "Rain falls.",
      dialogue: "Two.",
    });
  }, 240_000);

  it("clicking from line to line shows what a fresh preview of each line shows", async () => {
    for (const text of [LIVE, LIVE_OFF]) {
      const fresh = new Map<string, unknown>();
      for (const words of LINES) {
        fresh.set(words, await freshAt(text, words));
      }
      const h = await openedAt(text, "Three.");
      for (const words of [...LINES, ...[...LINES].reverse()]) {
        await h.select(lineOf(text, words));
        await settle(40);
        expect(frameOf(h), words).toEqual(fresh.get(words));
      }
      close(h);
    }
  }, 240_000);

  it("a picture emptied earlier stays empty at a line that only animates it, once the value is false", async () => {
    const text = LIVE.replace("  photo.kept { image }\n", "  photo.kept { image }\n  photo.line #clear { image }\n").replace(
      "  HERO: Three.",
      "  flag = false\n  [[animate photo with shake]]\n  HERO: Three.",
    );
    const fresh = await freshAt(text, "Three.");
    expect(fresh.pictures.slice(0, 2)).toEqual([false, true]);
    const h = await openedAt(text, "Two.");
    for (const words of ["Three.", "One.", "Three."]) {
      await h.select(lineOf(text, words));
      await settle(40);
      expect(frameOf(h).pictures.slice(0, 2), words).toEqual([false, true]);
    }
    close(h);
  }, 240_000);

  const LOOPED = LIVE.replace(
    "store flag = true\n",
    "store flag = true\nstore items = { { brief = true }, { brief = false }, { brief = true } }\n",
  ).replace(
    "  photo.brief #clear={flag} { image }\n  photo.kept { image }\n",
    "  for item in items do\n    photo #clear={item.brief} { image }\n  end\n",
  );

  it.each([
    ["the words of a later line", (text: string) => text.replace("HERO: Three.", "HERO: Three!"), ["Two.", "The wind rises."]],
    ["the words of the line shown", (text: string) => text.replace("HERO: Two.", "HERO: Two!"), ["Two"]],
    ["the words of an earlier line", (text: string) => text.replace("Rain falls.", "Rain fell."), ["Two.", "Three."]],
    ["the layout", (text: string) => text.replace("  content.right #kind=action { text }", "  content.right.wide #kind=action { text }"), ["Two.", "Three."]],
    [
      "an item's value",
      (text: string) => text.replace("{ brief = false }, { brief = true } }", "{ brief = true }, { brief = false } }"),
      ["Two.", "Three."],
    ],
    [
      "a line that reorders the items",
      (text: string) => text.replace("  The wind rises.", "  items = { items[3], items[2] }"),
      ["Three."],
    ],
  ])("a picture emptied for some of a loop's tables shows what a fresh preview shows after an edit of %s", async (_, edit, lines) => {
    const to = edit(LOOPED);
    const clicks = ["HERO: Two", "HERO: Three", "HERO: One", "HERO: Three"];
    const fresh = new Map<string, unknown>();
    for (const words of new Set([...lines, ...clicks])) {
      fresh.set(words, await freshAt(to, words));
    }
    for (const words of lines) {
      const h = await openedAt(LOOPED, words);
      expect(frameOf(h).pictures, words).toEqual([false, true, false]);
      await rewrite(h, LOOPED, to);
      expect(frameOf(h), words).toEqual(fresh.get(words));
      for (const next of clicks) {
        await h.select(lineOf(to, next));
        await settle(40);
        expect(frameOf(h), `${words} then ${next}`).toEqual(fresh.get(next));
      }
      close(h);
    }
  }, 240_000);
});
