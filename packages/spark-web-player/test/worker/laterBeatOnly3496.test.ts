import { afterEach, describe, expect, it } from "vitest";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const IMAGES = `define BG as image with
  src = "https://example.com/bg.png"
end

define HAPPY as image with
  src = "https://example.com/happy.png"
end

define SAD as image with
  src = "https://example.com/sad.png"
end

`;

const LEAD = `  The night was long.
  Nobody spoke for a while.
  The clock struck one.
  Then it struck two.
`;

const BLOCK = `scene start
  HERO:
    The first box. >
    The second box. >
    The third box.

  HERO:
    One box.
end
`;

const PICTURED = `${IMAGES}scene start
  [[show backdrop BG]]
  HERO:
    [[show portrait HAPPY]]
    The first box. >
    [[show portrait SAD]]
    The second box.

  HERO:
    [[show portrait SAD]]
    A later box.
end
`;

const CALLING = `store mood = "calm"

function set_mood(v)
  mood = v
  return ""
end



scene start
${LEAD}  HERO:
    {set_mood("cross")}The first box. >
    The second box.
end
`;

const CONDITIONAL = `store open = true



scene start
${LEAD}  HERO:
    The first box {if open then "opens" else "shuts"}. >
    The second box.
end
`;

const KEPT = `layout main {
  textbox {
    character_name #clear {
      text
    }
    dialogue {
      text
    }
  }
}



scene start
${LEAD}  HERO:
    The first box. >
    The second box.
end
`;

const AFTER_STATEMENTS = `scene start
  HERO: An opening line.
  HERO:
    The first box. >
    The second box.
end
`;

type Edit = { find: string; replace: string };
type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

const harnesses: Harness[] = [];

afterEach(() => {
  for (const h of harnesses.splice(0)) {
    h.dispose();
  }
});

const lineIn = (text: string, find: string) =>
  text.split("\n").findIndex((line) => line.includes(find));

const rangeIn = (text: string, find: string) => {
  const offset = text.indexOf(find);
  expect(offset, find).toBeGreaterThanOrEqual(0);
  const at = (o: number) => {
    const lines = text.slice(0, o).split("\n");
    return { line: lines.length - 1, character: lines.at(-1)!.length };
  };
  return { start: at(offset), end: at(offset + find.length) };
};

const applied = (text: string, edits: readonly Edit[]) =>
  edits.reduce((now, { find, replace }) => now.replace(find, () => replace), text);

const paintsNothing = (node: any) =>
  node.class === "instance" &&
  node.tag === "span" &&
  !node.children &&
  !node.attrs &&
  (node.style === undefined || node.style === "background-image: none;");

const atRest = (node: any): any => {
  if (!node?.children) {
    return node;
  }
  const { children, ...rest } = node;
  const kept = children.filter((child: any) => !paintsNothing(child)).map(atRest);
  return kept.length > 0 ? { ...rest, children: kept } : rest;
};

async function player(text: string, line: number, refuse: boolean) {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line },
  });
  harnesses.push(h);
  await h.compile();
  await h.select(line);
  await settle(40);
  const game: any = h.workerState.gameState.game!;
  if (refuse) {
    game.beatOnlyRefusal = () => "refused";
  }
  let current = text;
  const changesOf = (edits: readonly Edit[]) =>
    [...edits]
      .map(({ find, replace }) => ({ range: rangeIn(current, find), text: replace }))
      .sort((a, b) => b.range.start.line - a.range.start.line);
  return {
    dispose() {
      harnesses.splice(harnesses.indexOf(h), 1);
      h.dispose();
    },
    shown: () => ({
      path: (h.workerState.player as any).lastDisplayPath?.(),
      frame: atRest(h.snapshotDOM()),
      text: h.overlay.textContent ?? "",
    }),
    async edit(...edits: Edit[]) {
      await h.edit(changesOf(edits));
      current = applied(current, edits);
      await h.compile();
      await settle(40);
    },
    async supersede(edit: Edit) {
      await h.workspace.previewCompile({
        textDocument: { uri: MAIN_URI, version: h.version() },
        contentChanges: changesOf([edit]),
        startFrom: { file: MAIN_URI, line },
      });
      await h.page.sendRequest(CompileProgramMessage.type, {
        textDocument: { uri: MAIN_URI },
        startFrom: { file: MAIN_URI, line },
      });
    },
    async suggest(edit: Edit) {
      await h.suggest(changesOf([edit]), line);
    },
    async accept(edit: Edit) {
      await h.acceptSuggestion(changesOf([edit]));
      current = applied(current, [edit]);
      await h.compile();
      await settle(40);
    },
  };
}

type Player = Awaited<ReturnType<typeof player>>;
type Shown = ReturnType<Player["shown"]>;

async function bothPaths(
  text: string,
  cursor: string,
  steps: (p: Player) => Promise<Shown[]>,
) {
  const take = async (refuse: boolean) => {
    const p = await player(text, lineIn(text, cursor), refuse);
    const shown = await steps(p);
    p.dispose();
    return shown;
  };
  const own = await take(false);
  const full = await take(true);
  expect(own.map((step) => step.frame)).toEqual(full.map((step) => step.frame));
  expect(full.map((step) => step.path)).toEqual(
    full.map(() => ({ beatOnly: false, refused: "refused" })),
  );
  return own;
}

const BEAT = { beatOnly: true };
const CHECKPOINT = { beatOnly: false, refused: "checkpoint" };

describe("an edit in a later beat of a dialogue block (I-3496)", () => {
  it.each([
    {
      change: "a line inserted after the last beat's",
      text: BLOCK,
      find: "The third box.",
      replace: "The third box.\n    Just one more thing.",
      showing: "Just one more thing.",
    },
    {
      change: "a word typed after a beat that shows a picture",
      text: PICTURED,
      find: "The second box.",
      replace: "The second box, edited.",
      showing: "The second box, edited.",
    },
    {
      change: "a picture swapped after a beat that shows another",
      text: PICTURED,
      find: "portrait SAD",
      replace: "portrait HAPPY",
      showing: "happy.png",
    },
    {
      change: "a word typed after a beat that calls a function",
      text: CALLING,
      find: "The second box.",
      replace: "The second box, edited.",
      showing: "The second box, edited.",
    },
    {
      change: "a word typed in a text target that keeps the beat before",
      text: KEPT,
      find: "The second box.",
      replace: "The second box, edited.",
      showing: "The second box, edited.",
    },
    {
      change: "a word typed after a beat that picks its text by a condition",
      text: CONDITIONAL,
      find: "The second box.",
      replace: "The second box, edited.",
      showing: "The second box, edited.",
    },
  ])(
    "repaints only the beat for $change, as a full display shows it",
    async ({ text, find, replace, showing }) => {
      const [edited] = await bothPaths(text, find, async (p) => {
        await p.edit({ find, replace });
        return [p.shown()];
      });
      expect(edited!.path).toEqual(BEAT);
      expect(edited!.text + JSON.stringify(edited!.frame)).toContain(showing);
    },
    240_000,
  );

  it("repaints only the beat for each of several edits in a row", async () => {
    const shown = await bothPaths(BLOCK, "The second box.", async (p) => {
      const out: Shown[] = [];
      for (const [find, replace] of [
        ["The second box.", "The second box now."],
        ["The second box now.", "The second box now and then."],
        ["The second box now and then.", "The second box."],
      ] as const) {
        await p.edit({ find, replace });
        out.push(p.shown());
      }
      return out;
    });
    expect(shown.map((step) => step.path)).toEqual([BEAT, BEAT, BEAT]);
  }, 240_000);

  it("repaints only the beat after programs no display showed changed an earlier beat and put it back", async () => {
    const [edited] = await bothPaths(BLOCK, "The third box.", async (p) => {
      await p.supersede({ find: "The second box.", replace: "The second box, edited." });
      await p.edit({ find: "The third box.", replace: "The third box, edited." });
      return [p.shown()];
    });
    expect(edited!.path).toEqual(BEAT);
    expect(edited!.text).toContain("The third box, edited.");
  }, 240_000);

  it("repaints only the beat for each highlighted suggestion and the accepted one", async () => {
    const find = "The second box.";
    const shown = await bothPaths(BLOCK, find, async (p) => {
      const out: Shown[] = [];
      for (const replace of ["The second cup.", "The second hat."]) {
        await p.suggest({ find, replace });
        out.push(p.shown());
      }
      await p.accept({ find, replace: "The second hat." });
      out.push(p.shown());
      return out;
    });
    expect(shown.map((step) => step.path)).toEqual([BEAT, BEAT, BEAT]);
    expect(shown.at(-1)!.text).toContain("The second hat.");
  }, 240_000);
});

describe("an edit that changes what the story runs before the cursor's beat (I-3496)", () => {
  const first = { find: "The first box.", replace: "The first box, edited." };
  const second = { find: "The second box.", replace: "The second box, edited." };

  it.each([
    { change: "the block's first beat and the cursor's", text: BLOCK, cursor: "The second box.", edits: [first, second] },
    { change: "the block's second beat, with the cursor in the third", text: BLOCK, cursor: "The third box.", edits: [second] },
    {
      change: "the cue every beat of the block shares",
      text: BLOCK,
      cursor: "The second box.",
      edits: [{ find: "HERO:", replace: "VILLAIN:" }],
    },
    {
      change: "the picture an earlier beat of the block shows",
      text: PICTURED,
      cursor: "The second box.",
      edits: [{ find: "portrait HAPPY", replace: "portrait SAD" }],
    },
    {
      change: "what an earlier beat of the block passes to a function",
      text: CALLING,
      cursor: "The second box.",
      edits: [{ find: 'set_mood("cross")', replace: 'set_mood("glad")' }, second],
    },
    {
      change: "the condition an earlier beat of the block tests",
      text: CONDITIONAL,
      cursor: "The second box.",
      edits: [{ find: "if open then", replace: "if not open then" }, second],
    },
    {
      change: "an earlier statement of the scene, with the cursor's beat",
      text: AFTER_STATEMENTS,
      cursor: "The second box.",
      edits: [{ find: "An opening line.", replace: "Another opening line." }, second],
    },
  ])("takes the full display for $change", async ({ text, cursor, edits }) => {
    const p = await player(text, lineIn(text, cursor), false);
    await p.edit(...edits);
    expect(p.shown().path).toEqual(CHECKPOINT);
  }, 240_000);

  it("repaints only the beat again for the edit that follows a full display", async () => {
    const shown = await bothPaths(BLOCK, "The third box.", async (p) => {
      await p.edit(second);
      const earlier = p.shown();
      await p.edit({ find: "The third box.", replace: "The third box, edited." });
      return [earlier, p.shown()];
    });
    expect(shown.map((step) => step.path)).toEqual([CHECKPOINT, BEAT]);
  }, 240_000);
});
