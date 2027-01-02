import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, it } from "vitest";
import { finishThenPress, typed } from "../ui/harness/reactiveDrivers";
import { settle, shownLine, storyWays, type Harness } from "../ui/harness/storyWays";

const ASSETS = ["p1", "p2", "p3", "p4", "p5", "p6"].map(
  (name) => ({ uri: `inmemory:///${name}.svg`, type: "image", name, ext: "svg", src: `/file:/proj/${name}.svg?v=1` }) as File,
);

const ways = storyWays({ assets: ASSETS });

const CHARACTERS = `define character.raffles {
  name = "RAFFLES"
}

define character.bunny {
  name = "BUNNY"
}
`;

const STORIES = [
  {
    name: "an exchange",
    last: "It closes.",
    opening: "p1@1 p2@2 p3@3 p4@4 p5@5 p6@6",
    source: `${CHARACTERS}
scene start
  Opening.
  RAFFLES [left]:
    [[show portrait p1]]
    Left one.
  BUNNY [right]:
    [[show portrait p2]]
    Right one.
  RAFFLES [left]:
    [[show portrait p3]]
    Left two.
  BUNNY [right]:
    [[show portrait p4]]
    Right two.
  [[show portrait p5]]
  The door opens.
  [[show portrait p6]]
  It closes.
end
`,
  },
  {
    name: "a jump to another scene and a call in a line",
    last: "Five.",
    opening: "p1@1 p2@2",
    source: `${CHARACTERS}
function same(name)
  return name
end

scene start
  Opening.
  [[show portrait p1]]
  RAFFLES: One.
  [[show portrait p2]]
  BUNNY: Two {same("x")}
  -> next
end

scene next
  [[show portrait p3]]
  Three {same("x")}.
  [[show portrait p4]]
  Four.
  [[show portrait p5]]
  Five.
end
`,
  },
];

const sent = (h: Harness, method: string) => h.messages.filter((m) => m?.method === method);

const drawnAhead = (h: Harness): string | undefined =>
  sent(h, "assets/draw")
    .at(-1)
    ?.params.pictures.map((picture: any) => `${picture.content.imageNames}@${picture.distance}`)
    .join(" ");

const fetchedAhead = (h: Harness): string => {
  const fetches = sent(h, "assets/prefetch").map((m) => m?.params);
  const list = fetches.slice(fetches.findLastIndex((fetch) => fetch.replace));
  if (list[0]?.items.length) {
    expect(list[0].linesShown).toBe(sent(h, "assets/draw").at(-1)?.params.linesShown);
  }
  return list
    .slice(0, list.findIndex((fetch) => !fetch.more) + 1)
    .flatMap((fetch) => fetch.items.map((item: any, i: number) => `${item.src.match(/p[0-9]/)}@${fetch.lines?.[i]}`))
    .join(" ");
};

const showing = (h: Harness) => ({ line: shownLine(h), ahead: drawnAhead(h), fetched: fetchedAhead(h) });

async function shownAgain(h: Harness, go: () => unknown) {
  const lists = sent(h, "assets/draw").length;
  await go();
  await settle(h);
  await typed(h);
  expect(sent(h, "assets/draw").length).toBeGreaterThan(lists);
  return showing(h);
}

async function firstShowings(source: string, last: string) {
  const h = await ways.started(source);
  await typed(h);
  const showings = [showing(h)];
  while (showings.at(-1)!.line !== last && showings.length < 20) {
    const before = shownLine(h);
    for (let presses = 0; presses < 20 && shownLine(h) === before; presses += 1) {
      await finishThenPress(h);
      await settle(h);
    }
    await typed(h);
    showings.push(showing(h));
  }
  expect(showings.at(-1)!.line).toBe(last);
  return { h, showings };
}

describe.each(STORIES)("the pictures drawn and fetched ahead of a restored line are those of its first showing, in $name (#5180)", ({ source, last, opening }) => {
  it("after stepping back to each line and forward again", async () => {
    const { h, showings } = await firstShowings(source, last);
    expect(showings[0]).toMatchObject({ line: "Opening.", ahead: opening, fetched: expect.stringContaining("p1@1 p2@2") });
    const back = [];
    while (h.game.history.canRollBack) {
      back.push(await shownAgain(h, () => h.game.rollBack("beat")));
    }
    expect(back.length).toBeGreaterThan(1);
    expect(back.at(-1)).toEqual(showings[0]);
    for (const again of back) {
      expect(showings).toContainEqual(again);
    }
    while (h.game.history.canRollForward) {
      expect(showings).toContainEqual(await shownAgain(h, () => h.game.rollForward("beat")));
    }
    expect(shownLine(h)).toBe(last);
  });

  it("after a save is loaded, in the game that played on and in a new one", async () => {
    const { showings } = await firstShowings(source, last);
    for (const first of showings) {
      for (const load of [() => ways.loaded(source, first.line, last), () => ways.resumed(source, first.line)]) {
        const h = await load();
        await typed(h);
        expect(showing(h)).toEqual(first);
      }
    }
  });
});

it("after stepping back to a menu, the pictures of each choice are drawn ahead again (#5180)", async () => {
  const source = `scene start
  Opening.
  Pick a door:
  choose
    + Left
      [[show portrait p1]]
      The left door opens.
    + Right
      [[show portrait p2]]
      The right door opens.
  end
  [[show portrait p3]]
  Inside.
end
`;
  const h = await ways.started(source);
  await finishThenPress(h);
  await settle(h);
  await typed(h);
  const menu = drawnAhead(h);
  expect((h.game as any)._coordinator._instructions.choices).toHaveLength(2);
  expect(menu).toMatch(/^p1@\d+ p2@\d+/);
  h.game.chosePathToContinue(0);
  await settle(h);
  await typed(h);
  expect(drawnAhead(h)).not.toBe(menu);
  expect(await shownAgain(h, () => h.game.rollBack("beat"))).toMatchObject({ ahead: menu });
});
