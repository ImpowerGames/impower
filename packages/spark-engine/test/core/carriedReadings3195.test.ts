import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import type { Game } from "../../src/game/core/classes/Game";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { InterpreterModule } from "../../src/game/modules/interpreter/classes/InterpreterModule";
import { preludeContext } from "../harness/compilePrelude";
import { createHarness, flushMicrotasks } from "../ui/harness/uiTestHarness";

const PRELUDE = preludeContext() as Record<string, any>;

const TARGET = "textbox";

const createModule = () => {
  const game = {
    context: {
      ...PRELUDE,
      system: {},
      character: {},
      typewriter: { ...PRELUDE["typewriter"], $default: { ...PRELUDE["typewriter"]?.$default, letter_pause: 0.05 } },
      config: {
        ...PRELUDE["config"],
        interpreter: { ...PRELUDE["config"]["interpreter"], directives: {} },
      },
    },
  } as unknown as Game;
  const module = new InterpreterModule(game);
  module.setup();
  return module;
};

const shown = (instructions: Instructions, target = TARGET) =>
  (instructions.text?.[target] ?? []).map((event) => event.text).join("");

const played = (instructions: Instructions) => ({
  image: Object.values(instructions.image ?? {}).flat().map((event) => event.assets),
  audio: Object.entries(instructions.audio ?? {})
    .filter(([channel]) => channel !== "typewriter")
    .flatMap(([, events]) => events.map((event) => event.assets)),
});

const SCAN_OPEN = "";
const SCAN_CLOSE = "";

describe("the player reads a directive written in the script only from the compiler's carried reading (#3195)", () => {
  test.each([
    ["an image directive", "Look [[img]] here."],
    ["an audio directive", "Hear ((sfx)) here."],
  ])("%s written in script text outside an inserted value is text", (_label, text) => {
    const module = createModule();
    const instructions = module.parse(text, TARGET);
    expect(shown(instructions)).toBe(text);
    expect(played(instructions)).toEqual({ image: [], audio: [] });
  });

  test.each([
    ["an image directive", `Look ${SCAN_OPEN}[[img]]${SCAN_CLOSE} here.`, { image: [["img"]], audio: [] }],
    ["an audio directive", `Hear ${SCAN_OPEN}((sfx))${SCAN_CLOSE} here.`, { image: [], audio: [["sfx"]] }],
  ])("%s inside an inserted value still plays", (_label, text, expected) => {
    const module = createModule();
    const instructions = module.parse(text, TARGET);
    expect(played(instructions)).toEqual(expected);
  });

  test("the bracket scan runs only on an inserted value", () => {
    const module = createModule() as any;
    const scan = vi.spyOn(module, "scannedDirectiveChunk");
    module.parse("Look [[img]] here.", TARGET);
    expect(scan).not.toHaveBeenCalled();
    module.parse(`Look ${SCAN_OPEN}[[img]]${SCAN_CLOSE} here.`, TARGET);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  test("the player takes no cue reader: the cue's parts come from the table", () => {
    const source = readFileSync(
      new URL("../../src/game/modules/interpreter/classes/InterpreterModule.ts", import.meta.url),
      "utf8",
    );
    expect(source).not.toMatch(/\breadCue\b/);
  });
});

const DEFS = [
  "define mia as character with",
  '  name = "MIA"',
  "end",
  "define hart as character with",
  '  name = "MIA HART"',
  "end",
  "",
  'store t = {"talk"}',
  'store v = "[[show portrait mia with shake]]"',
  'store a = "((play music theme))"',
  'store u = "[[show portrait mia"',
  "",
];

const beatsOf = async (lines: string[]): Promise<Instructions[]> => {
  const harness = createHarness([...DEFS, "scene start", ...lines, "  done", "end", ""].join("\n"));
  await harness.ready;
  harness.jumpToFlow("start");
  await flushMicrotasks(10);
  const beats: Instructions[] = [];
  for (let beat = harness.nextBeat(); beat; beat = harness.nextBeat()) {
    beats.push(beat);
    if (beat.text) break;
  }
  return beats;
};

const images = (beats: Instructions[]) =>
  beats.flatMap((beat) =>
    Object.entries(beat.image ?? {}).flatMap(([layer, events]) =>
      events.map((event) => ({
        layer,
        control: event.control,
        assets: event.assets,
        ...(event.morph ? { morph: event.morph } : {}),
        ...(event.with ? { with: event.with.map((entry) => entry.name) } : {}),
      })),
    ),
  );

const sounds = (beats: Instructions[]) =>
  beats.flatMap((beat) =>
    Object.entries(beat.audio ?? {})
      .filter(([channel]) => channel !== "typewriter")
      .flatMap(([channel, events]) =>
      events.map((event) => ({ channel, control: event.control, assets: event.assets })),
    ),
  );

describe("a directive and an inserted value inside each other play as they did (#3195)", () => {
  test("an inserted value written inside a script directive is part of the directive's words", async () => {
    const beats = await beatsOf(["  [[mia {t[1]} morph talk]]", "  Hi."]);
    expect(images(beats)).toEqual([{ layer: "portrait", control: "show", assets: ["mia", "{t[1]}"], morph: "talk" }]);
  });

  test("an image directive held by an inserted value plays", async () => {
    const beats = await beatsOf(["  {v} Hi."]);
    expect(images(beats)).toEqual([{ layer: "portrait", control: "show", assets: ["mia"], with: ["shake"] }]);
  });

  test("an audio directive held by an inserted value plays", async () => {
    const beats = await beatsOf(["  {a} Hi."]);
    expect(sounds(beats)).toEqual([{ channel: "music", control: "play", assets: ["theme"] }]);
  });
});

const textBeatsOf = async (lines: string[]): Promise<{ errors: unknown[]; beats: Instructions[] }> => {
  const harness = createHarness([...DEFS, "scene start", ...lines, "  done", "end", ""].join("\n"));
  await harness.ready;
  harness.jumpToFlow("start");
  await flushMicrotasks(10);
  const beats: Instructions[] = [];
  for (let beat = harness.nextBeat(), count = 0; beat && count < 20; beat = harness.nextBeat(), count++) {
    if (beat.text) beats.push(beat);
  }
  return { errors: harness.errors, beats };
};

describe("a directive in a cue name plays on the beat that writes it (#3195)", () => {
  test("a later beat of the same cue shows the name and does not play its directive again", async () => {
    const { beats } = await textBeatsOf(["  MIA [[show portrait mia]]: First. > Second. >"]);
    expect(beats.map((beat) => images([beat]).map((image) => image.assets))).toEqual([[["mia"]], []]);
    expect(beats.map((beat) => beat.speaker?.name)).toEqual(["MIA", "MIA"]);
  });

  test.each([["MIA[[show portrait mia]]"], ["MIA [[show portrait mia]]"]])(
    "`%s` names the same character on every beat",
    async (cue) => {
      const { errors, beats } = await textBeatsOf([`  ${cue}: First. > Second. >`]);
      expect(errors).toEqual([]);
      expect(beats.map((beat) => [beat.speaker?.name, beat.speaker?.character])).toEqual([
        ["MIA", "mia"],
        ["MIA", "mia"],
      ]);
    },
  );
});

describe("a continued box does not play the parenthetical it carries on (#3195)", () => {
  test.each([
    ["a line with its own cue", ["  MIA ([[show portrait mia]] whispering): First. .. >", "  MIA: .. Second. >"]],
    ["a line with no cue", ["  MIA ([[show portrait mia]] whispering): First. .. >", "  .. Second. >"]],
    [
      "a display table's parenthetical",
      [
        '  & display({ target = "dialogue", cue = { name = "MIA", parenthetical = "([[show portrait mia]] whispering)" }, text = "First.", pause = true, extend = true })',
        "  .. Second. >",
      ],
    ],
  ])("%s plays it on the first beat only", async (_label, lines) => {
    const { errors, beats } = await textBeatsOf(lines);
    expect(errors).toEqual([]);
    expect(beats.map((beat) => images([beat]).map((image) => image.assets))).toEqual([[["mia"]], []]);
  });

  test("it shows the cue it carries on as the box showed it, as it does the body, and parses it once", async () => {
    const parse = vi.spyOn(InterpreterModule.prototype, "parse");
    try {
      const { errors, beats } = await textBeatsOf([
        "  MIA [[show portrait mia]] (very [[show portrait first]] softly): First. .. >",
        "  .. Second. >",
      ]);
      expect(errors).toEqual([]);
      expect(beats.map(portraits)).toEqual([["first", "mia"], []]);
      expect(beats.map((beat) => beat.speaker?.name)).toEqual(["MIA", "MIA"]);
      expect(cueParentheticals(beats)).toEqual(["(very softly)", "(very softly)"]);
      const cueParses = parse.mock.calls.filter(([, target]) =>
        ["character_name", "character_parenthetical"].includes(target),
      );
      expect(cueParses.map(([, target]) => target)).toEqual(["character_name", "character_parenthetical"]);
    } finally {
      parse.mockRestore();
    }
  });
});

describe("a directive in the cue's parenthetical plays on the beat that writes it (#3195)", () => {
  test("a later beat of the same cue does not play it again", async () => {
    const { beats } = await textBeatsOf(["  MIA ([[show portrait mia]] whispering): First. > Second. >"]);
    expect(beats.map((beat) => images([beat]).map((image) => image.assets))).toEqual([[["mia"]], []]);
  });
});

describe("an unclosed directive in an inserted value ends with the value (#3195)", () => {
  test("it does not take a closer the script wrote after the value", async () => {
    const { errors, beats } = await textBeatsOf(["  Read {u} now. ]] Done."]);
    expect(errors).toEqual([]);
    expect(images(beats)).toEqual([]);
    const shown = beats.map((beat) => Object.values(beat.text ?? {}).flat().map((event) => event.text).join(""));
    expect(shown.join("")).toContain("now. ]] Done.");
  });
});

describe("a parenthetical line written in the script plays centred (#3195)", () => {
  test("it plays centred, as on main", async () => {
    const { errors, beats } = await textBeatsOf(["  MIA:", "    (softly)", "    A spoken line."]);
    expect(errors).toEqual([]);
    const centred = beats
      .flatMap((beat) => Object.values(beat.text ?? {}).flat())
      .filter((event) => event.style?.["text_align"] === "center")
      .map((event) => event.text)
      .join("");
    expect(centred).toContain("(softly)");
  });
});

describe("a script's own display table names its speaker (#3195)", () => {
  test.each([
    ["a `character` string", `  & display({ target = "dialogue", character = "MIA", text = "Hello." })`],
    ["a `cue` table", `  & display({ target = "dialogue", cue = { name = "MIA" }, text = "Hello." })`],
  ])("%s shows the speaker", async (_label, line) => {
    const { errors, beats } = await textBeatsOf([line]);
    expect(errors).toEqual([]);
    expect(beats.map((beat) => beat.speaker?.name)).toEqual(["MIA"]);
  });
});

describe("a script's own cue table names its defined speaker (#3195)", () => {
  test("its `speaker` resolves the character as written", async () => {
    const { errors, beats } = await textBeatsOf([
      `  & display({ target = "dialogue", cue = { name = "Stranger", speaker = "mia", variant = "left" }, text = "Hello." })`,
    ]);
    expect(errors).toEqual([]);
    expect(beats.map((beat) => [beat.speaker?.name, beat.speaker?.character, beat.variant])).toEqual([
      ["Stranger", "mia", "left"],
    ]);
  });
});

const portraits = (beat: Instructions) =>
  images([beat])
    .flatMap((image) => image.assets ?? [])
    .sort();

const cueParentheticals = (beats: Instructions[]) =>
  beats.map((beat) => beat.text?.["character_parenthetical"]?.map((event) => event.text).join(""));

describe("a cue shows and plays the same on every beat of its line (#3195)", () => {
  test.each([["  hart[[show portrait first]]: First. > Second. >"], ["  MIA [[show portrait first]] HART: First. > Second. >"]])(
    "`%s` shows the defined name on every beat",
    async (line) => {
      const { errors, beats } = await textBeatsOf([line]);
      expect(errors).toEqual([]);
      expect(beats.map(portraits)).toEqual([["first"], []]);
      expect(beats.map((beat) => [beat.speaker?.name, beat.speaker?.character])).toEqual([
        ["MIA HART", "hart"],
        ["MIA HART", "hart"],
      ]);
    },
  );

  test("a parenthetical with a directive inside shows the same words on every beat", async () => {
    const { errors, beats } = await textBeatsOf(["  MIA HART (very [[show portrait first]] softly): First. > Second. >"]);
    expect(errors).toEqual([]);
    expect(beats.map(portraits)).toEqual([["first"], []]);
    expect(cueParentheticals(beats)).toEqual(["(very softly)", "(very softly)"]);
  });

  test("a cue with no name plays the directive in its parenthetical", async () => {
    const { errors, beats } = await textBeatsOf([
      "  [[show portrait first]] ([[show portrait second]] softly): First. > Second. >",
    ]);
    expect(errors).toEqual([]);
    expect(beats.map(portraits)).toEqual([["first", "second"], []]);
  });

  test("a cue with no name keeps its parenthetical on every beat", async () => {
    const { errors, beats } = await textBeatsOf(["  [[show portrait first]] (softly): First. > Second. >"]);
    expect(errors).toEqual([]);
    expect(beats.map(portraits)).toEqual([["first"], []]);
    expect(cueParentheticals(beats)).toEqual(["(softly)", "(softly)"]);
  });

  test("a directive after the name keeps the nameplate when the same speaker continues the box", async () => {
    const { errors, beats } = await textBeatsOf([
      "  STRANGER [[show portrait first]]: First. .. >",
      "  STRANGER: .. Second. >",
    ]);
    expect(errors).toEqual([]);
    expect(beats.map(portraits)).toEqual([["first"], []]);
    expect(beats[1]?.extended).toHaveProperty("character_name");
  });

  test("a parenthetical lifted from a continued box's body shows and keeps the words it plays", async () => {
    const { errors, beats } = await textBeatsOf([
      "  MIA:",
      "    Quiet .. >",
      "    .. ([[show portrait first]] louder)",
      "    still .. >",
      "  MIA (louder): .. done.",
    ]);
    expect(errors).toEqual([]);
    expect(beats.flatMap(portraits)).toEqual(["first"]);
    expect(beats.slice(-2).map((beat) => beat.speaker?.parenthetical)).toEqual(["(louder)", "(louder)"]);
    expect(beats.at(-1)?.extended).toHaveProperty("character_parenthetical");
  });

  test("a script's own cue table carries no played copy: its directives are written where they stand", async () => {
    const { errors, beats } = await textBeatsOf([
      '  & display({ target = "dialogue", cue = { name = "STRANGER", name_played = "STRANGER [[show portrait first]]" }, text = "Hello." })',
      '  & display({ target = "dialogue", cue = { name = "STRANGER [[show portrait second]]" }, text = "Again." })',
    ]);
    expect(errors).toEqual([]);
    expect(beats.map(portraits)).toEqual([[], ["second"]]);
    expect(shown(beats[0]!, "character_name")).toBe("STRANGER");
  });

  test("a glued line's later beats show a script cue table's name and parenthetical without playing them again", async () => {
    const { errors, beats } = await textBeatsOf([
      '  & display({ target = "dialogue", cue = { name = "MIA [[show portrait first]]", parenthetical = "([[show portrait second]] whispering)" }, text = "First.", glue = true })',
      "  .. Second. > Third. >",
    ]);
    expect(errors).toEqual([]);
    expect(beats.map(portraits)).toEqual([["first", "second"], []]);
    expect(shown(beats[1]!, "character_name")).toBe(shown(beats[0]!, "character_name"));
    expect(cueParentheticals(beats)).toEqual(["(whispering)", "(whispering)"]);
  });

  test.each([["  MIA [[show portrait first]] HART: First. >"], ["  MIA HART [[show portrait first]]: First. >"]])(
    "`%s` plays its directive where it stands in a typed name",
    async (line) => {
      const harness = createHarness(
        [...DEFS, "define character_name as typewriter with", "  letter_pause = 0.05", "end", "", "scene start", line, "  done", "end", ""].join("\n"),
      );
      await harness.ready;
      harness.jumpToFlow("start");
      await flushMicrotasks(10);
      let beat = harness.nextBeat();
      while (beat && !beat.text) beat = harness.nextBeat();
      expect(harness.errors).toEqual([]);
      const portrait = Object.values(beat?.image ?? {}).flat().find((event) => event.assets?.includes("first"));
      expect(portrait?.after ?? 0).toBeGreaterThan(0);
      expect(beat?.speaker?.character).toBe("hart");
    },
  );

  test("a continued box with only leading directives does not replay the name it carries on", async () => {
    const { errors, beats } = await textBeatsOf([
      '  & display({ target = "dialogue", cue = { name = "MIA HART [[show portrait first]]" }, text = "First.", pause = true, extend = true })',
      '  & display({ target = "dialogue", cue = { directives = "[[show portrait second]]" }, text = "Second.", pause = true, continues = true })',
    ]);
    expect(errors).toEqual([]);
    expect(beats.map(portraits)).toEqual([["first"], ["second"]]);
  });
});

describe("a code character written in a script is dropped, not read as a carried reading (#3195)", () => {
  test("a directive marker followed by a code character that does not spell a carried reading compiles and plays", async () => {
    const { errors, beats } = await textBeatsOf(["  Before  after."]);
    expect(errors).toEqual([]);
    expect(
      beats.map((beat) =>
        Object.values(beat.text ?? {})
          .flat()
          .map((event) => event.text)
          .join("")
          .replace(/\s+/g, " "),
      ),
    ).toEqual(["Before after."]);
  });

  test("a lone directive marker compiles and plays the line without it", async () => {
    const { errors, beats } = await textBeatsOf(["  Glyph  here."]);
    expect(errors).toEqual([]);
    expect(beats.map((beat) => Object.values(beat.text ?? {}).flat().map((event) => event.text).join(""))).toEqual([
      "Glyph  here.",
    ]);
  });
});
