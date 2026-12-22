import { afterEach, describe, expect, it } from "vitest";
import { atRest, createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const PICTURED = `define image.BG {
  src = "https://example.com/bg.png"
}

define image.HAPPY {
  src = "https://example.com/happy.png"
}

define image.SAD {
  src = "https://example.com/sad.png"
}

scene start
  [[show backdrop BG]]
  The street is quiet.

  HERO:
    [[show portrait HAPPY]]
    If I am late -- >
    [[show portrait SAD]]
    Do not wait for me.

  Nobody answers.
end

scene other
  Another scene's first line.
  Another scene's last line.
end
`;

const OWN_LAYOUT = `layout main {
  stage {
    backdrop {
      image
    }
    portrait #clear {
      image
    }
  }
  textbox {
    speakername #clear {
      text
    }
    dialogue #clear {
      text
    }
    action #clear {
      text
    }
  }
}

${PICTURED}`;

const CALLING = `store mood = "calm"

function set_mood(v)
  mood = v
  return ""
end

scene start
  HERO:
    {set_mood("cross")}If I am late -- >
    Do not wait for me.
end
`;

const BOUND = `store gold = 5

function pay()
  gold = 7
  return ""
end

layout main {
  textbox {
    badge {
      text "Gold {gold}"
    }
    dialogue #clear {
      text
    }
  }
}

scene start
  HERO:
    If I am late -- >
    Do not wait for me.
end
`;

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;
type Edit = { find: string; replace: string };
type Step = { edits: Edit[]; caret: string };

const harnesses: Harness[] = [];

afterEach(() => {
  for (const h of harnesses.splice(0)) {
    h.dispose();
  }
});

const lineIn = (text: string, find: string) => {
  const line = text.split("\n").findIndex((l) => l.includes(find));
  expect(line, find).toBeGreaterThanOrEqual(0);
  return line;
};

const changeIn = (text: string, { find, replace }: Edit) => {
  const offset = text.indexOf(find);
  expect(offset, find).toBeGreaterThanOrEqual(0);
  const at = (o: number) => {
    const lines = text.slice(0, o).split("\n");
    return { line: lines.length - 1, character: lines.at(-1)!.length };
  };
  return { range: { start: at(offset), end: at(offset + find.length) }, text: replace };
};

async function edited(text: string, cursor: string, steps: readonly Step[], refuse = false) {
  const line = lineIn(text, cursor);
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
  let current = text;
  const shown = [];
  for (const { edits, caret } of steps) {
    const changes = edits
      .map((edit) => changeIn(current, edit))
      .sort((a, b) => b.range.start.line - a.range.start.line);
    current = edits.reduce((now, { find, replace }) => now.replace(find, () => replace), current);
    await h.edit(changes);
    await h.moveCaret(lineIn(current, caret));
    await h.compile();
    await settle(40);
    shown.push({
      path: (h.workerState.player as any).lastDisplayPath?.(),
      frame: atRest(h.snapshotDOM()),
      text: h.overlay.textContent ?? "",
    });
  }
  harnesses.splice(harnesses.indexOf(h), 1);
  h.dispose();
  return shown;
}

async function editedAlike(text: string, cursor: string, steps: readonly Step[]) {
  const own = await edited(text, cursor, steps);
  const full = await edited(text, cursor, steps, true);
  expect(full.map((step) => step.path)).toEqual(full.map(() => ({ beatOnly: false, refused: "refused" })));
  expect(own.map((step) => step.frame)).toEqual(full.map((step) => step.frame));
  return own;
}

const elementIn = (node: any, name: string): unknown =>
  node?.class?.split(" ").includes(name)
    ? node
    : node?.children?.map((child: unknown) => elementIn(child, name)).find((found: unknown) => found !== undefined);

const pictureIn = (frame: unknown, name: string) =>
  JSON.stringify(elementIn(frame, name)).match(/[a-z]+(?=[.]png)/)?.[0];

const BEAT = { beatOnly: true };
const CHECKPOINT = { beatOnly: false, refused: "checkpoint" };

const FIRST = "If I am late -- >";
const ADDED = "Just one more thing.";
const added = { find: FIRST, replace: `${FIRST}\n    ${ADDED}` };
const removed = { find: added.replace, replace: added.find };

describe("adding or removing a dialogue line that puts the cursor in another beat (I-3620)", () => {
  it("repaints only the beat for each line added after a paused one and removed again", async () => {
    const add = { edits: [added], caret: ADDED };
    const remove = { edits: [removed], caret: FIRST };
    const shown = await editedAlike(OWN_LAYOUT, FIRST, [add, remove, add, remove]);
    expect(shown.map(({ path }) => path)).toEqual([BEAT, BEAT, BEAT, BEAT]);
    expect(shown.map(({ text }) => text.includes(ADDED))).toEqual([true, false, true, false]);
    for (const { frame } of shown) {
      expect(JSON.stringify(frame)).toContain("bg.png");
      expect(JSON.stringify(frame)).toContain("happy.png");
    }
  }, 240_000);

  it("shows what a full display shows where the player's own boxes change with the line", async () => {
    const shown = await editedAlike(PICTURED, FIRST, [
      { edits: [added], caret: ADDED },
      { edits: [removed], caret: FIRST },
    ]);
    expect(shown.map(({ path }) => path)).toEqual([BEAT, CHECKPOINT]);
  }, 240_000);

  it("repaints only the beat for a speech added after another and removed again", async () => {
    const speech = { find: "\n  Nobody answers.", replace: `\n  HERO:\n    ${ADDED}\n\n  Nobody answers.` };
    const shown = await editedAlike(PICTURED, "Do not wait for me.", [
      { edits: [speech], caret: ADDED },
      { edits: [{ find: speech.replace, replace: speech.find }], caret: "Do not wait for me." },
    ]);
    expect(shown.map(({ path }) => path)).toEqual([BEAT, BEAT]);
    expect(shown.map(({ text }) => text.includes(ADDED))).toEqual([true, false]);
  }, 240_000);

  it("repaints only the beat for an added line that shows a picture of its own", async () => {
    const replace = `${FIRST}\n    [[show portrait SAD]]\n    ${ADDED}`;
    const shown = await editedAlike(PICTURED, FIRST, [
      { edits: [{ find: FIRST, replace }], caret: ADDED },
      { edits: [{ find: replace, replace: FIRST }], caret: FIRST },
    ]);
    expect(shown.map((step) => pictureIn(step.frame, "portrait"))).toEqual(["sad", "happy"]);
  }, 240_000);

  it("shows the value an added line writes, and the one before it once the line is gone", async () => {
    const replace = `${FIRST}\n    {pay()}${ADDED}`;
    const shown = await editedAlike(BOUND, FIRST, [
      { edits: [{ find: FIRST, replace }], caret: ADDED },
      { edits: [{ find: replace, replace: FIRST }], caret: FIRST },
    ]);
    expect(shown.map(({ text }) => text.match(/Gold (\d+)/)?.[1])).toEqual(["7", "5"]);
  }, 240_000);

  it.each([
    {
      change: "an earlier line changes with the line added",
      text: PICTURED,
      edits: [{ find: "The street is quiet.", replace: "The street is loud." }, added],
      caret: ADDED,
      refused: CHECKPOINT,
    },
    {
      change: "an earlier backdrop goes with the line added",
      text: PICTURED,
      edits: [{ find: "[[show backdrop BG]]", replace: "[[hide backdrop]]" }, added],
      caret: ADDED,
      refused: CHECKPOINT,
    },
    {
      change: "the cursor lands in another scene",
      text: PICTURED,
      edits: [{ find: "Another scene's first line.", replace: `Another scene's first line.\n  ${ADDED}` }],
      caret: ADDED,
      refused: CHECKPOINT,
    },
    {
      change: "the beat on screen writes a value",
      text: CALLING,
      edits: [added],
      caret: ADDED,
      refused: CHECKPOINT,
    },
  ])("takes the full display when $change", async ({ text, edits, caret, refused }) => {
    const [step] = await editedAlike(text, FIRST, [{ edits, caret }]);
    expect(step!.path).toEqual(refused);
  }, 240_000);
});
