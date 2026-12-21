import { AddCompilerFileMessage } from "@impower/sparkdown/src/compiler/messages";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DisplayPreviewMessage } from "../../src/main/workers/messages/DisplayPreviewMessage";
import { programIdentity } from "../../src/utils/programIdentity";
import { atRest, createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const SOURCE = `define image.BG {
  src = "https://example.com/bg.png"
}

define image.DUSK {
  src = "https://example.com/dusk.png"
}

define image.HAPPY {
  src = "https://example.com/happy.png"
}

define image.SAD {
  src = "https://example.com/sad.png"
}

define audio.theme {
  src = "https://example.com/theme.wav"
}

store open = true



scene start
  ((play music theme))
  [[show backdrop BG]]
  HERO:
    The first line.

  HERO:
    [[show portrait HAPPY]]
    The second line.

  [[show backdrop BG]]
  HERO:
    The third line.

  HERO:
    [[show portrait SAD]]
    The fourth line.
    And a fifth.

  if open then
    choose
      * Go left
        Went left.
      * Go right
        Went right.
    end
  end
  The end of the scene.
end

scene other
  OTHER:
    Another scene's line.
end

store late = 1
`;

const lineIn = (text: string, find: string) =>
  text.split("\n").findIndex((l) => l.includes(find));
const BACKDROP = lineIn(SOURCE, "The third line.") - 2;
const PORTRAIT = lineIn(SOURCE, "[[show portrait HAPPY]]");
const SECOND = lineIn(SOURCE, "The second line.");
const MENU = lineIn(SOURCE, "if open then");
const FOURTH = lineIn(SOURCE, "The fourth line.");

const BOUND = `define image.HAPPY {
  src = "https://example.com/happy.png"
}

define image.SAD {
  src = "https://example.com/sad.png"
}

store pic = "HAPPY"

function set_pic(name)
  pic = name
  return ""
end

layout main {
  stage {
    badge {
      image "{pic}"
    }
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  Before.
  HERO: {set_pic("HAPPY")}First. > Second.
end
`;
const SETS = lineIn(BOUND, "First. > Second.");

const BRANCHED = `store mode = false

function set_mode(v)
  mode = v
  return ""
end

layout main {
  textbox {
    if mode then
      dialogue #clear {
        text
      }
    else
      dialogue #clear {
        text
      }
    end
  }
}



scene start
  Before.
  HERO: {set_mode(true)}First. > Second.
end
`;
const PICKS = lineIn(BRANCHED, "First. > Second.");

const BRANCHED_INSIDE = BRANCHED.replace(
  `    if mode then
      dialogue {
        text
      }
    else
      dialogue {
        text
      }
    end`,
  `    dialogue {
      if mode then
        text
      else
        text
      end
    }`,
);

const SHARED = `layout main {
  textbox {
    speakername.dialogue #clear {
      text
    }
  }
}








scene start
  Before.
  HERO: First.
  HERO: Second.
end
`;
const SAYS = lineIn(SHARED, "HERO: Second.");

const MERGED = `store mode = false

function set_mode(v)
  mode = v
  return ""
end

layout main {
  textbox {
    if mode then
      title.action {
        text "Slot:"
      }
    else
      title {
        text "Slot:"
      }
      action {
        text "Slot:"
      }
    end
  }
}



scene start
  ^: Heading.
  {set_mode(false)}First. > Second.
end
`;
const MERGES = lineIn(MERGED, "First. > Second.");

const COUNTED = MERGED.replace(
  "store mode = false\n",
  `store mode = false
store evaluations = 0

function bump()
  evaluations = evaluations + 1
  return evaluations
end
`,
).replace(
  "  textbox {\n    if mode then",
  `  textbox {
    badge {
      text "{bump()}"
    }
    if mode then`,
);

const ORDERED = `store visible = true
store evaluations = 0

function bump()
  evaluations = evaluations + 1
  return evaluations
end

layout main {
  textbox {
    badge {
      text "{bump()}"
    }
    if visible then
      badge {
        text "{bump()}"
      }
    end
    dialogue #clear {
      text
    }
    badge {
      text "{bump()}"
    }
  }
}



scene start
  HERO: First. > Second.
end
`;

const SWAPPED = `define image.HAPPY {
  src = "https://example.com/happy.png"
}

layout main {
  stage {
    backdrop.portrait #clear {
      image
    }
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  HERO:
    Before.

  HERO:
    [[show portrait HAPPY]]
    Then it rained.
end
`;
const RAINED = lineIn(SWAPPED, "[[show portrait HAPPY]]");

const PERSISTENT = `store word = "First."

function set_word(v)
  word = v
  return ""
end

layout main {
  textbox {
    dialogue {
      text "Says:"
    }
  }
}



scene start
  Before.
  HERO: {set_word("First.")}{word} > Second.
end
`;
const ACTS = lineIn(PERSISTENT, "> Second.");

const PLACEHOLDER = `layout main {
  textbox {
    speakername #clear {
      text
    }
    dialogue {
      text "Says:"
    }
    action #clear {
      text
    }
  }
}



scene start
  Before.
  HERO:
    Spoken.
end
`;
const SPOKEN = lineIn(PLACEHOLDER, "Spoken.");

const IMPLIED = `define image.HAPPY {
  src = "https://example.com/happy.png"
}

layout main {
  stage {
    portrait #clear {
      image
    }
    badge {
      image "HAPPY:sad"
    }
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  Before.
  HERO:
    [[show portrait HAPPY:sad]]
    Then it rained.
end
`;
const IMPLIES = lineIn(IMPLIED, "[[show portrait HAPPY:sad]]");

const OPENS = `layout main {
  textbox {
    dialogue #clear {
      text
    }
  }
}

layout hud {
  stats {
    text "HUD"
  }
}



scene start
  Before.
  HERO:
    [[open hud]]
    Opened.
end
`;
const OPENED = lineIn(OPENS, "Opened.");

const UNTAKEN = `define image.HAPPY {
  src = "https://example.com/happy.png"
}

store skip = true



scene start
  HERO:
    Taken.

  if skip then
    HERO:
      Taken branch.
  else
    HERO:
      Never said.
  end

  HERO:
    [[show portrait HAPPY]]
    The said line.
end
`;
const SAID = lineIn(UNTAKEN, "The said line.");

const BADGED = `store mode = false

function set_mode(v)
  mode = v
  return ""
end

layout main {
  button "Unset" @click=set_mode(false)
  badge {
    text "{mode}"
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  Before.
  HERO: {set_mode(true)}Spoken.
end
`;
const SETS_MODE = lineIn(BADGED, "Spoken.");

const BADGED_BEFORE = BADGED.replace(
  `  Before.
  HERO: {set_mode(true)}Spoken.`,
  `  HERO: {set_mode(true)}Before.
  HERO: Spoken.`,
);
const SPEAKS = lineIn(BADGED_BEFORE, "HERO: Spoken.");

const RAWSET = BADGED.replace("store mode = false", "store flags = { mode = false }")
  .replace("  mode = v\n", '  rawset(flags, "mode", v)\n')
  .replace('text "{mode}"', 'text "{flags.mode}"');

const RAWSET_BUILD = `store counter = { n = 0 }

function bump()
  rawset(counter, "n", counter.n + 1)
  return ""
end

layout main {
  badge {
    text "{bump()}"
  }
  tally {
    text "{counter.n}"
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  Before.
  HERO: Spoken.
end
`;

const READS = (binding: string) => `layout main {
  badge {
    text "{${binding}}"
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  Before.
  HERO: Spoken.
end
`;

const VISITED = `function f()
  return ""
end

layout main {
  badge {
    text "{count.visits(-> f)}"
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  Before.
  HERO: {f()}Spoken.
end
`;

const CALLING = (call: string, bound: string) => `function shout(s)
  return s
end

layout main {
  badge {
    text "{${bound}}"
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  Before.
  HERO: ${call ? `{${call}}` : ""}Spoken.
end
`;

const STAMPED = (value: string) => `store stamp = 0

layout main {
  badge {
    text "{stamp}"
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  stamp = ${value}
  HERO: Spoken.
end
`;

const RETAINED = `store stamp = 7
store skip = true

layout main {
  badge {
    text "{stamp}"
  }
  choices {
    choice.0 #clear {
      text
    }
  }
  textbox {
    dialogue #clear {
      text
    }
    action #clear {
      text
    }
  }
}



scene start
  Before.
  if skip then
    Taken branch.
  else
    Never said.
  end
  choose
    * Go on
      The scene was visited {count.visits(-> start)} times.
  end
end
`;

const TYPED = `store name = "Zelda"

layout main {
  input #value={name} @input={ }
  textbox {
    dialogue #clear {
      text
    }
  }
}



scene start
  Before.
  HERO: Spoken.
end
`;
const TYPES = lineIn(TYPED, "HERO: Spoken.");

const ALTERNATING = `layout hud {
  stats {
    text "HUD"
  }
}



scene start
  HERO:
    Beat one.

  The rain falls on beat one.

  [[open hud]]
  HERO:
    Beat two.

  [[close hud]]
  The rain falls on beat two.

  [[open hud]]
  HERO:
    Beat three.

  The rain falls on beat three.

  HERO:
    Beat four.

  The rain falls on beat four.

  HERO: Beat five.
end
`;

const PICTURED = `define image.SEAL {
  src = "https://example.com/seal.png"
}

define image.PLAIN {
  src = "https://example.com/plain.png"
}

layout dialogue {
  crest {
    image
  }
  emblem {
    image
  }
  speakername {
    text
  }
  dialogue {
    text
  }
}

define style.emblem {
  image = "PLAIN"
}

scene start
  [[show crest SEAL]]
  [[show emblem SEAL]]
  HERO:
    Beat one.

  The rain falls.

  HERO: Beat two.
end
`;

const badge = (p: { h: { overlay: HTMLElement } }) =>
  (p.h.overlay.querySelector(".badge")?.textContent ?? "").trim();

async function freshFrame(text: string, line: number) {
  const p = await player(text, line);
  try {
    return after(p).frame;
  } finally {
    harnesses.splice(harnesses.indexOf(p.h), 1);
    p.h.dispose();
  }
}

function mutations(p: { h: { overlay: HTMLElement } }) {
  const win = p.h.overlay.ownerDocument.defaultView as any;
  const counts = { portrait: 0, name: 0, dialogue: 0, hidden: 0 };
  const within = (node: Node | null, name: string) => {
    for (let n = node as HTMLElement | null; n; n = n.parentElement) {
      if (n.classList?.contains(name)) {
        return true;
      }
    }
    return false;
  };
  const count = (records: MutationRecord[]) => {
    for (const r of records) {
      const node = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      if (within(node, "portrait")) counts.portrait += 1;
      if (within(node, "speakername")) counts.name += 1;
      if (within(node, "dialogue")) counts.dialogue += 1;
      if (
        r.type === "attributes" &&
        r.attributeName === "style" &&
        (r.target as HTMLElement).style?.display === "none"
      ) {
        counts.hidden += 1;
      }
    }
  };
  const observer = new win.MutationObserver(count);
  observer.observe(p.h.overlay, {
    subtree: true,
    childList: true,
    attributes: true,
    characterData: true,
  });
  return () => {
    count(observer.takeRecords());
    observer.disconnect();
    return counts;
  };
}

const harnesses: { dispose(): void }[] = [];
afterEach(() => {
  for (const h of harnesses.splice(0)) h.dispose();
});

function watch(game: any, refuse: boolean) {
  const seen = { connected: 0, entered: 0, connects: 0, redisplays: 0 };
  for (const name of game._moduleNames as string[]) {
    const module = game._modules[name];
    const onConnected = module.onConnected.bind(module);
    module.onConnected = () => {
      seen.connected += 1;
      return onConnected();
    };
    const onEnterScene = module.onEnterScene.bind(module);
    module.onEnterScene = (...args: unknown[]) => {
      seen.entered += 1;
      return onEnterScene(...args);
    };
  }
  const connect = game.connect.bind(game);
  game.connect = (send: unknown) => {
    seen.connects += 1;
    return connect(send);
  };
  if (game.redisplay && game.beatOnlyRefusal) {
    const redisplay = game.redisplay.bind(game);
    game.redisplay = (...args: Parameters<typeof redisplay>) => {
      seen.redisplays += 1;
      return redisplay(...args);
    };
    const refusal = game.beatOnlyRefusal.bind(game);
    game.beatOnlyRefusal = (cursor: unknown) =>
      refuse ? "refused" : refusal(cursor);
  }
  return {
    seen,
    reset() {
      seen.connected = seen.entered = seen.connects = seen.redisplays = 0;
    },
  };
}

async function player(text: string, line: number, refuse = false) {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line },
  });
  harnesses.push(h);
  await h.compile();
  await h.select(line);
  await settle(40);
  const game = h.workerState.gameState.game!;
  const watched = watch(game, refuse);
  let current = text;
  let heard = h.toPage.length;
  const rangeOf = (find: string, after?: string) => {
    const offset = current.indexOf(find, after ? current.indexOf(after) : 0);
    expect(offset).toBeGreaterThanOrEqual(0);
    const at = (o: number) => {
      const before = current.slice(0, o).split("\n");
      return { line: before.length - 1, character: before.at(-1)!.length };
    };
    return { offset, range: { start: at(offset), end: at(offset + find.length) } };
  };
  return {
    h,
    game,
    watched,
    lastPath: () => (h.workerState.player as any).lastDisplayPath?.(),
    async edit(find: string, replace: string, after?: string) {
      const { offset, range } = rangeOf(find, after);
      await h.edit([{ range, text: replace }]);
      current = current.slice(0, offset) + replace + current.slice(offset + find.length);
      await h.compile();
      await settle(40);
    },
    async suggest(find: string, replace: string, after?: string) {
      const { range } = rangeOf(find, after);
      await h.suggest([{ range, text: replace }], line);
    },
    async accept(find: string, replace: string, then?: { find: string; replace: string }) {
      const { offset, range } = rangeOf(find);
      await h.acceptSuggestion([{ range, text: replace }]);
      current = current.slice(0, offset) + replace + current.slice(offset + find.length);
      if (then) {
        const more = rangeOf(then.find);
        await h.edit([{ range: more.range, text: then.replace }]);
        current = current.slice(0, more.offset) + then.replace + current.slice(more.offset + then.find.length);
      }
      await h.compile();
      await settle(40);
    },
    sent() {
      const messages = h.toPage.slice(heard);
      heard = h.toPage.length;
      return messages;
    },
  };
}

type Player = Awaited<ReturnType<typeof player>>;

function holdFirstPreview(p: Player) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const game = p.game as any;
  const preview = game.preview.bind(game);
  let previews = 0;
  game.preview = async (...args: unknown[]) => {
    previews += 1;
    if (previews === 1) {
      await held;
    }
    return preview(...args);
  };
  return { release, previews: () => previews };
}

async function twins<T>(
  text: string,
  line: number,
  steps: (p: Player, refused: boolean) => Promise<T>,
): Promise<{ a: T; full: T }> {
  const take = async (refuse: boolean) => {
    const p = await player(text, line, refuse);
    try {
      return await steps(p, refuse);
    } finally {
      harnesses.splice(harnesses.indexOf(p.h), 1);
      p.h.dispose();
    }
  };
  const a = await take(false);
  const full = await take(true);
  return { a, full };
}

const ops = (sent: any[]): any[] =>
  sent.flatMap((m) =>
    (m?.method === "ui/batch" && m?.params?.beat !== undefined)
      ? ops(m.params.messages)
      : m?.method === "ui/batch"
        ? [m, ...ops(m.params.messages)]
        : [m],
  );

const after = (p: Player) => {
  const sent = p.sent();
  const step = {
    frame: atRest(p.h.snapshotDOM()),
    path: p.lastPath(),
    seen: { ...p.watched.seen },
    sent,
    answers: sent
      .filter((m) => m?.result && typeof m.result === "object" && "displayed" in m.result)
      .map((m) => m.result),
    targetWrote: (p.game as any)._routeTargetWrote as boolean | undefined,
    treePure: (p.game.module.ui as any)._tree?.pure as boolean | undefined,
  };
  p.watched.reset();
  return step;
};

const letters = (node: any): string =>
  (node.class === "textletter" ? (node.text ?? "") : "") +
  (node.children ?? []).map(letters).join("");

const shows = (frame: unknown, text: string) => JSON.stringify(frame).includes(text);

const sounds = (sent: any[]) =>
  ops(sent).filter(
    (m) =>
      m?.method === "audio/load" ||
      (m?.method === "audio/batch" &&
        m.params?.updates?.some((u: any) => u?.control === "start")),
  );

const expectBeatOnly = (step: ReturnType<typeof after>, displays = 1) => {
  expect(step.path).toEqual({ beatOnly: true });
  expect(step.seen).toMatchObject({ connects: 0, connected: 0, entered: 0, redisplays: displays });
  const all = ops(step.sent);
  const methods = all.map((m) => m?.method);
  expect(all.filter((m) => m?.method === "ui/reconcile-begin").map((m) => m.params)).toEqual(
    Array(displays).fill({ content: true }),
  );
  expect(methods).not.toContain("ui/create");
  expect(methods).not.toContain("assets/prefetch");
  expect(methods).not.toContain("assets/configure");
  expect(sounds(step.sent)).toEqual([]);
  expect(step.sent.filter((m) => (m?.method === "ui/batch" && m?.params?.beat !== undefined) && m.params.sweep)).toHaveLength(displays);
};

const expectFull = (step: ReturnType<typeof after>, refused: string) => {
  expect(step.path).toEqual({ beatOnly: false, refused });
  expect(step.seen.connects).toBeGreaterThan(0);
  expect(step.seen.redisplays).toBe(0);
};

describe("a beat-only display", () => {
  it("redisplays when the cursor moves to another beat on the same screen", async () => {
    const { a, full } = await twins(SOURCE, SECOND, async (p) => {
      await p.h.select(lineIn(SOURCE, "The third line."));
      await settle(40);
      return after(p);
    });
    expectBeatOnly(a);
    expect(letters(a.frame)).toContain("The third line.");
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it.each([
    {
      change: "a portrait",
      line: PORTRAIT,
      find: "HAPPY]]",
      replace: "SAD]]",
      from: undefined,
      showing: "sad.png",
    },
    {
      change: "a line of dialogue",
      line: SECOND,
      find: "The second line.",
      replace: "The second line, edited.",
      from: undefined,
      showing: "The second line, edited.",
    },
    {
      change: "a backdrop",
      line: BACKDROP,
      find: "BG]]",
      replace: "DUSK]]",
      from: "The second line.",
      showing: "dusk.png",
    },
  ])(
    "shows $change changed by an edit, as a full display shows it, without connecting",
    async ({ line, find, replace, from, showing }) => {
      const { a, full } = await twins(SOURCE, line, async (p) => {
        const start = after(p);
        await p.edit(find, replace, from);
        return { start, edited: after(p) };
      });
      expect(a.start.frame).toEqual(full.start.frame);
      expectBeatOnly(a.edited);
      expectFull(full.edited, "refused");
      expect(shows(a.edited.frame, showing)).toBe(true);
      expect(a.edited.frame).toEqual(full.edited.frame);
    },
    120_000,
  );

  it.each([
    { change: "a portrait", line: PORTRAIT, find: "HAPPY]]", replace: "SAD]]", showing: "sad.png" },
    { change: "a line of dialogue", line: SECOND, find: "The second line.", replace: "The proposed line.", showing: "The proposed line." },
  ])(
    "shows $change changed by the next highlighted suggestion, as a full display shows it",
    async ({ line, find, replace, showing }) => {
      const { a, full } = await twins(SOURCE, line, async (p) => {
        await p.suggest(find, find.replace(/HAPPY|second/, (w) => (w === "HAPPY" ? "BG" : "suggested")));
        const first = after(p);
        await p.suggest(find, replace);
        const next = after(p);
        await p.h.closeSuggestions();
        return { first, next, closed: after(p) };
      });
      expectBeatOnly(a.first);
      expectBeatOnly(a.next);
      expect(shows(a.next.frame, showing)).toBe(true);
      expectFull(a.closed, "declarations");
      for (const step of ["first", "next", "closed"] as const) {
        expect(a[step].frame).toEqual(full[step].frame);
      }
    },
    120_000,
  );

  it.each([
    { change: "a portrait", line: PORTRAIT, find: "HAPPY]]", replace: "SAD]]", showing: "sad.png" },
    { change: "a line of dialogue", line: SECOND, find: "The second line.", replace: "The accepted line.", showing: "The accepted line." },
  ])(
    "shows $change from an accepted suggestion's program over its suggestion, as a full display shows it",
    async ({ line, find, replace, showing }) => {
      const { a, full } = await twins(SOURCE, line, async (p) => {
        await p.suggest(find, replace);
        const suggested = after(p);
        await p.accept(find, replace);
        return { suggested, accepted: after(p) };
      });
      expectBeatOnly(a.suggested);
      expectBeatOnly(a.accepted);
      expectFull(full.accepted, "refused");
      expect(shows(a.accepted.frame, showing)).toBe(true);
      expect(a.accepted.answers).toEqual([expect.objectContaining({ displayed: true, path: "beat" })]);
      for (const step of ["suggested", "accepted"] as const) {
        expect(a[step].frame).toEqual(full[step].frame);
      }
    },
    120_000,
  );

  it.each([
    { beat: "speech after narration", find: "Beat four." },
    { beat: "narration after speech", find: "The rain falls on beat four." },
  ])(
    "keeps the one layout of $beat, where the route to it opened and closed that layout before",
    async ({ find }) => {
      const { a, full } = await twins(ALTERNATING, lineIn(ALTERNATING, find), async (p) => {
        const layouts = () =>
          [...p.h.overlay.querySelectorAll("[class^='layout']:not(.layouts)")].map((el) => [el.className, (el as any).__sdId]);
        const start = { ...after(p), layouts: layouts() };
        await p.edit(find, `Now, ${find}`);
        const edited = { ...after(p), layouts: layouts() };
        await p.edit(`Now, ${find}`, `And now, ${find}`);
        return { start, edited, again: { ...after(p), layouts: layouts() } };
      });
      expect(a.start.layouts.length).toBeGreaterThan(0);
      for (const step of [a.edited, a.again]) {
        expect(step.layouts).toEqual(a.start.layouts);
        expectBeatOnly(step);
      }
      expect(shows(a.start.frame, "HUD")).toBe(true);
      expect(a.start.frame).toEqual(full.start.frame);
      expect(a.edited.frame).toEqual(full.edited.frame);
      expect(a.again.frame).toEqual(full.again.frame);
      expect(letters(a.again.frame)).toContain(`And now, ${find}`);
    },
    120_000,
  );

  it.each([
    { change: "narration edited into speech", at: "The rain falls on beat four.", find: "The rain falls", replace: "HERO: The rain falls", from: "Beat four.", mounted: "layoutdialogue" },
    { change: "speech edited into narration", at: "HERO: Beat five.", find: "HERO: Beat five.", replace: "Beat five.", from: undefined, mounted: "layoutaction" },
  ])(
    "mounts the layout of $change in place of the other, as a full display does",
    async ({ at, find, replace, from, mounted }) => {
      const { a, full } = await twins(ALTERNATING, lineIn(ALTERNATING, at), async (p) => {
        await p.edit(find, replace, from);
        const layouts = [...p.h.overlay.querySelector(".textboxcontent")!.children];
        return { ...after(p), layouts: layouts.map((el) => el.className) };
      });
      expect(a.path).toEqual({ beatOnly: true });
      expect(a.seen).toMatchObject({ connects: 0, redisplays: 1 });
      expect(a.layouts).toEqual([mounted]);
      expect(a.frame).toEqual(full.frame);
    },
    120_000,
  );

  it("draws the pictures of a layout an edit brings in, and stays beat-only after it", async () => {
    const { a, full } = await twins(PICTURED, lineIn(PICTURED, "The rain falls."), async (p) => {
      await p.edit("The rain falls.", "HERO: The rain falls.");
      const mounted = after(p);
      await p.edit("HERO: The rain falls.", "HERO: The rain fell.");
      return { mounted, edited: after(p) };
    });
    expect(a.mounted.path).toEqual({ beatOnly: true });
    expect(JSON.stringify(a.mounted.frame).split('"image":"SEAL"')).toHaveLength(3);
    expect(a.mounted.frame).toEqual(full.mounted.frame);
    expectBeatOnly(a.edited);
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("puts a backdrop the beat no longer shows back to the one before it", async () => {
    const { a, full } = await twins(SOURCE, BACKDROP, async (p) => {
      await p.edit("BG]]", "DUSK]]", "The second line.");
      const dusk = after(p);
      await p.edit("backdrop DUSK", "portrait DUSK");
      return { dusk, moved: after(p) };
    });
    expect(shows(a.dusk.frame, "dusk.png")).toBe(true);
    expectBeatOnly(a.dusk);
    expectBeatOnly(a.moved);
    expect(shows(a.moved.frame, "bg.png")).toBe(true);
    expect(a.dusk.frame).toEqual(full.dusk.frame);
    expect(a.moved.frame).toEqual(full.moved.frame);
  }, 120_000);

  it("takes a menu's choices off the page, unclickable, when the beat no longer presents them", async () => {
    const { a, full } = await twins(SOURCE, MENU, async (p) => {
      const menu = after(p);
      const choice = [...p.h.overlay.querySelectorAll<HTMLElement>(".choice")].find((el) =>
        (el.textContent ?? "").includes("Go left"),
      );
      await p.edit("if open then", "if not open then");
      const edited = after(p);
      const win = p.h.overlay.ownerDocument.defaultView as any;
      choice?.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
      await settle(40);
      return { menu, choice: Boolean(choice), edited, clicked: after(p) };
    });
    expect(shows(a.menu.frame, "Go left")).toBe(true);
    expect(a.choice).toBe(true);
    expect(a.edited.path).toEqual({ beatOnly: true });
    const created = ops(a.edited.sent)
      .filter((m: any) => m?.method === "ui/create")
      .map((m: any) => String(m.params.name));
    expect(created).toContain("layoutaction");
    expect(created.filter((name) => /textbox|choice|dialogue/.test(name))).toEqual([]);
    expect(shows(a.edited.frame, "Go left")).toBe(false);
    expect(shows(a.edited.frame, "The end of the scene.")).toBe(true);
    expect(a.edited.frame).toEqual(full.edited.frame);
    expect(a.clicked.frame).toEqual(a.edited.frame);
    expect(a.clicked.sent).toEqual([]);
  }, 120_000);

  it("stays beat-only over consecutive edits of a menu's choice", async () => {
    const { a } = await twins(SOURCE, MENU, async (p) => {
      await p.edit("Go left", "Go left!");
      const first = after(p);
      await p.edit("Go left!", "Go left!!");
      return { first, second: after(p) };
    });
    expectBeatOnly(a.first);
    expectBeatOnly(a.second);
    expect(shows(a.second.frame, "Go left!!")).toBe(true);
    expect(shows(a.second.frame, "Go right")).toBe(true);
  }, 120_000);

  it("stays beat-only on the edit after one that took a menu's choices off the page", async () => {
    const { a, full } = await twins(SOURCE, MENU, async (p) => {
      await p.edit("if open then", "if not open then");
      const removed = after(p);
      await p.edit("The end of the scene.", "The end of the scene!");
      return { removed, edited: after(p) };
    });
    expect(a.removed.path).toEqual({ beatOnly: true });
    expectBeatOnly(a.edited);
    expect(shows(a.edited.frame, "The end of the scene!")).toBe(true);
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("leaves a kept menu's story where a full display leaves it, though the full display evaluated the badge's binding", async () => {
    const { a, full } = await twins(RETAINED, lineIn(RETAINED, "  choose"), async (p) => {
      await p.edit("Never said.", "Never, ever said.");
      const edited = after(p);
      const state: any = (p.game.story as any).state;
      return { edited, at: [state.previousFlow, state.previousAddress] };
    });
    expectBeatOnly(a.edited);
    expect(a.at).toEqual(full.at);
  }, 120_000);

  it("starts no sound, so the scene's music does not start again", async () => {
    const { a, full } = await twins(SOURCE, SECOND, async (p) => {
      await p.edit("The second line.", "The second line, edited.");
      return after(p);
    });
    expectBeatOnly(a);
    expect(sounds(a.sent)).toEqual(sounds(full.sent));
  }, 120_000);

  it("rewrites only the changed dialogue: the name and the portrait are not touched", async () => {
    const { a, full } = await twins(SOURCE, SECOND, async (p) => {
      const stop = mutations(p);
      await p.edit("The second line.", "The second line, edited.");
      return { ...after(p), mutated: stop() };
    });
    expectBeatOnly(a);
    expect(a.frame).toEqual(full.frame);
    expect(a.mutated.hidden).toBe(0);
    for (const region of ["portrait", "name", "dialogue", "hidden"] as const) {
      expect(a.mutated[region]).toBeLessThanOrEqual(full.mutated[region]);
    }
  }, 120_000);

  it("shows an edit of another line of the beat under the cursor, as a full display shows it", async () => {
    const { a, full } = await twins(SOURCE, FOURTH, async (p) => {
      await p.edit("And a fifth.", "And a sixth.");
      return after(p);
    });
    expectBeatOnly(a);
    expect(shows(a.frame, "And a sixth.")).toBe(true);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("shows what a full display shows when a breakpoint stops the beat", async () => {
    const { a, full } = await twins(SOURCE, SECOND, async (p) => {
      p.game.setBreakpoints([{ file: MAIN_URI, line: SECOND }]);
      await p.edit("The second line.", "The second line, edited.");
      return after(p);
    });
    expect(a.path).toEqual({ beatOnly: true });
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("follows a beat-only display with a full one and a full one with a beat-only one, as full displays show them", async () => {
    const { a, full } = await twins(SOURCE, SECOND, async (p) => {
      await p.edit("The second line.", "The second line, edited.");
      const beat = after(p);
      await p.edit("The first line.", "The first line, edited.");
      const connected = after(p);
      await p.edit("The second line, edited.", "The second line, again.");
      return { beat, connected, again: after(p) };
    });
    expectBeatOnly(a.beat);
    expectFull(a.connected, "checkpoint");
    expectBeatOnly(a.again);
    for (const step of ["beat", "connected", "again"] as const) {
      expect(a[step].frame).toEqual(full[step].frame);
    }
  }, 120_000);

  it("starts PLAY over a beat-only display as it starts it over a full one", async () => {
    const { a, full } = await twins(SOURCE, SECOND, async (p) => {
      await p.edit("The second line.", "The second line, edited.");
      const shown = after(p);
      await p.h.controller.startGameAndApp();
      await settle(80);
      const playing = after(p);
      return { shown, playing };
    });
    expectBeatOnly(a.shown);
    expect(a.playing.frame).toEqual(full.playing.frame);
  }, 120_000);

  it("keeps the pictures the standing screen shows resident across a display with a new portrait", async () => {
    const { a, full } = await twins(SOURCE, PORTRAIT, async (p) => {
      await p.edit("HAPPY]]", "SAD]]");
      return after(p);
    });
    expectBeatOnly(a);
    const assets = (sent: any[]) =>
      ops(sent)
        .filter((m) => m?.method === "assets/release" || m?.method === "assets/load")
        .map((m) => ({
          method: m.method,
          pins: m.params.pins ?? (m.params.pin != null ? [m.params.pin] : []),
          items: (m.params.items ?? []).map((i: any) => i.src ?? i.url ?? i.name),
        }));
    const notRestore = (m: { pins: string[] }) => !m.pins.includes("restore");
    expect(assets(a.sent).filter(notRestore)).toEqual(assets(full.sent).filter(notRestore));
    expect(assets(a.sent).filter((m) => !notRestore(m))).toEqual([]);
    expect(shows(a.frame, "bg.png")).toBe(true);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("leaves the prediction window as a full display at the same point leaves it", async () => {
    const { a, full } = await twins(SOURCE, PORTRAIT, async (p) => {
      await p.edit("HAPPY]]", "SAD]]");
      const edited = after(p);
      await p.suggest("SAD]]", "BG]]");
      return { edited, window: (p.game.module.assets as any)._previewWindow, next: after(p) };
    });
    expectBeatOnly(a.edited);
    expect(a.window).toEqual(full.window);
    const prefetched = (sent: any[]) =>
      ops(sent).filter((m) => m?.method === "assets/prefetch").map((m) => m.params);
    expect(prefetched(a.edited.sent)).toEqual(prefetched(full.edited.sent));
    expect(prefetched(a.next.sent)).toEqual(prefetched(full.next.sent));
    expect(a.next.frame).toEqual(full.next.frame);
  }, 120_000);

  it("finishes a beat-only display a newer one arrives during, and shows the newer one beat-only as a full display shows it", async () => {
    const { a, full } = await twins(SOURCE, SECOND, async (p) => {
      await p.suggest("The second line.", "The line zero.");
      const start = after(p);
      const hold = holdFirstPreview(p);
      const first = p.suggest("The second line.", "The line one.");
      await settle(200);
      const during = { ...p.watched.seen };
      const second = p.suggest("The second line.", "The line two.");
      await settle(200);
      const waiting = { ...p.watched.seen };
      hold.release();
      await Promise.all([first, second]);
      await settle(80);
      return { start, during, waiting, previews: hold.previews(), shown: after(p) };
    });
    expect(a.start.answers).toEqual([expect.objectContaining({ displayed: true, path: "beat" })]);
    expect(a.during).toMatchObject({ redisplays: 1, connects: 0 });
    expect(a.waiting).toMatchObject({ redisplays: 1, connects: 0 });
    expect(a.previews).toBe(2);
    expect(a.shown.answers).toEqual([
      expect.objectContaining({ displayed: true, path: "beat" }),
      expect.objectContaining({ displayed: true, path: "beat" }),
    ]);
    expectBeatOnly(a.shown, 2);
    expect(letters(a.shown.frame)).toContain("The line two.");
    expect(letters(a.shown.frame)).not.toContain("The line one.");
    expect(a.shown.frame).toEqual(full.shown.frame);
  }, 120_000);

  it("answers a display waiting for a beat-only one as soon as PLAY takes the game over", async () => {
    const p = await player(SOURCE, SECOND);
    await p.suggest("The second line.", "The line zero.");
    after(p);
    const hold = holdFirstPreview(p);
    const first = p.suggest("The second line.", "The line one.");
    await settle(200);
    const second = p.suggest("The second line.", "The line two.");
    await settle(200);
    expect(after(p).answers).toEqual([]);
    const playing = p.h.controller.startGameAndApp();
    await settle(200);
    const beforeRelease = after(p).answers;
    hold.release();
    await Promise.all([first, second, playing]);
    expect(beforeRelease).toContainEqual({ displayed: false });
  }, 120_000);

  it("shows a typed edit beat-only after a display the edit arrived during, as a full display shows it", async () => {
    const { a, full } = await twins(SOURCE, SECOND, async (p) => {
      const hold = holdFirstPreview(p);
      const first = p.edit("The second line.", "The second line, one.");
      await settle(200);
      const second = p.edit("The second line, one.", "The second line, two.");
      await settle(200);
      hold.release();
      await Promise.all([first, second]);
      await settle(80);
      return after(p);
    });
    expect(a.answers).toEqual([
      expect.objectContaining({ displayed: true, path: "beat" }),
      expect.objectContaining({ displayed: true, path: "beat" }),
    ]);
    expectBeatOnly(a, 2);
    expect(letters(a.frame)).toContain("The second line, two.");
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("connects the display after a full display taken over by a newer one in full, and the one after that beat-only", async () => {
    const p = await player(SOURCE, SECOND);
    const hold = holdFirstPreview(p);
    const first = p.edit("Another scene's line.", "Another scene's line, edited.");
    await settle(200);
    expect(p.watched.seen.connects).toBe(1);
    const second = p.edit("The second line.", "The second line, edited.");
    await settle(200);
    hold.release();
    await Promise.all([first, second]);
    await settle(80);
    const overtaken = after(p);
    expect(overtaken.answers).toHaveLength(2);
    expect(overtaken.answers).toContainEqual({ displayed: false });
    expect(overtaken.answers).toContainEqual(
      expect.objectContaining({ displayed: true, path: "full", refused: "unshown" }),
    );
    expect(letters(overtaken.frame)).toContain("The second line, edited.");
    await p.edit("The second line, edited.", "The second line, again.");
    expectBeatOnly(after(p));
  }, 120_000);
});

describe("the classes the in-place design found (#1806)", () => {
  it("shows a layout's bound picture as the loaded state names it (class 1)", async () => {
    const { a, full } = await twins(BOUND, SETS, async (p) => {
      const start = after(p);
      await p.edit('set_pic("HAPPY")', 'set_pic("SAD")');
      return { start, edited: after(p) };
    });
    expect(a.start.frame).toEqual(full.start.frame);
    expect(a.edited.frame).not.toEqual(a.start.frame);
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it.each([
    { fixture: "BRANCHED", text: BRANCHED, line: PICKS },
    { fixture: "BRANCHED_INSIDE", text: BRANCHED_INSIDE, line: lineIn(BRANCHED_INSIDE, "First. > Second.") },
  ])("writes a slot the layout mounted again, as a full display does (class 2, $fixture)", async ({ text, line }) => {
    const { a, full } = await twins(text, line, async (p) => {
      const start = after(p);
      await p.edit("set_mode(true)", "set_mode(false)");
      return { start, edited: after(p) };
    });
    expect(a.start.frame).toEqual(full.start.frame);
    expect(letters(a.edited.frame)).toContain("Second.");
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("replaces a persistent target's text, as a full display and a fresh page do (class 3)", async () => {
    const { a, full } = await twins(PERSISTENT, ACTS, async (p) => {
      await p.edit('set_word("First.")', 'set_word("Premier.")');
      return after(p);
    });
    expect(letters(a.frame)).not.toContain("First.");
    expect(a.frame).toEqual(full.frame);
    expect(a.frame).toEqual(
      await freshFrame(PERSISTENT.replace('set_word("First.")', 'set_word("Premier.")'), ACTS),
    );
  }, 120_000);

  it("shows what two targets naming one element show, as a full display does (class 4)", async () => {
    const { a, full } = await twins(SHARED, SAYS, async (p) => {
      const start = after(p);
      await p.edit("Second.", "Third.");
      return { start, edited: after(p) };
    });
    expect(a.start.frame).toEqual(full.start.frame);
    expectBeatOnly(a.edited);
    expect(letters(a.edited.frame)).toContain("Third.");
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("clears what another target shows on the element a beat writes, as a full display does (class 4)", async () => {
    const { a, full } = await twins(SWAPPED, RAINED, async (p) => {
      const start = after(p);
      await p.edit("portrait HAPPY", "backdrop HAPPY");
      return { start, edited: after(p) };
    });
    expect(a.start.frame).toEqual(full.start.frame);
    expect(shows(full.edited.frame, "happy.png")).toBe(true);
    expectBeatOnly(a.edited);
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("shows the element the loaded state merges two targets into, as a full display does (class 5)", async () => {
    const { a, full } = await twins(MERGED, MERGES, async (p) => {
      const start = after(p);
      await p.edit("set_mode(false)", "set_mode(true)");
      return { start, edited: after(p) };
    });
    expect(a.start.frame).toEqual(full.start.frame);
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("connects in full over a tree whose bindings write the story's state, and counts as a fresh page does (class 6)", async () => {
    const line = lineIn(COUNTED, "First. > Second.");
    const { a, full } = await twins(COUNTED, line, async (p) => {
      await p.edit("Second.", "Third.");
      return after(p);
    });
    expectFull(a, "calls");
    expect(a.treePure).toBe(false);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("connects in full over bindings whose evaluation order would show (class 7)", async () => {
    const line = lineIn(ORDERED, "First. > Second.");
    const { a, full } = await twins(ORDERED, line, async (p) => {
      await p.edit("Second.", "Third.");
      return after(p);
    });
    expectFull(a, "calls");
    expect(a.treePure).toBe(false);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("shows a layout's placeholder in a target the beat no longer writes, as a full display does (#1813)", async () => {
    const { a, full } = await twins(PLACEHOLDER, SPOKEN, async (p) => {
      const start = after(p);
      await p.edit("HERO:\n    Spoken.", "An action instead.");
      return { start, edited: after(p) };
    });
    expect(a.start.frame).toEqual(full.start.frame);
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);
});

describe("a display that connects in full", () => {
  it("(a) connects in full when the application is new (fresh)", async () => {
    const p = await player(SOURCE, SECOND);
    const answer = await p.h.link.request(DisplayPreviewMessage.type, {
      program: programIdentity(p.game.program)!,
      file: MAIN_URI,
      line: SECOND,
      speculative: false,
      fresh: true,
    });
    expect(answer).toMatchObject({ displayed: true, path: "full", refused: "fresh" });
    expect(p.lastPath()).toEqual({ beatOnly: false, refused: "fresh" });
  }, 120_000);

  it("(a) connects in full after PLAY has held the page", async () => {
    const p = await player(SOURCE, SECOND);
    expect(await p.h.controller.startGameAndApp()).toBe(true);
    await settle(80);
    const win = p.h.overlay.ownerDocument.defaultView as any;
    win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
    await p.h.controller.stopGame("quit");
    await p.h.select(SECOND);
    await settle(80);
    const stopped = after(p);
    const shown = stopped.answers.filter((answer: any) => answer.displayed);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown[0]).toMatchObject({ path: "full" });
    expect(["fresh", "unshown"]).toContain(shown[0].refused);
    expect(stopped.seen.redisplays).toBeLessThanOrEqual(shown.length - 1);
  }, 120_000);

  it.each([
    { change: "an earlier line edited", find: "The first line.", replace: "The first line, edited." },
    { change: "a line inserted before the beat", find: "The first line.", replace: "The first line.\n    An inserted line." },
  ])(
    "(c) connects in full when the program committed with an accepted suggestion differs from the suggestion's before the beat: $change",
    async ({ find, replace }) => {
      const { a, full } = await twins(SOURCE, SECOND, async (p) => {
        await p.suggest("The second line.", "The proposed line.");
        const highlighted = after(p);
        await p.accept("The second line.", "The proposed line.", { find, replace });
        return { highlighted, committed: after(p) };
      });
      expectBeatOnly(a.highlighted);
      expectFull(a.committed, "checkpoint");
      expect(shows(a.committed.frame, "The proposed line.")).toBe(true);
      expect(a.committed.frame).toEqual(full.committed.frame);
    },
    120_000,
  );

  it("(c) connects in full when the checkpoint differs (an earlier line of the scene changed)", async () => {
    const p = await player(SOURCE, SECOND);
    await p.edit("The first line.", "The first line, edited.");
    expectFull(after(p), "checkpoint");
  }, 120_000);

  it("(c) connects in full when a beat the route passes before the cursor's changed: its statement has a new id", async () => {
    const p = await player(SOURCE, SECOND);
    await p.edit("The first line.", "The first line, changed.");
    expectFull(after(p), "checkpoint");
  }, 120_000);

  it("(c) stays beat-only when a beat the route never passes changed, in a branch it does not take", async () => {
    const { a, full } = await twins(UNTAKEN, SAID, async (p) => {
      await p.edit("Never said.", "Never, ever said.");
      return after(p);
    });
    expectBeatOnly(a);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("(c) connects in full when the beat's own statement writes the story's state, which its checkpoint holds", async () => {
    const { a, full } = await twins(BADGED, SETS_MODE, async (p) => {
      const start = { badge: badge(p), ...after(p) };
      await p.edit("set_mode(true)", "set_mode(false)");
      return { start, edited: { badge: badge(p), ...after(p) } };
    });
    expect(a.start.badge).toBe("true");
    expectFull(a.edited, "checkpoint");
    expect(a.edited.targetWrote).toBe(true);
    expect(a.edited.badge).toBe("false");
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("(c) connects in full when the beat's own statement changes a stored table in place (rawset)", async () => {
    const { a, full } = await twins(RAWSET, lineIn(RAWSET, "Spoken."), async (p) => {
      const start = { badge: badge(p), ...after(p) };
      await p.edit("set_mode(true)", "set_mode(false)");
      return { start, edited: { badge: badge(p), ...after(p) } };
    });
    expect(a.start.badge).toBe("true");
    expectFull(a.edited, "checkpoint");
    expect(a.edited.targetWrote).toBe(true);
    expect(a.edited.badge).toBe("false");
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("(c) connects in full when the beat's own statement calls a function more times than before, which counts other visits", async () => {
    const { a, full } = await twins(VISITED, lineIn(VISITED, "Spoken."), async (p) => {
      const start = { badge: badge(p), ...after(p) };
      await p.edit("{f()}Spoken.", "{f()}{f()}Spoken.");
      return { start, edited: { badge: badge(p), ...after(p) } };
    });
    expect(a.start.badge).toBe("1");
    expectFull(a.edited, "checkpoint");
    expect(a.edited.targetWrote).toBe(false);
    expect(a.edited.badge).toBe("2");
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("(h) connects in full when the page was sent a change after the display went up (a click updated a binding)", async () => {
    const { a, full } = await twins(BADGED_BEFORE, SPEAKS, async (p) => {
      const start = { badge: badge(p), ...after(p) };
      const button = [...p.h.overlay.querySelectorAll<HTMLElement>("*")].find(
        (el) => el.children.length === 0 && (el.textContent ?? "").trim() === "Unset",
      );
      const win = p.h.overlay.ownerDocument.defaultView as any;
      button?.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
      await settle(40);
      const clicked = { badge: badge(p), ...after(p) };
      await p.edit("Spoken.", "Edited.");
      return { start, clicked, edited: { badge: badge(p), ...after(p) } };
    });
    expect(a.start.badge).toBe("true");
    expect(a.clicked.badge).toBe("false");
    expectFull(a.edited, "screen");
    const badgeText = (step: { sent: any[] }) =>
      ops(step.sent)
        .filter((m) => m?.method === "ui/create" && /badge-0-text-0-span-0$/.test(m.params.element))
        .map((m) => m.params.content);
    expect(badgeText(a.edited)).toEqual([{ text: "true" }]);
    expect(badgeText(a.edited)).toEqual(badgeText(full.edited));
    expect(a.edited.badge).toBe(full.edited.badge);
    expect(a.edited.frame).toEqual(full.edited.frame);
  }, 120_000);

  it("(h) connects in full when the page sent an event since the display went up, though nothing was sent back", async () => {
    const p = await player(TYPED, TYPES);
    after(p);
    const input = p.h.overlay.querySelector<HTMLInputElement>("input");
    expect(input).toBeTruthy();
    const win = p.h.overlay.ownerDocument.defaultView as any;
    input!.value = "Link";
    input!.dispatchEvent(new win.Event("input", { bubbles: true }));
    await settle(40);
    expect(after(p).sent).toEqual([]);
    await p.edit("Spoken.", "Edited.");
    expectFull(after(p), "screen");
  }, 120_000);

  it.each([
    { what: "a user function", call: 'shout("Hey. ")' },
    { what: "a builtin", call: 'string.upper("hey. ")' },
  ])("(calls) stays beat-only when the beat's statement calls $what, which runs again from the checkpoint as on a full display", async ({ call }) => {
    const text = CALLING(call, '"steady"');
    const { a, full } = await twins(text, lineIn(text, "Spoken."), async (p) => {
      await p.edit("Spoken.", "Edited.");
      return after(p);
    });
    expectBeatOnly(a);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it.each([
    { what: "a user function", bound: 'shout("steady")' },
    { what: "a builtin", bound: 'string.upper("steady")' },
  ])("(calls) connects in full when a binding of the tree calls $what", async ({ bound }) => {
    const text = CALLING("", bound);
    const { a, full } = await twins(text, lineIn(text, "Spoken."), async (p) => {
      await p.edit("Spoken.", "Edited.");
      return after(p);
    });
    expectFull(a, "calls");
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("stays beat-only for a portrait changed in a dialogue whose text interpolates a user function", async () => {
    const text = `define image.HAPPY {
  src = "https://example.com/happy.png"
}

define image.SAD {
  src = "https://example.com/sad.png"
}

function shout(s)
  return s
end



scene start
  Before.
  HERO:
    [[show portrait HAPPY]]
    {shout("Hey.")} The line.
end
`;
    const { a, full } = await twins(text, lineIn(text, "The line."), async (p) => {
      await p.edit("portrait HAPPY]]", "portrait SAD]]");
      return after(p);
    });
    expectBeatOnly(a);
    expect(shows(a.frame, "sad.png")).toBe(true);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("(calls) stays beat-only when the beat's statement and the tree's bindings read variables and write text", async () => {
    const text = CALLING("", "stamp").replace("function shout(s)", "store stamp = 7\n\nfunction shout(s)");
    const { a, full } = await twins(text, lineIn(text, "Spoken."), async (p) => {
      await p.edit("Spoken.", "Edited, at {stamp}.");
      return after(p);
    });
    expectBeatOnly(a);
    expect(shows(a.frame, "7")).toBe(true);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it.each([
    { what: "reads the host's clock", value: "os.time()" },
    { what: "draws a random number", value: "math.random(1, 1000000)" },
  ])("(c) connects in full when a statement the route replays before the beat $what", async ({ value }) => {
    const text = STAMPED(value);
    const clock = vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_000_000 });
    try {
      const { a, full } = await twins(text, lineIn(text, "Spoken."), async (p) => {
        const start = after(p);
        clock.setSystemTime(1_700_000_001_000);
        await p.edit("Spoken.", "Edited.");
        return { start, edited: after(p) };
      });
      expectFull(a.edited, "checkpoint");
      expect(a.edited.frame).toEqual(full.edited.frame);
    } finally {
      vi.useRealTimers();
    }
  }, 120_000);

  it("(d) connects in full when the declarations ran again", async () => {
    const p = await player(SOURCE, SECOND);
    const before = p.game.declarationsRun;
    await p.edit("store late = 1", "store late = 2");
    expect(p.game.declarationsRun).toBeGreaterThan(before);
    expectFull(after(p), "declarations");
  }, 120_000);

  it("(e) connects in full when a suggestion no longer implies a picture the layout shows, though the context's base stands (f)", async () => {
    const { a, full } = await twins(IMPLIED, IMPLIES, async (p) => {
      const base = (p.game.program.contextRevision ?? "").split(":").slice(0, -1).join(":");
      const shown = JSON.stringify(p.game.module.ui.getImageSrcsByName("HAPPY:sad"));
      await p.edit("portrait HAPPY:sad", "portrait HAPPY:glad");
      return {
        sameBase: base === (p.game.program.contextRevision ?? "").split(":").slice(0, -1).join(":"),
        resolvesAsBefore: shown === JSON.stringify(p.game.module.ui.getImageSrcsByName("HAPPY:sad")),
        ...after(p),
      };
    });
    expect(a.sameBase).toBe(true);
    expect(a.resolvesAsBefore).toBe(false);
    expectFull(a, "layouts");
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("(f) connects in full when the context's base changed (a file was added)", async () => {
    const p = await player(SOURCE, SECOND);
    await p.h.page.sendRequest(AddCompilerFileMessage.type, {
      file: {
        uri: "file:///local/images/extra.png",
        name: "extra",
        ext: "png",
        type: "image",
        src: "https://example.com/extra.png",
        version: 1,
      },
    } as any);
    await p.edit("The second line.", "The second line, edited.");
    const step = after(p);
    expect(step.path).toMatchObject({ beatOnly: false });
    expect(["context", "checkpoint"]).toContain((step.path as any).refused);
  }, 120_000);

  it("(g) connects in full when another flow changed", async () => {
    const p = await player(SOURCE, SECOND);
    await p.edit("Another scene's line.", "Another scene's edited line.");
    expectFull(after(p), "flows");
  }, 120_000);

  it("(g) connects in full when the scene map changed (another beat shows another picture)", async () => {
    const p = await player(SOURCE, SECOND);
    await p.edit("portrait SAD]]", "portrait HAPPY]]");
    expectFull(after(p), "scenes");
  }, 120_000);

  it("(h) connects in full after a beat that opened a layout", async () => {
    const p = await player(OPENS, OPENED);
    await p.edit("Opened.", "Opened again.");
    expectFull(after(p), "screen");
  }, 120_000);

  it("(i) connects in full over a tree whose building wrote the story's state", async () => {
    const p = await player(COUNTED, lineIn(COUNTED, "First. > Second."));
    await p.edit("Second.", "Third.");
    const refused = after(p);
    expectFull(refused, "calls");
    expect(refused.treePure).toBe(false);
  }, 120_000);

  it("(i) connects in full over a tree whose building changed a stored table in place (rawset)", async () => {
    const { a, full } = await twins(RAWSET_BUILD, lineIn(RAWSET_BUILD, "Spoken."), async (p) => {
      await p.edit("Spoken.", "Edited.");
      return after(p);
    });
    expectFull(a, "calls");
    expect(a.treePure).toBe(false);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("(i) connects in full over a tree whose building called a function, which counts a visit", async () => {
    const text = VISITED.replace("HERO: {f()}Spoken.", "HERO: Spoken.").replace(
      'text "{count.visits(-> f)}"',
      'text "{f()}{count.visits(-> f)}"',
    );
    const { a, full } = await twins(text, lineIn(text, "Spoken."), async (p) => {
      await p.edit("Spoken.", "Edited.");
      return after(p);
    });
    expectFull(a, "calls");
    expect(a.treePure).toBe(false);
    expect(a.frame).toEqual(full.frame);
  }, 120_000);

  it("(i) connects in full over a tree whose building showed an object's identity", async () => {
    const text = READS("tostring({})");
    const p = await player(text, lineIn(text, "Spoken."));
    const start = badge(p);
    after(p);
    await p.edit("Spoken.", "Edited.");
    const refused = after(p);
    expectFull(refused, "calls");
    expect(refused.treePure).toBe(false);
    expect(start).toMatch(/^table: 0x/);
    expect(badge(p)).toMatch(/^table: 0x/);
    expect(badge(p)).not.toBe(start);
  }, 120_000);

  it("(i) connects in full over a tree whose building added an error", async () => {
    const text = READS('error("unbound")');
    const p = await player(text, lineIn(text, "Spoken."));
    after(p);
    await p.edit("Spoken.", "Edited.");
    const refused = after(p);
    expectFull(refused, "calls");
    expect(refused.treePure).toBe(false);
  }, 120_000);

  it("(i) connects in full over a tree whose building drew a random number", async () => {
    const text = READS("math.random(1, 1000000)");
    vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_000_000 });
    try {
      const { a, full } = await twins(text, lineIn(text, "Spoken."), async (p) => {
        await p.edit("Spoken.", "Edited.");
        return after(p);
      });
      expectFull(a, "calls");
      expect(a.treePure).toBe(false);
      expect(a.frame).toEqual(full.frame);
    } finally {
      vi.useRealTimers();
    }
  }, 120_000);

  it("(i) connects in full over a tree whose building read the host's clock, and shows the time a full display shows", async () => {
    const text = READS("os.time()");
    const clock = vi.spyOn(Date, "now");
    try {
      const { a, full } = await twins(text, lineIn(text, "Spoken."), async (p) => {
        clock.mockReturnValue(1_700_000_000_000);
        await p.edit("Spoken.", "Said.");
        const start = after(p);
        clock.mockReturnValue(1_700_000_001_000);
        await p.edit("Said.", "Edited.");
        return { start, edited: after(p) };
      });
      expect(shows(a.start.frame, "1700000000")).toBe(true);
      expectFull(a.edited, "calls");
      expect(a.edited.treePure).toBe(false);
      expect(shows(a.edited.frame, "1700000001")).toBe(true);
      expect(a.edited.frame).toEqual(full.edited.frame);
    } finally {
      clock.mockRestore();
    }
  }, 120_000);
});
