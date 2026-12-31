import { afterEach, describe, expect, it } from "vitest";
import { atRest, createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const worded = (action: string) => `replace layout main {
  talkbox {
    speakername { text }
    content #kind=dialogue { text }
    ${action}
  }
}

scene start
  HERO:
    Spoken.
  Narrated words.
  The end.
end
`;

const menu = (second: string) => `replace layout main {
  talkbox {
    content #kind=dialogue { text }
    content.narrated #kind=action { text }
  }
  options {
    choice.0 { text "First" }
    ${second}
  }
}

scene start
  Before.
  choose
    Which way?
    * Go left
      Went left.
    * Go right
      Went right.
  end
end
`;

const pictured = (otherwise: string) => `define image.BOX {
  src = "https://example.com/box.png"
}

define image.HAPPY {
  src = "https://example.com/happy.png"
}

store flag = true

replace layout stage {
  illustration { image "BOX" }
}
replace layout main {
  talkbox {
    content.narrated #kind=action { text }
  }
}

scene start
  Before.
  if flag then
    [[show illustration HAPPY]]
  else
    ${otherwise}
  end
  Later.
end
`;

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

interface Edit {
  find: string;
  replace: string;
}

interface Shown {
  frame: any;
  path: { beatOnly: boolean; refused?: string } | undefined;
  wentBare: boolean;
}

const harnesses: Harness[] = [];

afterEach(() => {
  for (const h of harnesses.splice(0)) {
    h.dispose();
  }
});

const positionAt = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const elementIn = (node: any, name: string): any =>
  node?.class?.split(" ").includes(name)
    ? node
    : node?.children?.map((child: any) => elementIn(child, name)).find((found: any) => found !== undefined);

const wordsIn = (node: any): string => (node?.text ?? "") + (node?.children ?? []).map(wordsIn).join("");

async function editing(text: string, at: string, edits: readonly Edit[], refuse: boolean): Promise<Shown[]> {
  const line = positionAt(text, text.indexOf(at)).line;
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line },
  });
  harnesses.push(h);
  await h.compile();
  await h.select(line);
  await settle(40);
  if (refuse) {
    (h.workerState.gameState.game as any).beatOnlyRefusal = () => "refused";
  }
  const win = h.overlay.ownerDocument.defaultView as any;
  const shown: Shown[] = [];
  let current = text;
  for (const { find, replace } of edits) {
    const offset = current.indexOf(find);
    expect(offset, find).toBeGreaterThanOrEqual(0);
    const range = { start: positionAt(current, offset), end: positionAt(current, offset + find.length) };
    current = current.replace(find, () => replace);
    let wentBare = false;
    const observer = new win.MutationObserver(() => {
      wentBare ||= !h.overlay.querySelector(".content[data-kind=action]")?.textContent?.trim();
    });
    observer.observe(h.overlay, { subtree: true, childList: true, characterData: true });
    await h.edit([{ range, text: replace }]);
    await h.compile();
    await settle(40);
    observer.disconnect();
    shown.push({
      frame: atRest(h.snapshotDOM()),
      path: (h.workerState.player as any).lastDisplayPath?.(),
      wentBare,
    });
  }
  harnesses.splice(harnesses.indexOf(h), 1);
  h.dispose();
  return shown;
}

async function editsAlike(text: string, at: string, edits: readonly Edit[]): Promise<Shown[]> {
  const own = await editing(text, at, edits, false);
  const full = await editing(text, at, edits, true);
  expect(full.map(({ path }) => path)).toEqual(full.map(() => ({ beatOnly: false, refused: "refused" })));
  expect(own.map(({ frame }) => frame)).toEqual(full.map(({ frame }) => frame));
  return own;
}

const words = (shown: readonly Shown[], name: string) => shown.map(({ frame }) => wordsIn(elementIn(frame, name)));

const pictures = (shown: readonly Shown[], name: string) =>
  shown.map(({ frame }) => JSON.stringify(elementIn(frame, name)).match(/[a-z]+(?=[.]png)/)?.[0]);

const paths = (shown: readonly Shown[]) => shown.map(({ path }) => path);

const BEAT = { beatOnly: true };
const LOST = { beatOnly: false, refused: "content" };

const SPEAK = { find: "  Narrated words.", replace: "  HERO: Narrated words." };
const NARRATE = { find: SPEAK.replace, replace: SPEAK.find };

describe("an edit that stops a beat writing an element with words of its own (I-3810)", () => {
  it.each([
    { action: 'content.narrated #kind=action { text "Then" }', narrated: "Narrated words." },
    { action: 'content.narrated #kind=action #clear { text "Then" }', narrated: "Narrated words." },
    { action: 'content.narrated #kind=action { label { text "Then" } }', narrated: "Then" },
  ])("shows $action as a full display does each time the beat stops writing it", async ({ action, narrated }) => {
    const shown = await editsAlike(worded(action), "Narrated words.", [SPEAK, NARRATE, SPEAK]);
    expect(words(shown, "narrated")).toEqual(["Then", narrated, "Then"]);
    expect(paths(shown)).toEqual([LOST, BEAT, LOST]);
    expect(shown.map(({ wentBare }) => wentBare)).toEqual([false, false, false]);
  }, 240_000);

  it("repaints only the beat while the beat still writes the element", async () => {
    const shown = await editsAlike(worded('content.narrated #kind=action { text "Then" }'), "Narrated words.", [
      { find: "Narrated words.", replace: "Narrated wordss." },
      { find: "Narrated wordss.", replace: "Narrated wordsss." },
    ]);
    expect(words(shown, "narrated")).toEqual(["Narrated wordss.", "Narrated wordsss."]);
    expect(paths(shown)).toEqual([BEAT, BEAT]);
  }, 240_000);

  it.each([
    'choice.1 { text "Second" }',
    'choice.1 { label { text "Second" } }',
  ])("shows the words of %s again when an edit removes the choice that wrote over them", async (second) => {
    const shown = await editsAlike(menu(second), "Which way?", [
      { find: "    * Go right\n      Went right.\n", replace: "" },
    ]);
    expect(words(shown, "options")).toEqual(["Go leftSecond"]);
    expect(paths(shown)).toEqual([LOST]);
  }, 240_000);

  it.each([
    "Nothing else.",
    "[[animate illustration with shake]]",
    "[[show illustration]]",
  ])("shows an element's own picture again when an edit puts %s in place of the line's picture", async (otherwise) => {
    const shown = await editsAlike(pictured(otherwise), "if flag then", [{ find: "if flag then", replace: "if not flag then" }]);
    expect(pictures(shown, "illustration")).toEqual(["box"]);
    expect(paths(shown)).toEqual([LOST]);
  }, 240_000);

  it("repaints only the beat when an edit hides the element, and shows its own picture once nothing hides it", async () => {
    const edits = [
      { find: "if flag then", replace: "if not flag then" },
      { find: "[[hide illustration]]", replace: "Nothing else." },
    ];
    const shown = await editing(pictured("[[hide illustration]]"), "if flag then", edits, false);
    const full = await editing(pictured("[[hide illustration]]"), "if flag then", edits, true);
    expect(paths(shown)).toEqual([BEAT, LOST]);
    expect(pictures(shown, "illustration")[1]).toBe("box");
    expect(shown[1]!.frame).toEqual(full[1]!.frame);
  }, 240_000);
});
