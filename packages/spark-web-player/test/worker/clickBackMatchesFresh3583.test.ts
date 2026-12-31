import { afterEach, describe, expect, it } from "vitest";
import { atRest, createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const HEAD = `define image.BG {
  src = "https://example.com/bg.png"
}

define image.DUSK {
  src = "https://example.com/dusk.png"
}

replace layout stage {
  backdrop { image "BG" }
}
replace layout main {
  talkbox { content #kind=dialogue { text } }
}

`;

const scene = (first: string, rest: string) => `${HEAD}scene start
  ${first}
  ^: Line 1 says x.

${rest}
end
`;

const CASES: Record<string, string> = {
  "a later show": scene(
    "[[animate backdrop with shake]]",
    `  [[show backdrop BG]]
  ^: Line 2 says x.
`,
  ),
  "a later show and move": scene(
    "[[animate backdrop with shake]]",
    `  [[show backdrop BG]]
  ^: Line 2 says x.

  [[animate backdrop to left over 4s ease linear]]
  ^: Line 3 says x.
`,
  ),
  "an earlier move": scene(
    "[[animate backdrop to left over 1s]]",
    `  [[show backdrop BG]]
  ^: Line 2 says x.
`,
  ),
  "an earlier textbox shake": scene(
    "[[animate textbox with shake]]",
    `  [[show backdrop BG]]
  ^: Line 2 says x.
`,
  ),
  "an earlier show and a later other show": scene(
    "[[show backdrop DUSK]]",
    `  [[show backdrop BG at right]]
  ^: Line 2 says x.
`,
  ),
  "an earlier show and a later move": scene(
    "[[show backdrop DUSK]]",
    `  [[animate backdrop to left over 4s ease linear]]
  ^: Line 2 says x.
`,
  ),
  "a later other picture": scene(
    "[[animate backdrop with shake]]",
    `  [[show backdrop DUSK at right]]
  ^: Line 2 says x.
`,
  ),
};

const GENERATED = `${["BG", "DUSK", "HAPPY", "SAD", "BOX", "MAP"]
  .map(
    (name) => `define image.${name} {
  src = "https://example.com/${name.toLowerCase()}.png"
}
`,
  )
  .join("\n")}
define audio.theme {
  src = "https://example.com/theme.wav"
}

store gold = 5
store mode = false
store mood = "calm"

function earn(n)
  gold = gold + n
  return ""
end

function set_mode(v)
  mode = v
  return ""
end

function set_mood(v)
  mood = v
  return ""
end

layout extra {
  note { text "Extra" }
}

replace layout stage {
  backdrop {
    image "BG"
  }
  illustration { image }
  portrait #clear {
    mask.shadow
    image
  }
}
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      dialogue_box {
        speakername #clear {
          stroke
          text
        }
      }
    }
    content #kind=action #clear {
      action_box {
        image "BOX"
      }
    }
  }
  talkbox {
    content #kind=dialogue #clear {
      text
    }
    content #kind=title #clear { text }
    content #kind=action #clear {
      text
    }
  }
}

scene start
  @note: Line 0 says yes.

  HERO:
    [[hide card]]
    [[hide card]]
    Line 1 says yes. >
    And more of 1.

  VILLAIN:
    [[show illustration MAP]]
    [[show illustration BOX]]
    Line 2 says _again_.

  @card: Line 3 says yes.

  VILLAIN:
    [[show illustration MAP]]
    Line 4 says _again_.

  [[show portrait SAD at left]]
  [[hide portrait with fadeout over 1s]]
  Line 5 says no.

  HERO (low):
    [[animate backdrop with shake]]
    [[hide illustration]]
    Line 6 says *never*.

  HERO:
    Line 7 says yes.

  HERO (low):
    [[show backdrop BG]]
    Line 8 says maybe so.

  HERO:
    [[animate backdrop to left over 4s ease linear]]
    Line 9 says yes. >
    And more of 9.

  HERO:
    [[show portrait SAD at left]]
    [[close extra]]
    Line 10 says *never*.

  [[show portrait HAPPY]]
  Line 11 says no.

  HERO:
    [[hide portrait with fadeout over 1s]]
    [[show HAPPY]]
    Line 12 says no. >
    And more of 12.

  [[hide portrait with fadeout over 1s]]
  Line 13 says _again_.

  VILLAIN:
    Line 14 says yes.

  HERO:
    [[animate portrait with shake]]
    Line 15 says _again_. >
    And more of 15.

  [[show HAPPY]]
  [[animate illustration to left over 1s]]
  @note: Line 16 says _again_.

  [[animate portrait with shake]]
  Line 17 says no.

  [[show portrait HAPPY]]
  [[SAD]]
  ^: Line 18 says maybe so.

  [[animate textbox with shake]]
  Line 19 says *never*.

  VILLAIN:
    [[show backdrop DUSK at right]]
    Line 20 says *never*.

  HERO:
    Line 21 says _again_.

end
`;

const GENERATED_WALK = [0, 1, 12, 5, 11, 12, 13, 14, 10, 11, 12, 7, 8, 9, 19, 20, 21, 6].map(
  (n) => `Line ${n} says`,
);

type Harness = Awaited<ReturnType<typeof createPlayerHarness>>;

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

const find = (node: any, cls: string): any => {
  if (String(node?.class ?? "").split(" ").includes(cls)) {
    return node;
  }
  for (const child of node?.children ?? []) {
    const found = find(child, cls);
    if (found) {
      return found;
    }
  }
  return undefined;
};

async function shownAfter(text: string, clicks: readonly string[], allFull = false) {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line: lineIn(text, clicks[0]!) },
  });
  harnesses.push(h);
  await h.compile();
  let onScreen = new Set<Element>();
  const gone = new Set<Element>();
  const returned = new Set<Element>();
  for (const [i, click] of clicks.entries()) {
    if (i === 1 && allFull) {
      (h.workerState.gameState.game as any).beatOnlyRefusal = () => "refused";
    }
    await h.select(lineIn(text, click));
    await settle(40);
    const now = new Set(h.overlay.querySelectorAll("span.instance"));
    for (const el of now) {
      if (gone.has(el)) {
        returned.add(el);
      }
    }
    for (const el of onScreen) {
      if (!now.has(el)) {
        gone.add(el);
      }
    }
    onScreen = now;
  }
  const screen = atRest(h.snapshotDOM());
  const shown = {
    path: (h.workerState.player as any).lastDisplayPath?.(),
    screen,
    backdrop: find(screen, "backdrop"),
    returned: [...returned].filter((el) => onScreen.has(el)).map((el) => el.outerHTML.slice(0, 80)),
  };
  harnesses.splice(harnesses.indexOf(h), 1);
  h.dispose();
  return shown;
}

describe("a click back to an earlier line shows what a fresh open of it shows (I-3583)", () => {
  for (const [name, text] of Object.entries(CASES)) {
    it(`after ${name}`, async () => {
      const lines = [...text.matchAll(/Line (\d) says/g)].map((m) => `Line ${m[1]} says`);
      const back = await shownAfter(text, [...lines, lines[0]!]);
      const fresh = await shownAfter(text, [lines[0]!]);
      expect(fresh.backdrop).toBeDefined();
      expect(back.path).toMatchObject({ beatOnly: false });
      expect(back.backdrop).toEqual(fresh.backdrop);
      expect(back.returned).toEqual([]);
    }, 120_000);

    it(`between any two lines of a scene with ${name}`, async () => {
      const lines = [...text.matchAll(/Line (\d) says/g)].map((m) => `Line ${m[1]} says`);
      const fresh = new Map<string, unknown>();
      for (const line of lines) {
        fresh.set(line, (await shownAfter(text, [line])).backdrop);
      }
      const moves = [];
      for (const from of lines) {
        for (const to of lines.filter((line) => line !== from)) {
          const shown = await shownAfter(text, [from, to]);
          moves.push({ move: `${from} > ${to}`, backdrop: shown.backdrop, returned: shown.returned, fresh: fresh.get(to) });
        }
      }
      for (const { move, backdrop, returned, fresh } of moves) {
        expect(backdrop, move).toEqual(fresh);
        expect(returned, move).toEqual([]);
      }
    }, 240_000);
  }

  it("after a generated walk whose last click takes a full display", async () => {
    const target = GENERATED_WALK.at(-1)!;
    const fresh = await shownAfter(GENERATED, [target]);
    const walked = await shownAfter(GENERATED, GENERATED_WALK);
    const allFull = await shownAfter(GENERATED, GENERATED_WALK, true);
    expect(walked.path).toMatchObject({ beatOnly: false });
    expect(allFull.path).toMatchObject({ beatOnly: false });
    expect(walked.screen).toEqual(fresh.screen);
    expect(allFull.screen).toEqual(fresh.screen);
    expect(walked.returned).toEqual([]);
    expect(allFull.returned).toEqual([]);
  }, 240_000);
});
