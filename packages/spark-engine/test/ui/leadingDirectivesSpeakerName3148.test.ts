import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness } from "./harness/uiTestHarness";

const DEFINITIONS = `define ada as character with
  name = "ADA"
end

define picture as image with
  src = "https://example.com/picture.png"
end

layout main {
  backdrop { image }
  illustration { image }
  character_name #clear { text }
  dialogue #clear { text }
}`;

const PORTRAIT_DEFINITIONS = `define ada as character with
  name = "ADA"
end

layout main {
  backdrop { image }
  stage { cast { actor { portrait { image } } } }
  character_name #clear { text }
  dialogue #clear { text }
}`;

const PORTRAIT_ASSET = {
  uri: "file:///ada@happy.png",
  type: "image",
  name: "ada@happy",
  ext: "png",
  src: "https://example.com/ada.png",
};

const VIDEO_ASSETS = ["intro", "outro"].map((name) => ({
  uri: `file:///${name}.webm`,
  type: "video",
  name,
  ext: "webm",
  src: `https://example.com/${name}.webm`,
}));

async function playWithAssets(body: string) {
  const harness = createHarness(
    `${PORTRAIT_DEFINITIONS}\n\nscene start\n${body}\nend\n`,
    0,
    { assets: [PORTRAIT_ASSET, ...VIDEO_ASSETS] },
  );
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  return harness;
}

const MENU_DEFINITIONS = `define ada as character with
  name = "ADA"
end

define narration as audio with
  src = "https://example.com/narration.wav"
end

layout main {
  character_name #clear { text }
  dialogue #clear { text }
}

screen menu {
  panel { slot }
}

layout title in menu {
  title_page { text "Title" }
}

layout settings in menu {
  settings_page { text "Settings" }
}`;

async function playMenu(body: string) {
  const harness = createHarness(`${MENU_DEFINITIONS}\n\nscene start\n${body}\nend\n`, 0, {
    autoOpenAll: false,
  });
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  return harness;
}

const portraitShown =(harness: Awaited<ReturnType<typeof playWithAssets>>) =>
  harness.game.module.ui.casts.entries("main").some((entry) => {
    const events = entry.image?.["portrait"] ?? [];
    return (
      events.some((event) => event.control === "show" && event.assets?.includes("ada@happy")) &&
      !events.some((event) => event.control === "hide" && !event.assets?.length)
    );
  });

const CUE ="[[show illustration picture]] ((stop music)) ADA [angry]";

const readText = (beat: Instructions | undefined, target: string) =>
  (beat?.text?.[target] ?? []).map((event) => event.text ?? "").join("").trim();

const effects = (beat: Instructions | undefined) => [
  (beat?.image?.["illustration"] ?? []).flatMap((entry) => entry.assets ?? []),
  (beat?.audio?.["music"] ?? []).map((entry) => entry.control),
];

const controlsByTarget = (beat: Instructions | undefined) => {
  const controls = (events: Record<string, { control?: string; assets?: string[] }[]> = {}) =>
    Object.fromEntries(
      Object.entries(events)
        .filter(([target]) => target !== "typewriter")
        .map(([target, list]) => [
          target,
          list.map((entry) => [entry.control, ...(entry.assets ?? [])].join(" ")),
        ]),
    );
  return { image: controls(beat?.image), audio: controls(beat?.audio) };
};

async function play(body: string, count: number) {
  const harness = createHarness(`${DEFINITIONS}\n\nscene start\n${body}\nend\n`);
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  return Array.from({ length: count }, () => harness.nextBeat());
}

describe("a speaker after leading directives is named without them, and the line runs them once (#3148)", () => {
  test.each([
    ["a same-line break", `  ${CUE}: First. > Second. >`, ["First.", "Second."]],
    ["a block cue", `  ${CUE}:\n    First. >\n    Second. >`, ["First.", "Second."]],
    ["a break on a continuation", `  ${CUE}: First. ..\n  .. again > Second. >`, ["First. again", "Second."]],
    ["a carry across a pause", `  ${CUE}: First. .. >\n  .. again. >`, ["First.", "First. again."]],
  ])("%s keeps ADA and runs the cue's directives once", async (_label, body, dialogue) => {
    const beats = await play(body, 2);
    expect(beats.map((beat) => readText(beat, "dialogue"))).toEqual(dialogue);
    expect(beats.map((beat) => beat?.speaker)).toEqual([
      { name: "ADA", parenthetical: "", character: "ada" },
      { name: "ADA", parenthetical: "", character: "ada" },
    ]);
    expect(beats.map((beat) => beat?.variant)).toEqual(["angry", "angry"]);
    expect(beats.map(effects)).toEqual([[["picture"], ["stop"]], [[], []]]);
  });

  test("a carried box keeps the shown name when the next line repeats the speaker with fresh directives", async () => {
    const beats = await play(
      `  [[show illustration picture]] ADA: First. .. >\n  [[show illustration picture]] ADA: .. again. >`,
      2,
    );
    expect(beats.map((beat) => readText(beat, "dialogue"))).toEqual(["First.", "First. again."]);
    expect(beats[1]?.extended?.["character_name"]).toBeGreaterThan(0);
    expect(beats.map(effects)).toEqual([[["picture"], []], [["picture"], []]]);
  });

  test("a directive ending in a backslash before its closer shows the name the speaker is read from", async () => {
    const [beat] = await play(`  [[show illustration picture # x\\]]] ADA: Hello. >`, 1);
    expect(readText(beat, "character_name")).toBe("] ADA");
    expect(beat?.speaker?.name).toBe("] ADA");
    expect(effects(beat)).toEqual([["picture"], []]);
  });

  test("a directive in the body does not close an unclosed bracket in the cue", async () => {
    const [beat] = await play(`  RADIO[[ as ada: Incoming. [[show illustration picture]] >`, 1);
    expect(beat?.speaker).toEqual({ name: "RADIO[[", parenthetical: "", character: "ada" });
    expect(readText(beat, "dialogue")).toBe("Incoming.");
    expect(effects(beat)).toEqual([["picture"], []]);
  });

  test("jumping to a continuation's later beat does not run the earlier cue's directives", async () => {
    const later = "  .. again > Later. >";
    const source = `${DEFINITIONS}\n\nscene start\n  ${CUE}: First ..\n${later}\nend\n`;
    const harness = createHarness(source);
    await harness.ready;
    expect(harness.errors).toEqual([]);
    const address = harness.game.locator.addressAt(
      "inmemory:///main.sd",
      source.split("\n").indexOf(later),
      { beat: "last" },
    );
    expect(address).toBeDefined();
    harness.game.module.interpreter.clearQueuedBeats();
    harness.jumpTo(address!);
    const resumed = harness.nextBeat();
    expect(readText(resumed, "dialogue")).toBe("Later.");
    expect(resumed?.speaker?.character).toBe("ada");
    expect(effects(resumed)).toEqual([[], []]);
  });

  test("two cues with directives each run their own", async () => {
    const beats = await play(`  ${CUE}: First. >\n  ${CUE}: Second. >`, 2);
    expect(beats.map((beat) => readText(beat, "dialogue"))).toEqual(["First.", "Second."]);
    expect(beats.map(effects)).toEqual([[["picture"], ["stop"]], [["picture"], ["stop"]]]);
  });

  test("a speaker given only by `as` after a directive keeps its character on every beat", async () => {
    const beats = await play(`  [[show illustration picture]] as ada: First. > Second. >`, 2);
    expect(beats.map((beat) => beat?.speaker?.character)).toEqual(["ada", "ada"]);
    expect(beats.map(effects)).toEqual([[["picture"], []], [[], []]]);
  });

  test("a cue with no directives continues as before", async () => {
    const beats = await play(`  ADA [angry]: First. .. >\n  .. again. >`, 2);
    expect(beats.map((beat) => beat?.speaker)).toEqual([
      { name: "ADA", parenthetical: "", character: "ada" },
      { name: "ADA", parenthetical: "", character: "ada" },
    ]);
  });
});

const illustrationSequence = (beat: Instructions | undefined) =>
  (beat?.image?.["illustration"] ?? []).map((entry) =>
    [entry.control, ...(entry.assets ?? [])].join(" "),
  );

describe("each line's leading cue directives run on the beat that line owns (#3179)", () => {
  test("a joined explicit cue runs the second line's directives", async () => {
    const [beat] = await play(`  ADA: First ..\n  [[show illustration picture]] ADA: .. again. >`, 1);
    expect(readText(beat, "dialogue")).toBe("First again.");
    expect(beat?.speaker?.character).toBe("ada");
    expect(effects(beat)).toEqual([["picture"], []]);
  });

  test("a joined explicit cue runs the directives of both lines once each", async () => {
    const [beat] = await play(
      `  ((stop music)) ADA: First ..\n  [[show illustration picture]] ADA: .. again. >`,
      1,
    );
    expect(readText(beat, "dialogue")).toBe("First again.");
    expect(effects(beat)).toEqual([["picture"], ["stop"]]);
  });

  test("a joined line's leading directives run after the earlier line's body directives", async () => {
    const [beat] = await play(
      `  ADA: First [[hide illustration]] ..\n  [[show illustration picture]] ADA: .. again. >`,
      1,
    );
    expect(readText(beat, "dialogue")).toBe("First again.");
    expect(illustrationSequence(beat)).toEqual(["hide", "show picture"]);
  });

  test("a joined line after an implicit continuation runs its own directives once", async () => {
    const [beat] = await play(
      `  ADA: One ..\n  .. two ..\n  [[show illustration picture]] ADA: .. three. >`,
      1,
    );
    expect(readText(beat, "dialogue")).toBe("One two three.");
    expect(illustrationSequence(beat)).toEqual(["show picture"]);
  });

  test("an unclosed bracket in an earlier line's interpolated text keeps its text and the joined cue's directive", async () => {
    const [shown] = await play(
      `  ADA: First {"[[unfinished"} ..\n  [[show illustration picture]] ADA: .. again. >`,
      1,
    );
    expect(readText(shown, "dialogue")).toBe("First [[unfinished again.");
    expect(effects(shown)).toEqual([["picture"], []]);
    const [played] = await play(
      `  ADA: First {"((unfinished"} ..\n  ((stop music)) ADA: .. again. >`,
      1,
    );
    expect(readText(played, "dialogue")).toBe("First ((unfinished again.");
    expect(effects(played)).toEqual([[], ["stop"]]);
    const [written] = await play(
      `  ADA: First {"[[unfinished"} [[show illustration picture]] again. >`,
      1,
    );
    expect(readText(written, "dialogue")).toBe("First [[unfinished again.");
    expect(effects(written)).toEqual([["picture"], []]);
  });

  test("a cue whose body is a conditional with no matching branch runs its directives", async () => {
    const beats = await play(
      `  [[show illustration picture]] ADA: {if false then "unused"}\n  ADA: Next. >`,
      1,
    );
    expect(readText(beats[0], "dialogue")).toBe("Next.");
    expect(effects(beats[0])).toEqual([["picture"], []]);
  });

  test("a cue whose body is a conditional with a matching branch shows it and runs its directives", async () => {
    const beats = await play(
      `  [[show illustration picture]] ADA: {if true then "used"}\n  ADA: Next. >`,
      2,
    );
    expect(beats.map((beat) => readText(beat, "dialogue"))).toEqual(["used", "Next."]);
    expect(beats.map(effects)).toEqual([[["picture"], []], [[], []]]);
  });

  test("a joined cue's directives leave the dialogue's typewriter voice unchanged", async () => {
    const [plain] = await play(`  ADA: One ..\n  .. two ..\n  ADA: .. three? >`, 1);
    const [directed] = await play(
      `  ADA: One ..\n  .. two ..\n  [[show illustration picture]] ((stop music)) ADA: .. three? >`,
      1,
    );
    expect(effects(directed)).toEqual([["picture"], ["stop"]]);
    expect(directed?.audio?.["typewriter"]).toEqual(plain?.audio?.["typewriter"]);
  });

  test("a joined cue's directives after an earlier body directive keep their own targets and the voice", async () => {
    const [plain] = await play(`  ADA: First [[hide illustration]] ..\n  ADA: .. again. >`, 1);
    const [directed] = await play(
      `  ADA: First [[hide illustration]] ..\n  [[show backdrop picture]] ((stop music)) ADA: .. again. >`,
      1,
    );
    expect(controlsByTarget(directed)).toEqual({
      image: { illustration: ["hide"], backdrop: ["show picture"] },
      audio: { music: ["stop"] },
    });
    expect(directed?.audio?.["typewriter"]).toEqual(plain?.audio?.["typewriter"]);
  });

  test("a body directive after a joined cue keeps its own phrasing", async () => {
    const [plain] = await play(`  ADA: One ..\n  ADA: .. [[hide illustration]] two? >`, 1);
    const [directed] = await play(
      `  ADA: One ..\n  [[show backdrop picture]] ADA: .. [[hide illustration]] two? >`,
      1,
    );
    expect(controlsByTarget(directed).image).toEqual({
      backdrop: ["show picture"],
      illustration: ["hide"],
    });
    expect(directed?.audio?.["typewriter"]).toEqual(plain?.audio?.["typewriter"]);
  });

  test("interpolated text keeps private-use and noncharacter code points beside a joined cue", async () => {
    for (const glyph of ["", "﷐"]) {
      const [beat] = await play(
        `  ADA: {"A${glyph}B"} ..\n  [[show backdrop picture]] ADA: .. C. >`,
        1,
      );
      expect(readText(beat, "dialogue")).toBe(`A${glyph}B C.`);
      expect(controlsByTarget(beat).image).toEqual({ backdrop: ["show picture"] });
    }
  });

  test("several cues joined in one beat run their directives in line order at their own joins", async () => {
    const [plain] = await play(`  ADA: One ..\n  ADA: .. two ..\n  ADA: .. three. >`, 1);
    const [directed] = await play(
      `  ADA: One ..\n  [[show backdrop picture]] ADA: .. two ..\n  [[hide backdrop]] ((stop music)) ADA: .. three. >`,
      1,
    );
    expect(readText(directed, "dialogue")).toBe("One two three.");
    expect(controlsByTarget(directed)).toEqual({
      image: { backdrop: ["show picture", "hide"] },
      audio: { music: ["stop"] },
    });
    const [shown, hidden] = directed?.image?.["backdrop"] ?? [];
    expect(shown?.after ?? 0).toBeGreaterThan(0);
    expect(hidden?.after ?? 0).toBeGreaterThan(shown?.after ?? 0);
    expect(directed?.audio?.["music"]?.[0]?.after).toBe(hidden?.after);
    expect(directed?.audio?.["typewriter"]).toEqual(plain?.audio?.["typewriter"]);
  });

  test("a joined cue after a targeted body directive on the same layer runs after it", async () => {
    const [beat] = await play(
      `  ADA: First [[show illustration picture]] ..\n  [[hide illustration]] ADA: .. again. >`,
      1,
    );
    expect(readText(beat, "dialogue")).toBe("First again.");
    expect(controlsByTarget(beat).image).toEqual({ illustration: ["show picture", "hide"] });
  });

  test("a joined cue's directive runs before a later body directive on the same layer", async () => {
    const [beat] = await play(
      `  ADA: First ..\n  [[show backdrop picture]] ADA: .. again [[hide backdrop]] now. >`,
      1,
    );
    expect(readText(beat, "dialogue")).toBe("First again now.");
    expect(controlsByTarget(beat).image).toEqual({ backdrop: ["show picture", "hide"] });
    const [shown, hidden] = beat?.image?.["backdrop"] ?? [];
    expect(hidden?.after ?? 0).toBeGreaterThan(shown?.after ?? 0);
  });

  test("a joined cue's directive runs before a body directive written right after it", async () => {
    const [beat] = await play(
      `  ADA: First ..\n  [[show backdrop picture]] ADA: .. [[hide backdrop]] again. >`,
      1,
    );
    expect(controlsByTarget(beat).image).toEqual({ backdrop: ["show picture", "hide"] });
  });

  test("a wait at the start of a joined line does not delay the cue's directives", async () => {
    const [plain] = await play(
      `  ADA: First ..\n  [[show backdrop picture]] ADA: .. again. >`,
      1,
    );
    const [waiting] = await play(
      `  ADA: First ..\n  [[show backdrop picture]] ADA: .. <wait=1>again. >`,
      1,
    );
    expect(plain?.image?.["backdrop"]?.[0]?.after ?? 0).toBeGreaterThan(0);
    expect(waiting?.image?.["backdrop"]?.[0]?.after).toBe(plain?.image?.["backdrop"]?.[0]?.after);
  });

  test("a joined named hide goes after an earlier body portrait in the cast order", async () => {
    const harness = await playWithAssets(
      `  ADA: [[hide backdrop]] First [[ada@happy]] ..\n  [[hide ada]] ADA: .. again [[hide backdrop]] now. >`,
    );
    const beat = harness.nextBeat()!;
    expect(beat.imageOrder).toEqual(["backdrop", "portrait", "ada", "backdrop"]);
    harness.game.module.ui.casts.record(beat);
    expect(portraitShown(harness)).toBe(false);
  });

  test("a joined navigation runs before one written later in the line's body", async () => {
    const harness = await playMenu(
      `  ADA: First ..\n  [[navigate menu to title]] ADA: .. [[navigate menu to settings]] again. >`,
    );
    const beat = harness.nextBeat()!;
    const events = Object.values(beat.layout ?? {}).flat();
    expect(events.map((event) => event.name)).toEqual(["title", "settings"]);
    expect(harness.game.module.ui.openedLayoutsAfter(events)).toEqual(["main", "settings"]);
  });

  test("a voice clip in a joined cue or a leading cue plays as the speaker's recorded speech", async () => {
    for (const body of [
      `  ADA: First ..\n  ADA: .. ((play voice narration)) again. >`,
      `  ADA: First ..\n  ((play voice narration)) ADA: .. again. >`,
      `  ((play voice narration)) ADA: First again. >`,
    ]) {
      const beat = (await playMenu(body)).nextBeat();
      expect(beat?.audio?.["voice"]?.[0]?.assets).toEqual(["narration"]);
      expect(beat?.speech?.voiced).toBe(true);
    }
  });

  test("a joined cutscene plays before one written later in the line's body", async () => {
    const harness = await playWithAssets(
      `  ADA: First ..\n  [[play intro]] ADA: .. again [[play outro]] now. >`,
    );
    const names: string[] = [];
    for (let beat = harness.nextBeat(); beat; beat = harness.nextBeat()) {
      names.push(...(beat.cutscene ?? []).map((entry) => entry.name));
    }
    expect(names).toEqual(["intro", "outro"]);
  });

  test("a joined cue's directive goes after earlier body directives on its layer whatever their delays", async () => {
    const [beat] = await play(
      `  ADA: First [[hide backdrop after 3s]] and [[show backdrop picture after 0s]] more ..\n  [[hide backdrop]] ADA: .. again. >`,
      1,
    );
    expect(controlsByTarget(beat).image).toEqual({ backdrop: ["hide", "show picture", "hide"] });
  });

  test("a joined cue's portrait goes before a later named hide in the cast order", async () => {
    const harness = await playWithAssets(
      `  ADA: First ..\n  [[ada@happy]] ADA: .. again [[hide ada]] now. >`,
    );
    const beat = harness.nextBeat();
    expect(readText(beat, "dialogue")).toBe("First again now.");
    expect(beat?.imageOrder).toEqual(["portrait", "ada"]);
    harness.game.module.ui.casts.record(beat!);
    expect(portraitShown(harness)).toBe(false);
  });

  test("a cue whose body only diverts runs its directives", async () => {
    const [beat] = await play(`  [[show illustration picture]] ADA: -> DONE`, 1);
    expect(effects(beat)).toEqual([["picture"], []]);
  });

  test("a routed cue after an earlier untargeted table runs its directives after that table's", async () => {
    const [beat] = await play(
      `  & display({ text = "[[hide illustration]] First ", glue = true })\n  [[show illustration picture]] ADA: .. again. >`,
      1,
    );
    expect(readText(beat, "dialogue")).toBe("First again.");
    expect(illustrationSequence(beat)).toEqual(["hide", "show picture"]);
  });

  test("a text-free cue notices its picture as often as a spoken cue", async () => {
    const notices = async (body: string) => {
      const harness = createHarness(`${DEFINITIONS}\n\nscene start\n${body}\nend\n`);
      await harness.ready;
      expect(harness.errors).toEqual([]);
      const assets = harness.game.module.assets;
      const notice = assets.notice.bind(assets);
      let count = 0;
      assets.notice = (kind, names) => {
        if (names.includes("picture")) count += 1;
        notice(kind, names);
      };
      harness.jumpToFlow("start");
      harness.nextBeat();
      return count;
    };
    const spoken = await notices(`  [[show illustration picture]] ADA: Hello. >`);
    expect(spoken).toBeGreaterThan(0);
    expect(await notices(`  [[show illustration picture]] ADA: ((stop music))`)).toBe(spoken);
  });

  test("a cue whose body has no text runs its directives beside the body's", async () => {
    const [beat] = await play(`  [[show illustration picture]] ADA: ((stop music))`, 1);
    expect(effects(beat)).toEqual([["picture"], ["stop"]]);
  });

  test("a line after an action carry runs its own cue's directives", async () => {
    const beats = await play(`  Hold on .. >\n  [[show illustration picture]] ADA: .. tight.`, 2);
    expect(beats.map(effects)).toEqual([[[], []], [["picture"], []]]);
  });
});
