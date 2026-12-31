import { afterEach, describe, expect, it } from "vitest";
import { atRest, createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const IMAGES = ["BG", "BOX"]
  .map(
    (name) => `define image.${name} {
  src = "https://example.com/${name.toLowerCase()}.png"
}
`,
  )
  .join("\n");

const TEXTBOX = `  talkbox {
    content #kind=dialogue #clear { text }
    content #kind=action #clear { text }
  }`;

const REPLAYED = ["illustration", "backdrop", "portrait", "poster"].flatMap((target) =>
  [`hide ${target}`, `animate ${target} with shake`].map((earlier) => ({ target, earlier })),
);

const replayed = (target: string, earlier: string) => `${IMAGES}
replace layout stage {
  ${target} { image }
}
replace layout main {
  ${TEXTBOX}
}
scene start
  [[${earlier}]]
  Undrawn one.
  Undrawn two.
  [[show ${target} BOX at right]]
  Drawn three.
  Drawn four.
  [[hide ${target}]]
  Hidden five.
end
`;

const STYLED = `${IMAGES}
layout panel {
  box { image }
}

define style.box {
  image = "BOX"
}

replace layout main {
${TEXTBOX}
}
scene start
  [[open panel]]
  [[animate box with shake]]
  Styled one.
  Styled two.
end
`;

const CARDED = `${IMAGES}
replace layout main {
  poster {
    image "BG"
    text
  }
${TEXTBOX}
}
scene start
  Blank zero.
  @poster: Worded one.
  Worded two.
  Worded three.
  [[hide poster]]
  Hidden four.
  Hidden five.
end
`;

const EMPTIED = `${IMAGES}
replace layout main {
  poster {
    image "BG"
    text
  }
${TEXTBOX}
}
scene start
  Blank zero.
  [[hide poster]]
  Hidden one.
  Hidden two.
end
`;

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

const harnesses: Harness[] = [];

afterEach(() => {
  for (const h of harnesses.splice(0)) {
    h.dispose();
  }
});

interface Edit {
  find: string;
  replace: string;
  caret: string;
}

type Steps = readonly [string, ...(string | Edit)[]];

interface Shown {
  frame: any;
  path: { beatOnly: boolean; refused?: string } | undefined;
}

const positionAt = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const rangeOf = (text: string, find: string) => {
  const at = text.indexOf(find);
  expect(at, find).toBeGreaterThanOrEqual(0);
  return { start: positionAt(text, at), end: positionAt(text, at + find.length) };
};

const lineIn = (text: string, find: string) => rangeOf(text, find).start.line;

async function walk(text: string, [first, ...steps]: Steps, refuse: boolean): Promise<Shown[]> {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line: lineIn(text, first) },
  });
  harnesses.push(h);
  await h.compile();
  await h.select(lineIn(text, first));
  await settle(40);
  if (refuse) {
    (h.workerState.gameState.game as any).beatOnlyRefusal = () => "refused";
  }
  const shown: Shown[] = [];
  let current = text;
  for (const step of steps) {
    if (typeof step === "string") {
      await h.select(lineIn(current, step));
    } else {
      const range = rangeOf(current, step.find);
      current = current.replace(step.find, () => step.replace);
      await h.edit([{ range, text: step.replace }]);
      await h.moveCaret(lineIn(current, step.caret));
      await h.compile();
    }
    await settle(40);
    shown.push({
      frame: atRest(h.snapshotDOM()),
      path: (h.workerState.player as any).lastDisplayPath?.(),
    });
  }
  harnesses.splice(harnesses.indexOf(h), 1);
  h.dispose();
  return shown;
}

async function walksAlike(text: string, steps: Steps): Promise<Shown[]> {
  const own = await walk(text, steps, false);
  const full = await walk(text, steps, true);
  expect(full.map(({ path }) => path)).toEqual(full.map(() => ({ beatOnly: false, refused: "refused" })));
  expect(own.map(({ frame }) => frame)).toEqual(full.map(({ frame }) => frame));
  return own;
}

const elementIn = (node: any, name: string): any =>
  node?.class?.split(" ").includes(name)
    ? node
    : node?.children?.map((child: any) => elementIn(child, name)).find((found: any) => found !== undefined);

const picturesIn = (shown: readonly Shown[], name: string) =>
  shown.map(({ frame }) => JSON.stringify(elementIn(frame, name)).match(/[a-z]+(?=[.]png)/)?.[0]);

const kept = (shown: readonly Shown[]) => shown.map(({ path }) => path?.beatOnly);

describe("a kept display of a line after another line's picture (I-3674)", () => {
  it.each(REPLAYED)("takes the picture off on a click back past $earlier", async ({ target, earlier }) => {
    const shown = await walksAlike(replayed(target, earlier), ["Drawn three.", "Undrawn two.", "Drawn four.", "Undrawn two."]);
    expect(picturesIn(shown, target)).toEqual([undefined, "box", undefined]);
    expect(kept(shown)).toEqual([true, true, true]);
  }, 240_000);

  it.each(REPLAYED)("takes the picture off on a click back from the line that hides it past $earlier", async ({ target, earlier }) => {
    const shown = await walksAlike(replayed(target, earlier), ["Drawn four.", "Hidden five.", "Undrawn two."]);
    expect(picturesIn(shown, target).at(-1)).toBeUndefined();
    expect(kept(shown)).toEqual([true, true]);
  }, 240_000);

  it.each(REPLAYED)("takes the picture off when an edit removes the line that shows it past $earlier", async ({ target, earlier }) => {
    const shown = await walksAlike(replayed(target, earlier), [
      "Drawn three.",
      { find: "\n  Drawn three.", replace: "", caret: "Undrawn two." },
    ]);
    expect(picturesIn(shown, target)).toEqual([undefined]);
    expect(kept(shown)).toEqual([true]);
  }, 240_000);

  it("keeps the picture a style gives an element that an earlier line shakes", async () => {
    const shown = await walksAlike(STYLED, [
      "Styled two.",
      { find: "Styled two.", replace: "Styled two more.", caret: "Styled two more." },
      { find: "Styled two more.", replace: "Styled two again.", caret: "Styled two again." },
    ]);
    expect(kept(shown)).toEqual([true, true]);
  }, 240_000);

  it("shows a poster's own picture again on a line that writes the poster after a line that empties it", async () => {
    const shown = await walksAlike(CARDED, ["Blank zero.", "Worded three.", "Worded two.", "Blank zero.", "Hidden five.", "Worded two."]);
    expect(picturesIn(shown, "poster")).toEqual(["bg", "bg", undefined, "bg", "bg"]);
    expect(kept(shown)).toEqual([false, true, false, false, false]);
  }, 240_000);

  it("shows a poster's own picture again on a line that hides the poster after a line that empties it", async () => {
    const shown = await walksAlike(EMPTIED, ["Blank zero.", "Hidden two.", "Blank zero.", "Hidden two."]);
    expect(picturesIn(shown, "poster")).toEqual(["bg", undefined, "bg"]);
    expect(kept(shown)).toEqual([false, false, false]);
  }, 240_000);
});
