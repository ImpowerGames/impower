import { afterEach, describe, expect, it } from "vitest";
import { atRest, createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const IMAGES = ["BG", "DUSK", "HAPPY", "SAD", "BOX"]
  .map(
    (name) => `define image.${name} {
  src = "https://example.com/${name.toLowerCase()}.png"
}
`,
  )
  .join("\n");

const STORY = `${IMAGES}
define audio.theme {
  src = "https://example.com/theme.wav"
}

scene start
  ^: A street.

  Nothing has happened yet.

  ((play music theme))
  [[show backdrop BG]]
  HERO:
    The backdrop is up.

  HERO:
    [[show portrait HAPPY]]
    A portrait joins.

  VILLAIN (low):
    Someone else speaks.

  [[animate backdrop with shake]]
  The street shakes.

  [[animate textbox with shake]]
  The box shakes.

  [[animate stage with shake loop]]
  The stage shakes.

  HERO:
    [[show portrait SAD at left]]
    The portrait moves aside.

  [[hide portrait]]
  The portrait leaves.

  HERO:
    [[show portrait HAPPY]]
    One box. >
    [[show portrait SAD]]
    Two boxes. >
    Three boxes.

  [[show backdrop DUSK]]
  Dusk falls.

  [[hide backdrop]]
  The backdrop leaves.

  HERO: The last line.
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
    content #kind=title #clear {
      text
    }
    speakername #clear {
      text
    }
    speakerparen #clear {
      text
    }
    content #kind=dialogue #clear {
      text
    }
    content #kind=action #clear {
      text
    }
    continuemark {
      text "v"
    }
  }
}

${STORY.replace("[[animate textbox ", "[[animate talkbox ")}`;

const STORY_BEATS = [
  "A street.",
  "Nothing has happened yet.",
  "The backdrop is up.",
  "A portrait joins.",
  "Someone else speaks.",
  "The street shakes.",
  "The box shakes.",
  "The stage shakes.",
  "The portrait moves aside.",
  "The portrait leaves.",
  "One box.",
  "Two boxes.",
  "Three boxes.",
  "Dusk falls.",
  "The backdrop leaves.",
  "The last line.",
];

const LIMITED = `replace layout main {
  talkbox {
    speakername #clear {
      text
    }
    content.hero #kind=dialogue #speaker=HERO {
      text
    }
    content.villain #kind=dialogue #speaker=VILLAIN #clear {
      text
    }
    content #kind=action {
      text
    }
  }
}

scene start
  HERO: Hero first.
  VILLAIN: Villain second.
  Action third.
  HERO: Hero fourth.
  Action fifth.
end
`;

const BOUND = (binding: string) => `store gold = 5
store bag = { gold = 5 }
store owned = "no"

function earn(n)
  gold = gold + n
  bag.gold = bag.gold + n
  return ""
end

function shown()
  return gold
end

replace layout main {
  hud {
    text "Gold {${binding}}."
  }
  talkbox {
    content #kind=dialogue #clear {
      text
    }
    content #kind=action #clear {
      text
    }
  }
}

scene start
  HERO: Before the pay.
  HERO: Still before.
  HERO: {earn(2)}Payday.
  HERO: After the pay.
  HERO: Long after.
end
`;

const BOUND_BEATS = ["Before the pay.", "Still before.", "Payday.", "After the pay.", "Long after."];

const BRANCHED = `store mode = false

function set_mode(v)
  mode = v
  return ""
end

replace layout main {
  talkbox {
    if mode then
      content.loud #kind=dialogue #clear {
        text
      }
    else
      content.quiet #kind=dialogue #clear {
        text
      }
    end
  }
}

scene start
  HERO: Quiet one.
  HERO: Quiet two.
  HERO: {set_mode(true)}Turning.
  HERO: Loud one.
  HERO: Loud two.
end
`;

const MENUS = `scene start
  HERO: Before the menu.
  choose
    * Go left
      Went left.
    * Go right
      Went right.
  end
  HERO: After the menu.
  HERO: Later still.
end
`;

const LAYOUTS = `layout hud {
  stats {
    text "HUD"
  }
}

scene start
  HERO: No hud.
  [[open hud]]
  HERO: The hud opens.
  HERO: The hud stands.
  HERO: The hud still stands.
  [[close hud]]
  HERO: The hud closes.
  HERO: Nothing again.
end
`;

const STACKED = `layout hud {
  stats {
    text "HUD"
  }
}

scene start
  HERO: No hud.
  [[open hud]]
  HERO: The hud opens.
  [[close textbox]]
  ^: Meanwhile.
  HERO: Later on.
  HERO: Even later.
end
`;

const DEFAULTED = `replace layout main {
  talkbox {
    content #kind=dialogue {
      text "Says:"
    }
    content #kind=action #clear {
      text
    }
  }
}

scene start
  Action one.
  HERO: Spoken.
  Action two.
end
`;

const CLEARED_WORDS = `replace layout main {
  talkbox {
    content #kind=action #clear {
      text
    }
    content #kind=title #clear {
      text "Meanwhile"
    }
  }
}

scene start
  Action one.
  Action two.
  ^: Later.
  Action three.
end
`;

const BOXED = `${IMAGES}
replace layout stage {
  backdrop {
    image "BG"
  }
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
    content #kind=action #clear {
      text
    }
  }
}

scene start
  Action one.
  HERO:
    [[show portrait HAPPY]]
    Spoken.
  Action two.
  HERO: Spoken again.
end
`;

const STYLED = `${IMAGES}
layout panel {
  box {
    image
  }
}

define style.box {
  image = "BOX"
  (@speaker(HERO)) { image = "SAD" }
}

scene start
  [[open panel]]
  Line one.
  HERO: Line two.
  [[show box HAPPY]]
  Line three.
  Line four.
end
`;

const PICTURED = `${IMAGES}
replace layout stage {
  illustration {
    image "BOX"
  }
}
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
  }
}

scene start
  HERO: The layout's own picture.
  HERO: Still its own.
  HERO:
    [[show illustration HAPPY at right]]
    [[animate illustration to left over 4s ease linear]]
    It moved over.
  [[hide illustration]]
  HERO: It went away.
  HERO: Still away.
  [[show illustration HAPPY]]
  HERO: The line's picture.
  HERO: Still the line's.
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
  HERO: {f()}Visit one.
  HERO: {f()}Visit two.
  HERO: {f()}Visit three.
end
`;

const SCENES = `scene start
  HERO: In the first scene.
  HERO: Still in the first scene.
  -> other
end

scene other
  HERO: In the second scene.
  HERO: Still in the second scene.
end
`;

const TEXTBOX = `  talkbox {
    speakername #clear { text }
    content #kind=dialogue #clear { text }
    content #kind=action #clear { text }
  }`;

const ANIMATED_DIALOGUE = `replace layout main {
  talkbox {
    speakername #clear { text }
    content #kind=dialogue {
      image
      text
    }
    content #kind=action #clear { text }
  }
}
scene start
  Action zero.
  Action one.
  [[animate dialogue with shake]]
  Action two.
end
`;

const OUTLASTING: { name: string; text: string; beats: string[] }[] = [
  {
    name: "a picture in an element whose name another layout clears",
    text: `${IMAGES}
layout other {
  portrait #clear { image }
}
replace layout stage {
  portrait { image }
}
replace layout main {
  ${TEXTBOX}
}
scene start
  Action zero.
  [[show portrait HAPPY]]
  Action one.
end
`,
    beats: ["Action one.", "Action zero.", "Action one."],
  },
  {
    name: "a picture in an element whose name the player's own layouts clear",
    text: `${IMAGES}
replace layout main {
  talkbox {
    speakername #clear { text }
    content #kind=dialogue {
      image
      text
    }
    content #kind=action #clear { text }
  }
}
scene start
  Action zero.
  [[show dialogue HAPPY]]
  Action one.
  HERO: Dialogue text.
  Action two.
end
`,
    beats: ["Action two.", "Action one.", "Action zero."],
  },
  {
    name: "words in an element a component lays out",
    text: `component note_box {
  note { text }
}
replace layout main {
  note_box
${TEXTBOX}
}
scene start
  Action zero.
  @note: Important note.
  Action one.
end
`,
    beats: ["Action one.", "Action zero.", "Action one."],
  },
  {
    name: "own words in a child named by its class",
    text: `replace layout main {
  talkbox {
    content #kind=action #clear { text }
    content #kind=title #clear { caption.text "Meanwhile" }
    subtitle #clear { outline.stroke "Meanwhile" }
  }
}
scene start
  Action one.
  ^: Later.
  Action two.
end
`,
    beats: ["Action one.", "Later.", "Action two."],
  },
  {
    name: "a picture beside words the line keeps",
    text: `${IMAGES}
replace layout main {
  card {
    image
    text
  }
${TEXTBOX}
}
scene start
  Action zero.
  @card: Card words.
  Action one.
  [[show card HAPPY]]
  Action two.
end
`,
    beats: ["Action two.", "Action one.", "Action zero."],
  },
  {
    name: "a picture shown over an element's own picture and then hidden",
    text: `${IMAGES}
replace layout stage {
  illustration { image "MAP" }
}
replace layout main {
  ${TEXTBOX}
}
scene start
  Action zero.
  [[show illustration BOX]]
  Action one.
  [[hide illustration]]
  Action two.
  Action three.
end
`,
    beats: ["Action zero.", "Action two.", "Action three.", "Action one.", "Action three."],
  },
  {
    name: "own words passed through a component's slot into another component",
    text: `component inner { slot }
component outer { inner { slot } }
replace layout main {
  talkbox {
    content #kind=action #clear { text }
    content #kind=title #clear { outer { text "Meanwhile" } }
  }
}
scene start
  Action one.
  ^: Later.
  Action two.
end
`,
    beats: ["Action one.", "Later.", "Action two."],
  },
  {
    name: "an animated element whose name the player's own layouts clear, clicked back",
    text: ANIMATED_DIALOGUE,
    beats: ["Action two.", "Action one.", "Action two."],
  },
  {
    name: "an animated element whose name the player's own layouts clear, clicked on and back",
    text: ANIMATED_DIALOGUE,
    beats: ["Action one.", "Action two.", "Action one."],
  },
  {
    name: "an animated element with words only whose name the player's own layouts clear",
    text: `replace layout main {
  talkbox {
    speakername #clear { text }
    content #kind=dialogue { text }
    content #kind=action #clear { text }
  }
}
scene start
  Action zero.
  Action one.
  [[animate dialogue with shake]]
  Action two.
end
`,
    beats: ["Action two.", "Action one.", "Action two."],
  },
  {
    name: "an animated element whose name another layout clears",
    text: `layout other {
  portrait #clear { image }
}
replace layout stage {
  portrait { image }
}
replace layout main {
  ${TEXTBOX}
}
scene start
  Action zero.
  Action one.
  [[animate portrait with shake]]
  Action two.
end
`,
    beats: ["Action two.", "Action one.", "Action two."],
  },
];

const REBUILDING: { name: string; text: string }[] = [
  {
    name: "a component that wraps an empty content element",
    text: `component wrap { slot }
replace layout main {
  talkbox { content #kind=dialogue #clear { wrap { text } } }
}
scene start
  HERO: Line one.
  HERO: Line two.
  HERO: Line three.
end
`,
  },
  {
    name: "named slots of a component, one filled with words",
    text: `component frame {
  content #kind=title #clear { slot header }
  content #kind=dialogue #clear { slot body }
}
replace layout main {
  speakername #clear { text }
  frame {
    fill header { text "Default Title" }
    fill body { text }
  }
}
scene start
  HERO: Line zero.
  HERO: Line one.
  HERO: Line two.
  HERO: Line three.
end
`,
  },
];

const KEEPING: { name: string; text: string }[] = [
  {
    name: "a box with a picture of its own and words from each line",
    text: `${IMAGES}
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      image "BOX"
      text
    }
  }
}
scene start
  HERO: Line one.
  HERO: Line two.
  HERO: Line three.
end
`,
  },
  {
    name: "empty content elements with a style of their own",
    text: `${IMAGES}
replace layout stage {
  portrait #clear { image #opacity="0.9" }
}
replace layout main {
  talkbox { content #kind=dialogue #clear { text #color="white" } }
}
scene start
  HERO:
    [[show portrait HAPPY]]
    Line one.
  HERO:
    [[show portrait SAD]]
    Line two.
  HERO: Line three.
end
`,
  },
  {
    name: "a layout that compares a value with words",
    text: `store mode = "dark"
replace layout main {
  if mode == "dark" then
    badge { text "Dark" }
  end
  talkbox { content #kind=dialogue #clear { text } }
}
scene start
  HERO: Line one.
  HERO: Line two.
  HERO: Line three.
end
`,
  },
];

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

interface Shown {
  beat: string;
  frame: unknown;
  text: string;
  path: unknown;
  saved: unknown;
  contents: Record<string, string[]>;
}

const contentsOf = (ui: any): Record<string, string[]> => {
  const contents: Record<string, string[]> = {};
  const visit = (el: any, at: string) => {
    const held = ui.timeline._contents._contents.get(el);
    const hidden = ui.showing.isHidden(el) ? ["hidden"] : [];
    if (held?.size || hidden.length) {
      contents[at] = [...(held ?? []), ...hidden].sort();
    }
    (el.children ?? []).forEach((child: any, i: number) => visit(child, `${at}/${i}:${child.name}`));
  };
  visit(ui._root, "");
  return contents;
};

async function walk(
  text: string,
  beats: readonly string[],
  refuse: boolean,
  prepare?: (game: any, h: Harness) => void | Promise<void>,
): Promise<Shown[]> {
  const h = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text }],
    startFrom: { file: MAIN_URI, line: lineIn(text, beats[0]!) },
  });
  harnesses.push(h);
  await h.compile();
  await h.select(lineIn(text, beats[0]!));
  await settle(40);
  const game: any = h.workerState.gameState.game!;
  if (refuse) {
    game.beatOnlyRefusal = () => "refused";
  }
  await prepare?.(game, h);
  const out: Shown[] = [];
  for (const beat of beats.slice(1)) {
    await h.select(lineIn(text, beat));
    await settle(40);
    out.push({
      beat,
      frame: atRest(h.snapshotDOM()),
      text: (h.overlay.textContent ?? "").replace(/\s+/g, " "),
      path: (h.workerState.player as any).lastDisplayPath?.(),
      saved: structuredClone(game.module.ui.state),
      contents: contentsOf(game.module.ui),
    });
  }
  harnesses.splice(harnesses.indexOf(h), 1);
  h.dispose();
  return out;
}

async function walksAlike(
  text: string,
  beats: readonly string[],
  prepare?: (game: any, h: Harness) => void | Promise<void>,
): Promise<Shown[]> {
  const own = await walk(text, beats, false, prepare);
  const full = await walk(text, beats, true, prepare);
  expect(full.map((step) => step.path)).toEqual(
    full.map(() => ({ beatOnly: false, refused: "refused" })),
  );
  for (const [i, step] of own.entries()) {
    const at = `${i}: ${step.beat}`;
    expect({ at, frame: step.frame }).toEqual({ at, frame: full[i]!.frame });
    expect({ at, saved: step.saved }).toEqual({ at, saved: full[i]!.saved });
    expect({ at, contents: step.contents }).toEqual({ at, contents: full[i]!.contents });
  }
  return own;
}

const elementIn = (node: any, name: string): unknown =>
  node?.class?.split(" ").includes(name)
    ? node
    : node?.children?.map((child: unknown) => elementIn(child, name)).find((found: unknown) => found !== undefined);

const pictureIn = ({ frame }: Shown, name: string) =>
  JSON.stringify(elementIn(frame, name)).match(/[a-z]+(?=[.]png)/)?.[0];

const pathsOf = (shown: readonly Shown[]) =>
  shown.map(({ path }) => {
    const taken = path as { beatOnly: boolean; refused?: string } | undefined;
    return taken?.beatOnly ? "beat" : taken?.refused;
  });

const every = (path: string, count: number) => Array.from({ length: count }, () => path);

describe("a click on another line of the scene (I-3554)", () => {
  const JUMPS = STORY_BEATS.map((_, i) => STORY_BEATS[(i * 5) % STORY_BEATS.length]!);

  it.each([
    { order: "down the scene", beats: STORY_BEATS, rebuilt: [] },
    {
      order: "up the scene",
      beats: [...STORY_BEATS].reverse().slice(0, -1),
      rebuilt: ["The stage shakes.", "The box shakes.", "The street shakes."],
    },
    {
      order: "back and forth over the scene",
      beats: JUMPS,
      rebuilt: ["Someone else speaks.", "A portrait joins.", "The backdrop is up.", "Nothing has happened yet."],
    },
  ])("keeps the screen except back across an animation, and shows what a full display shows, $order", async ({ beats, rebuilt }) => {
    const shown = await walksAlike(OWN_LAYOUT, beats);
    expect(pathsOf(shown)).toEqual(shown.map((step) => ((rebuilt as string[]).includes(step.beat) ? "checkpoint" : "beat")));
    for (const step of shown) {
      expect(step.text).toContain(step.beat);
    }
  }, 240_000);

  it("shows what a full display shows in the layouts the player comes with", async () => {
    const shown = await walksAlike(STORY, [...JUMPS, JUMPS[0]!]);
    expect(pathsOf(shown)).toContain("beat");
  }, 240_000);

  it("shows each element limited to a speaker only what a full display shows", async () => {
    const beats = ["Hero first.", "Villain second.", "Action third.", "Hero fourth.", "Action fifth."];
    const shown = await walksAlike(LIMITED, [...beats, ...[...beats].reverse().slice(1), "Action fifth."]);
    expect(pathsOf(shown)).toContain("beat");
  }, 240_000);

  it("keeps a screen that writes a value only while the value is the same", async () => {
    const shown = await walksAlike(BOUND("gold"), [...BOUND_BEATS, "After the pay.", "Still before.", "Before the pay."]);
    expect(shown.map((step) => step.text.match(/Gold (\d+)/)?.[1])).toEqual(["5", "7", "7", "7", "7", "5", "5"]);
    expect(pathsOf(shown)).toEqual(["beat", "checkpoint", "beat", "beat", "beat", "checkpoint", "checkpoint"]);
  }, 240_000);

  it.each([
    { binding: "bag.gold", reads: "a table's field" },
    { binding: "shown()", reads: "what a function returns" },
  ])("builds the screen again when it writes $reads", async ({ binding }) => {
    const shown = await walksAlike(BOUND(binding), BOUND_BEATS);
    expect(pathsOf(shown)).not.toContain("beat");
  }, 240_000);

  it("builds the screen again on the other branch of a layout", async () => {
    const shown = await walksAlike(BRANCHED, ["Quiet one.", "Quiet two.", "Loud one.", "Loud two.", "Quiet one."]);
    expect(pathsOf(shown)).toEqual(["beat", "checkpoint", "beat", "checkpoint"]);
  }, 240_000);

  it("builds the screen again when it counts visits", async () => {
    const shown = await walksAlike(VISITED, ["Visit one.", "Visit two.", "Visit three.", "Visit one."]);
    expect(pathsOf(shown)).not.toContain("beat");
  }, 240_000);

  it("shows what a full display shows around a menu", async () => {
    const shown = await walksAlike(MENUS, [
      "Before the menu.",
      "* Go left",
      "Before the menu.",
      "choose",
      "Went right.",
      "After the menu.",
      "Later still.",
      "* Go right",
      "Later still.",
    ]);
    expect(shown.at(-1)!.text).not.toContain("Go right");
  }, 240_000);

  it("builds the screen again where another layout is open", async () => {
    const beats = ["No hud.", "The hud stands.", "The hud still stands.", "Nothing again.", "No hud.", "The hud opens.", "The hud closes."];
    const shown = await walksAlike(LAYOUTS, beats);
    expect(shown.map((step) => step.text.includes("HUD"))).toEqual([true, true, false, false, true, false]);
    expect(pathsOf(shown)).toEqual(["checkpoint", "beat", "checkpoint", "checkpoint", "beat", "screen"]);
  }, 240_000);

  it("puts the layouts that are open one over the other as a full display does", async () => {
    const shown = await walksAlike(STACKED, ["The hud opens.", "Meanwhile.", "Later on.", "Even later.", "The hud opens."]);
    expect(pathsOf(shown)).toEqual(["screen", "screen", "beat", "checkpoint"]);
  }, 240_000);

  it("shows an element's own words again once no line has written over them", async () => {
    const shown = await walksAlike(DEFAULTED, ["Action one.", "Spoken.", "Action one.", "Action two.", "Action one."]);
    expect(shown[1]!.text).toContain("Says:");
  }, 240_000);

  it("shows the own words of an element each line clears again once no line has written over them", async () => {
    const beats = ["Action one.", "Action two.", "Later.", "Action three.", "Later.", "Action two.", "Action one."];
    const shown = await walksAlike(CLEARED_WORDS, beats);
    expect(shown.map(({ text }) => text.includes("Meanwhile"))).toEqual([true, false, true, false, true, true]);
    expect(pathsOf(shown)).toEqual(["beat", "beat", "checkpoint", "beat", "checkpoint", "checkpoint"]);
  }, 240_000);

  it("keeps a screen whose boxes have pictures of their own", async () => {
    const beats = ["Action two.", "Spoken.", "Spoken again.", "Action two.", "Spoken.", "Spoken again."];
    const shown = await walksAlike(BOXED, beats);
    expect(pathsOf(shown)).toEqual(every("beat", 5));
  }, 240_000);

  it.each(OUTLASTING)("builds the screen again where $name would outlast a full display", async ({ text, beats }) => {
    await walksAlike(text, beats);
  }, 240_000);

  it.each(KEEPING)("keeps the screen with $name", async ({ text }) => {
    const shown = await walksAlike(text, ["Line one.", "Line two.", "Line three."]);
    expect(pathsOf(shown)).toEqual(every("beat", 2));
  }, 240_000);

  it.each(REBUILDING)("builds the screen again with $name", async ({ text }) => {
    const shown = await walksAlike(text, ["Line one.", "Line two.", "Line three."]);
    expect(pathsOf(shown)).toEqual(every("checkpoint", 2));
  }, 240_000);

  it("shows the pictures a style gives as a full display shows them", async () => {
    await walksAlike(STYLED, ["Line one.", "Line two.", "Line three.", "Line four.", "Line two.", "Line one."]);
  }, 240_000);

  it("keeps an element's own picture in a full display once no line shows another", async () => {
    const shown = await walk(PICTURED, ["Still the line's.", "The layout's own picture.", "Still its own."], true);
    expect(shown.map((step) => pictureIn(step, "illustration"))).toEqual(["box", "box"]);
  }, 240_000);

  it("shows an element's own picture again once no line has shown another", async () => {
    const beats = ["Still the line's.", "The layout's own picture.", "Still its own.", "The line's picture.", "Still its own."];
    const shown = await walksAlike(PICTURED, beats);
    expect(shown.map((step) => pictureIn(step, "illustration"))).toEqual(["box", "box", "happy", "box"]);
    expect(pathsOf(shown)).toEqual(["checkpoint", "beat", "beat", "checkpoint"]);
  }, 240_000);

  it("shows an element's own picture in its own place again once no line has moved it", async () => {
    const beats = ["Still its own.", "The layout's own picture.", "It moved over.", "Still its own.", "Still away.", "The layout's own picture.", "It went away.", "Still its own."];
    const shown = await walksAlike(PICTURED, beats);
    const moved = shown.map(({ frame }) => JSON.stringify(elementIn(frame, "illustration")).includes("translate"));
    expect(moved).toEqual([false, true, false, false, false, true, false]);
    expect(pathsOf(shown)).toEqual(["checkpoint", "beat", "checkpoint", "beat", "checkpoint", "beat", "checkpoint"]);
  }, 240_000);

  it("shows the lines of another scene as a full display shows them", async () => {
    const shown = await walksAlike(SCENES, [
      "In the first scene.",
      "Still in the first scene.",
      "In the second scene.",
      "Still in the second scene.",
      "In the first scene.",
    ]);
    expect(pathsOf(shown)).toEqual(["beat", "checkpoint", "beat", "checkpoint"]);
  }, 240_000);
});

const outlasting = (name: string) => OUTLASTING.find((kind) => kind.name === name)!;

const TENSE = `replace layout main {
${TEXTBOX}
}
scene start
  Action zero.
  Action one.
  Action two.
end
`;

const markTense = (game: any) => {
  const ui = game.module.ui;
  const tense = lineIn(TENSE, "Action one.");
  let previewing = -1;
  const preview = game.preview.bind(game);
  game.preview = (file: string, line: number, ...rest: unknown[]) => {
    previewing = line;
    return preview(file, line, ...rest);
  };
  const reveal = ui.reveal.bind(ui);
  ui.reveal = () => {
    reveal();
    if (previewing === tense) {
      ui.elements.updateElement(ui.findElements("talkbox")[0], { attributes: { "data-mood": "tense" } });
    }
  };
};

const OWN_CHOICE = `store open = true

replace layout main {
  options {
    choice.0 {
      text "Default option"
    }
    choice.1 {
      text
    }
  }
  talkbox {
    content #kind=action #clear {
      text
    }
  }
}

scene start
  Action zero.
  Action before.
  if open then
    choose
      * Go left
        Went left.
      * Go right
        Went right.
    end
  end
  The end.
end
`;

const OWN_CLEARED = `replace layout main {
  talkbox {
    content #kind=action #clear {
      text
    }
    content #kind=title #clear {
      text "Meanwhile"
    }
  }
}

scene start
  Action zero.
  Action one.
  ^: Later.
end
`;

const OWN_PICTURE = `${IMAGES}
store flag = true

replace layout stage {
  illustration {
    image "BOX"
  }
}
replace layout main {
  talkbox {
    content #kind=action #clear {
      text
    }
  }
}

scene start
  Action zero.
  Action one.
  if flag then
    [[show illustration HAPPY]]
  end
  Later.
end
`;

const LABELLED_CHOICE = OWN_CHOICE.replace(`    choice.0 {
      text "Default option"
    }`, `    choice.0 {
      label {
        text "Option A"
      }
    }`);

const editing = (text: string, from: string, to: string) => async (_game: any, h: Harness) => {
  const offset = text.indexOf(from);
  expect(offset, from).toBeGreaterThanOrEqual(0);
  const before = text.slice(0, offset).split("\n");
  const start = { line: before.length - 1, character: before.at(-1)!.length };
  await h.edit([{ range: { start, end: { line: start.line, character: start.character + from.length } }, text: to }]);
  await h.compile();
  await settle(40);
};

describe("a click that compares the content records (I-3632)", () => {
  it("keeps the screen on a click after an edit that emptied an element marked #clear and showed its own words again", async () => {
    const beats = ["^: Later.", "Action one."];
    const shown = await walksAlike(OWN_CLEARED, beats, editing(OWN_CLEARED, "^: Later.", "Action two."));
    expect(pathsOf(shown)).toEqual(["beat"]);
  }, 240_000);

  it("keeps the screen on a click after an edit that took off a menu and showed its choice's own words again", async () => {
    const beats = ["if open then", "Action before."];
    const shown = await walksAlike(OWN_CHOICE, beats, editing(OWN_CHOICE, "if open then", "if not open then"));
    expect(pathsOf(shown)).toEqual(["beat"]);
    expect(elementIn(shown[0]!.frame, "0")).toMatchObject({ class: "choice 0" });
    expect(elementIn(shown[0]!.frame, "0")).not.toHaveProperty("style");
  }, 240_000);

  it("keeps the screen on a click after an edit that took off a menu and showed its choice's labelled child again", async () => {
    const beats = ["if open then", "Action before."];
    const shown = await walksAlike(LABELLED_CHOICE, beats, editing(LABELLED_CHOICE, "if open then", "if not open then"));
    expect(LABELLED_CHOICE).toContain("Option A");
    expect(pathsOf(shown)).toEqual(["beat"]);
  }, 240_000);

  it("keeps the screen on a click after an edit that took a line's picture off an element and showed its own again", async () => {
    const beats = ["if flag then", "Action one."];
    const shown = await walksAlike(OWN_PICTURE, beats, editing(OWN_PICTURE, "if flag then", "if not flag then"));
    expect(pictureIn(shown[0]!, "illustration")).toBe("box");
    expect(pathsOf(shown)).toEqual(["beat"]);
  }, 240_000);

  it("builds the screen again after an element update that no record covers", async () => {
    const shown = await walksAlike(TENSE, ["Action zero.", "Action one.", "Action two."], markTense);
    expect(JSON.stringify(shown[0]!.frame)).toContain("tense");
    expect(JSON.stringify(shown[1]!.frame)).not.toContain("tense");
    expect(pathsOf(shown)).toEqual(["beat", "screen"]);
  }, 240_000);

  it.each([
    { name: "own words in a child named by its class", paths: ["beat", "checkpoint"] },
    { name: "own words passed through a component's slot into another component", paths: ["beat", "checkpoint"] },
    { name: "an animated element whose name the player's own layouts clear, clicked back", paths: ["checkpoint", "beat"] },
  ])("builds the screen again once a line has written where $name", async ({ name, paths }) => {
    const { text, beats } = outlasting(name);
    const shown = await walksAlike(text, beats);
    expect(pathsOf(shown)).toEqual(paths);
  }, 240_000);

  it("builds the screen again when a changed line picture reaches an element with a picture of its own", async () => {
    const beats = ["Still its own.", "The line's picture.", "Still the line's.", "Still its own."];
    const shown = await walksAlike(PICTURED, beats);
    expect(shown.map((step) => pictureIn(step, "illustration"))).toEqual(["happy", "happy", "box"]);
    expect(pathsOf(shown).at(-1)).toBe("checkpoint");
  }, 240_000);
});
