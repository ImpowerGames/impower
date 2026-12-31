import { afterEach, describe, expect, it } from "vitest";
import { atRest, createPlayerHarness, MAIN_URI, settle } from "./playerHarness";
import { createStandInAudio } from "./standInAudio";

const IMAGES = ["BG", "DUSK", "HAPPY", "SAD"]
  .map(
    (name) => `define image.${name} {
  src = "https://example.com/${name.toLowerCase()}.png"
}
`,
  )
  .join("\n");

const PICTURED = `${IMAGES}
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

const OWN_LAYOUT = `replace layout stage {
  backdrop {
    image
  }
  portrait #clear {
    image
  }
}
replace layout main {
  talkbox {
    speakername #clear {
      text
    }
    content #kind=dialogue #clear {
      text
    }
    content #kind=action #clear {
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

replace layout main {
  talkbox {
    badge {
      text "Gold {gold}"
    }
    content #kind=dialogue #clear {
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

const VISITED = `function f()
  return ""
end

replace layout main {
  badge {
    text "{count.visits(-> f)}"
  }
  talkbox {
    content #kind=dialogue #clear {
      text
    }
  }
}

scene start
  HERO: {f()}The earlier line.
  HERO: {f()}The later line.
end
`;

const OPENED = `scene start
  HERO:
    The first box. >
    The second box.

  HERO:
    One box.
end
`;

const EARLIER_STORY = `${IMAGES}
define audio.theme {
  src = "https://example.com/theme.mp3"
}

define audio.storm {
  src = "https://example.com/storm.mp3"
}

replace layout stage {
  backdrop {
    image
  }
  portrait #clear {
    image
  }
  illustration {
    image
  }
}
replace layout main {
  talkbox {
    content #kind=title #clear {
      text
    }
    speakername #clear {
      text
    }
    content #kind=dialogue #clear {
      text
    }
  }
  choices_part {
    choice.0 #clear {
      text
    }
    choice.1 #clear {
      text
    }
  }
}

scene start
  ((play music storm))
  [[show backdrop DUSK]]
  [[show portrait SAD]]
  [[show illustration SAD]]
  HERO: The line before.
  ((play music theme))
  [[show backdrop BG]]
  [[hide illustration]]
  HERO:
    [[show portrait HAPPY]]
    The earlier line.
`;

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;
type Edit = { find: string; replace: string };
type Step = { edits: Edit[]; caret: string };
type Options = { refuse?: boolean; opening?: boolean; heard?: boolean };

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

async function openAt(text: string, line: number, { opening, heard }: Options) {
  const audio = heard ? createStandInAudio() : undefined;
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line },
    ...(audio ? { audio, manualClock: true } : {}),
  });
  harnesses.push(h);
  if (audio) {
    const win = h.overlay.ownerDocument.defaultView as any;
    win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
  }
  await h.compile();
  if (!opening) {
    await h.select(line);
  }
  await settle(40);
  if (audio) {
    await h.controller.handleSetPlayAudio({
      jsonrpc: "2.0",
      id: 1,
      method: "preview/setPlayAudio",
      params: { enabled: true },
    });
    await settle(40);
  }
  const shown = () => ({
    path: (h.workerState.player as any).lastDisplayPath?.(),
    frame: atRest(h.snapshotDOM()),
    text: h.overlay.textContent ?? "",
    sounding: audio?.sounding(),
  });
  return { h, shown };
}

const close = (h: Harness) => {
  harnesses.splice(harnesses.indexOf(h), 1);
  h.dispose();
};

async function opened(text: string, cursor: string, options: Options = {}) {
  const { h, shown } = await openAt(text, lineIn(text, cursor), options);
  const now = shown();
  close(h);
  return now;
}

async function edited(text: string, cursor: string, steps: readonly Step[], options: Options = {}) {
  const { h, shown } = await openAt(text, lineIn(text, cursor), options);
  if (options.refuse) {
    (h.workerState.gameState.game as any).beatOnlyRefusal = () => "refused";
  }
  let current = text;
  const out = [];
  for (const { edits, caret } of steps) {
    const changes = edits
      .map((edit) => changeIn(current, edit))
      .sort((a, b) => b.range.start.line - a.range.start.line);
    current = edits.reduce((now, { find, replace }) => now.replace(find, () => replace), current);
    await h.edit(changes);
    await h.moveCaret(lineIn(current, caret));
    await h.compile();
    await settle(40);
    out.push(shown());
  }
  close(h);
  return out;
}

async function editedAlike(text: string, cursor: string, steps: readonly Step[], options: Options = {}) {
  const own = await edited(text, cursor, steps, options);
  const full = await edited(text, cursor, steps, { ...options, refuse: true });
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
const LAST = "Do not wait for me.";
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
    expect(shown.map(({ frame }) => pictureIn(frame, "backdrop"))).toEqual(["bg", "bg", "bg", "bg"]);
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
    const shown = await editedAlike(PICTURED, LAST, [
      { edits: [speech], caret: ADDED },
      { edits: [{ find: speech.replace, replace: speech.find }], caret: LAST },
    ]);
    expect(shown.map(({ path }) => path)).toEqual([BEAT, BEAT]);
    expect(shown.map(({ text }) => text.includes(ADDED))).toEqual([true, false]);
  }, 240_000);

  it("shows an added line's own picture, and the one before it once the line is gone", async () => {
    const replace = `${FIRST}\n    [[show portrait SAD]]\n    ${ADDED}`;
    const shown = await editedAlike(PICTURED, FIRST, [
      { edits: [{ find: FIRST, replace }], caret: ADDED },
      { edits: [{ find: replace, replace: FIRST }], caret: FIRST },
    ]);
    expect(shown.map(({ frame }) => pictureIn(frame, "portrait"))).toEqual(["sad", "happy"]);
  }, 240_000);

  it("takes the full display for an added line that writes a value the screen shows, and once it is gone", async () => {
    const replace = `${FIRST}\n    {pay()}${ADDED}`;
    const shown = await editedAlike(BOUND, FIRST, [
      { edits: [{ find: FIRST, replace }], caret: ADDED },
      { edits: [{ find: replace, replace: FIRST }], caret: FIRST },
    ]);
    expect(shown.map(({ text }) => text.match(/Gold (\d+)/)?.[1])).toEqual(["7", "5"]);
    expect(shown.map(({ path }) => path)).toEqual([CHECKPOINT, CHECKPOINT]);
  }, 240_000);

  it.each([
    {
      change: "an earlier line changes with the line added",
      text: PICTURED,
      cursor: FIRST,
      edits: [{ find: "The street is quiet.", replace: "The street is loud." }, added],
      caret: ADDED,
      path: CHECKPOINT,
    },
    {
      change: "an earlier backdrop goes with the line added",
      text: PICTURED,
      cursor: FIRST,
      edits: [{ find: "[[show backdrop BG]]", replace: "[[hide backdrop]]" }, added],
      caret: ADDED,
      path: CHECKPOINT,
    },
    {
      change: "the cursor lands in another scene",
      text: PICTURED,
      cursor: FIRST,
      edits: [{ find: "Another scene's first line.", replace: `Another scene's first line.\n  ${ADDED}` }],
      caret: ADDED,
      path: CHECKPOINT,
    },
    {
      change: "the beat on screen writes a value",
      text: CALLING,
      cursor: FIRST,
      edits: [added],
      caret: ADDED,
      path: CHECKPOINT,
    },
    {
      change: "the beat the cursor goes back to writes a value",
      text: CALLING,
      cursor: LAST,
      edits: [{ find: `\n    ${LAST}`, replace: "" }],
      caret: FIRST,
      path: CHECKPOINT,
    },
    {
      change: "the screen counts visits to what the lines call",
      text: VISITED,
      cursor: "The later line.",
      edits: [{ find: "\n  HERO: {f()}The later line.", replace: "" }],
      caret: "The earlier line.",
      path: CHECKPOINT,
    },
  ])("takes the full display when $change", async ({ text, cursor, edits, caret, path }) => {
    const [step] = await editedAlike(text, cursor, [{ edits, caret }]);
    expect(step!.path).toEqual(path);
  }, 240_000);
});

describe("the first edit after a project opens, on a later line than the one shown (I-3537)", () => {
  it("repaints only the beat for a line added to a later speech", async () => {
    const more = { find: "One box.", replace: `One box.\n    ${ADDED}` };
    const steps = [
      { edits: [more], caret: ADDED },
      { edits: [{ find: more.replace, replace: more.find }], caret: "One box." },
    ];
    const opening = { opening: true };
    expect((await opened(OPENED, "scene start", opening)).text).toContain("The first box.");
    const shown = await editedAlike(OPENED, "scene start", steps, opening);
    expect(shown.map(({ path }) => path)).toEqual([BEAT, BEAT]);
    expect(shown.map(({ text }) => text.includes("One box."))).toEqual([true, true]);
    expect(shown.map(({ text }) => text.includes(ADDED))).toEqual([true, false]);
  }, 240_000);
});

describe("an edit that takes the cursor back to an earlier beat (I-3620)", () => {
  const EARLIER = "The earlier line.";
  const heard = { heard: true };

  it.each([
    {
      leaves: "pictures",
      later: `  HERO:
    [[show backdrop DUSK]]
    [[show portrait SAD]]
    [[show illustration SAD]]
    The later line.
`,
      find: "\n    The later line.",
      replace: "",
    },
    {
      leaves: "text in another box",
      later: "  ^: The later line.\n",
      find: "  ^: The later line.\n",
      replace: "",
    },
    {
      leaves: "menu",
      later: `  choose
    * The later line.
      Went left.
    * Another way
      Went right.
  end
`,
      cursor: "choose",
      find: "Another way",
      replace: "Another road",
      path: CHECKPOINT,
    },
    {
      leaves: "music",
      later: "  ((play music storm))\n  HERO: The later line.\n",
      find: "  HERO: The later line.\n",
      replace: "",
    },
  ])("leaves none of the later beat's $leaves, as a fresh display of the line", async (story) => {
    const { later, cursor = "The later line.", find, replace, path = BEAT } = story;
    const text = `${EARLIER_STORY}${later}end\n`;
    const was = await opened(text, cursor, heard);
    const [back] = await edited(text, cursor, [{ edits: [{ find, replace }], caret: EARLIER }], heard);
    const fresh = await opened(text.replace(find, () => replace), EARLIER, heard);
    expect(was.text).toContain("The later line.");
    expect(was.frame).not.toEqual(fresh.frame);
    expect(back!.path).toEqual(path);
    expect(back!.text).toContain(EARLIER);
    expect(back!.text).not.toContain("The later line.");
    expect(back!.frame).toEqual(fresh.frame);
    expect(back!.sounding).toEqual(["audio.theme"]);
    expect(fresh.sounding).toEqual(["audio.theme"]);
  }, 240_000);
});
