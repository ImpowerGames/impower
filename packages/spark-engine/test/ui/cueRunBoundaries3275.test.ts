import { describe, expect, test, vi } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness } from "./harness/uiTestHarness";

const DEFINITIONS = `define ada as character with
  name = "ADA"
end

define ada_smith as character with
  name = "ADA SMITH"
end

define picture as image with
  src = "https://example.com/picture.png"
end

store mood = "softly"

layout main {
  illustration { image }
  character_name #clear { text }
  character_parenthetical #clear { text }
  dialogue #clear { text }
  action #clear { text }
}`;

const text = (beat: Instructions | undefined, target: string) =>
  (beat?.text?.[target] ?? []).map((event) => event.text ?? "").join("");

const images = (beat: Instructions | undefined) =>
  (beat?.image?.["illustration"] ?? []).flatMap((event) => event.assets ?? []);

async function play(body: string, count: number, definitions = DEFINITIONS) {
  const harness = createHarness(`${definitions}\n\n${body}`);
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  return Array.from({ length: count }, () => harness.nextBeat());
}

type Runs = readonly { kind: string; text?: string }[];

const withoutClosingLineBreak = (runs: Runs): Runs => {
  const last = runs.at(-1);
  if (last?.kind !== "text" || !last.text?.endsWith("\n")) return runs;
  const rest = last.text.slice(0, -1);
  return rest ? [...runs.slice(0, -1), { kind: "text", text: rest }] : runs.slice(0, -1);
};

async function playCarried(body: string, count: number) {
  const harness = createHarness(`${DEFINITIONS}\n\n${body}`);
  await harness.ready;
  expect(harness.errors).toEqual([]);
  const interpreter: any = harness.game.module.interpreter;
  const parse = interpreter.parse.bind(interpreter);
  const carriedParses: { shown: Runs; content: Runs }[] = [];
  vi.spyOn(interpreter, "parse").mockImplementation((content: any, target: any, options: any) => {
    if (options?.shown) carriedParses.push({ shown: options.shown, content });
    return parse(content, target, options);
  });
  harness.jumpToFlow("start");
  const beats = Array.from({ length: count }, () => harness.nextBeat());
  return { beats, carriedParses };
}

describe("a cue's directive runs at its boundaries (I-3275)", () => {
  test("a line that inherits a cue across a divert does not play the cue's directives again", async () => {
    const beats = await play(
      `scene start\n  [[show illustration picture]] ADA: First. ..\n  -> cont\nend\n\nscene cont\n  .. again > Second. >\nend\n`,
      2,
    );
    expect(beats.map((beat) => text(beat, "dialogue"))).toEqual(["First. again", "Second."]);
    expect(beats.map(images)).toEqual([["picture"], []]);
  });

  test("a directive inside a name leaves one space between its words on every beat and the name resolves", async () => {
    const beats = await play(`scene start\n  ADA [[show illustration picture]] SMITH: First. > Second. >\nend\n`, 2);
    expect(beats.map((beat) => text(beat, "character_name"))).toEqual(["ADA SMITH", "ADA SMITH"]);
    expect(beats.map((beat) => beat?.speaker)).toEqual([
      { name: "ADA SMITH", parenthetical: "", character: "ada_smith" },
      { name: "ADA SMITH", parenthetical: "", character: "ada_smith" },
    ]);
    expect(beats.map(images)).toEqual([["picture"], []]);
  });

  test("a directive after a name leaves no space at the name's end", async () => {
    const beats = await play(`scene start\n  ADA [[show illustration picture]]: First. > Second. >\nend\n`, 2);
    expect(beats.map((beat) => text(beat, "character_name"))).toEqual(["ADA", "ADA"]);
    expect(beats.map((beat) => beat?.speaker)).toEqual([
      { name: "ADA", parenthetical: "", character: "ada" },
      { name: "ADA", parenthetical: "", character: "ada" },
    ]);
  });

  test("a cue of directives alone names no speaker", async () => {
    const beats = await play(`scene start\n  [[show illustration picture]]: First. > Second. >\nend\n`, 2);
    expect(beats.map((beat) => beat?.speaker)).toEqual([undefined, undefined]);
    expect(beats.map(images)).toEqual([["picture"], []]);
  });

  test("a cue of directives alone that carries on a box keeps the box's speaker and plays its own directive", async () => {
    const beats = await play(`scene start\n  ADA: First. .. >\n  [[show illustration picture]]: .. again. >\nend\n`, 2);
    expect(beats.map((beat) => text(beat, "dialogue"))).toEqual(["First.", "First. again."]);
    expect(beats.map((beat) => beat?.speaker)).toEqual([
      { name: "ADA", parenthetical: "", character: "ada" },
      { name: "ADA", parenthetical: "", character: "ada" },
    ]);
    expect(beats.map(images)).toEqual([[], ["picture"]]);
  });

  test("a parenthetical line written with a value is a parenthetical", async () => {
    const [beat] = await play(`scene start\n  ADA:\n    ({mood})\n    Hello.\nend\n`, 1);
    expect(text(beat, "dialogue")).toBe("(softly)Hello.");
    expect(beat?.text?.["dialogue"]?.[0]?.style?.["text-align"]).toBe("center");
  });

  test.each([
    ["a story-text value", "store louder = @`*louder*`", "({louder})", "(louder)", "louder"],
    ["a raw span", "", "(`a\\b`)", "(a\\b)", ""],
    ["a span", "", "(*louder*)", "(louder)", "louder"],
  ])("a parenthetical line written with %s keeps its runs when it carries on a box", async (_label, prelude, line, shown, strong) => {
    const beats = await play(`${prelude}\nscene start\n  ADA:\n    Quiet .. >\n    .. ${line}\n    now!\nend\n`, 2);
    expect(beats.map((beat) => text(beat, "dialogue"))).toEqual(["Quiet", "Quiet now!"]);
    expect(text(beats[1], "character_parenthetical")).toBe(shown);
    expect(
      (beats[1]?.text?.["character_parenthetical"] ?? [])
        .filter((event) => event.style?.["text-weight"] === "700")
        .map((event) => event.text ?? "")
        .join(""),
    ).toBe(strong);
  });

  test("a picked option's speaker cue shows the echo as that speaker's line", async () => {
    const harness = createHarness(
      `${DEFINITIONS}\n\nscene start\n  choose\n    * ADA: Pick the *lock*\n  end\n  done\nend\n`,
    );
    await harness.ready;
    expect(harness.errors).toEqual([]);
    harness.jumpToFlow("start");
    expect(harness.nextBeat()?.choices).toHaveLength(1);
    harness.game.story.ChooseChoiceIndex(0);
    await new Promise((resolve) => setImmediate(resolve));
    const echo = harness.nextBeat();
    expect(echo?.speaker).toEqual({ name: "ADA", parenthetical: "", character: "ada" });
    expect(text(echo, "character_name")).toBe("ADA");
    expect(text(echo, "dialogue")).toBe("Pick the lock");
    expect(
      (echo?.text?.["dialogue"] ?? [])
        .filter((event) => event.style?.["text-weight"] === "700")
        .map((event) => event.text ?? "")
        .join(""),
    ).toBe("lock");
  });

  test.each([
    ["a directive", "", "First. [[show illustration picture]].."],
    ["a directive and a space", "", "First. [[show illustration picture]] .."],
    ["a directive, a tag and a space", "", "First. [[show illustration picture]]<wait=0> .."],
    ["a directive and a tag holding a space", "", "First. [[show illustration picture]]<b> </b>.."],
    ["a raw span ending in a space", "", "First. `raw `.."],
    ["a raw span ending in a space, and a space", "", "First. `raw ` .."],
    ["a span and a space", "", "First. *bold* .."],
    ["a line break", "", "First. <br>.."],
    ["a glued line holding only a tag", "", "First. ..\n  .. <wait=0>.."],
    ["a glued line holding only an empty value", 'store empty = ""', "First. ..\n  .. {empty}.."],
    ["a story-text value ending in a directive and a space", "store shown = @`[[show illustration picture]] `", "First. {shown}.."],
    ["a written line break", "", "First.\\ .."],
    ["a space and a written line break", "", "First. \\ .."],
    ["a value holding a line break", 'store nl = "\\n"', "First.{nl}.."],
    ["a value holding two line breaks", 'store nl = "\\n\\n"', "First.{nl}.."],
    ["a value ending in a line break", 'store line = "First.\\n"', "{line}.."],
    ["a value ending in a line break, and a line break tag", 'store line = "First.\\n"', "{line}<br>.."],
    ["a value ending in a line break, and a tag", 'store line = "First.\\n"', "{line}<wait=0>.."],
  ])("a box carried on after %s shows the words the glued line shows", async (_label, prelude, line) => {
    const [glued] = await play(`${prelude}\nscene start\n  ADA: ${line}\n  .. second.\nend\n`, 1);
    const carried = await play(`${prelude}\nscene start\n  ADA: ${line} >\n  .. second.\nend\n`, 2);
    expect(text(carried[1], "dialogue")).toBe(text(glued, "dialogue"));
  });

  test.each([
    ["a value holding a space", 'store sp = " "', "First..", "{sp}", ">"],
    ["a tag and a space", "", "First..", "<wait=0> ", ">"],
    ["a directive, carried on without a pause", "", "First. ..", "[[show illustration picture]] ", ">>"],
    ["an empty value, carried on without a pause", 'store empty = ""', "First. ..", "{empty}", ">>"],
    ["a value holding a space, carried on without a pause", 'store sp = " "', "First..", "{sp}", ">>"],
    ["a tag and a space, carried on without a pause", "", "First..", "<wait=0> ", ">>"],
  ])("a box carried on through a beat holding only %s shows the words and speaker the glued line shows", async (_label, prelude, first, middle, mark) => {
    const [glued] = await play(`${prelude}\nscene start\n  ADA: ${first}\n  .. ${middle}..\n  .. third.\nend\n`, 1);
    const carried = await play(`${prelude}\nscene start\n  ADA: ${first} >\n  .. ${middle}.. ${mark}\n  .. third.\nend\n`, 3);
    const last = carried.findLast((beat) => beat?.text);
    expect(text(last, "dialogue")).toBe(text(glued, "dialogue"));
    expect(text(last, "action")).toBe("");
    expect(last?.speaker).toEqual(glued?.speaker);
  });

  test.each([
    ["pauses", "", ["One, ", "two, ", "three, "], [">", ">", ">"]],
    ["pauses and beats that carry on without one", "", ["One, ", "two, ", "three, "], [">", ">>", ">"]],
    [
      "textless beats",
      'store empty = ""',
      ["One,", "<wait=0> ", "{empty}", "[[show illustration picture]] ", "two, "],
      [">", ">>", ">", ">>", ">"],
    ],
    ["a written line break", "", ["One,\\ ", "two, ", "three,"], [">", ">>", ">"]],
  ])("a box carried on across several beats with %s shows the glued line's words, and plays each directive once", async (_label, prelude, parts, marks) => {
    const lines = (carried: boolean) =>
      parts.map((part, index) => `  ${index === 0 ? "ADA: " : ".. "}${part}..${carried ? ` ${marks[index]}` : ""}\n`).join("");
    const [glued] = await play(`${prelude}\nscene start\n${lines(false)}  .. done.\nend\n`, 1);
    const carried = await play(`${prelude}\nscene start\n${lines(true)}  .. done.\nend\n`, parts.length + 1);
    const shown = carried.filter((beat) => beat?.text);
    const last = shown.at(-1);
    expect(text(last, "dialogue")).toBe(text(glued, "dialogue"));
    expect(text(last, "action")).toBe("");
    expect(last?.speaker).toEqual(glued?.speaker);
    expect(carried.flatMap(images)).toEqual(images(glued));
    for (let index = 1; index < shown.length; index += 1) {
      const already = (shown[index]?.text?.["dialogue"] ?? [])
        .slice(0, shown[index]?.extended?.["dialogue"] ?? 0)
        .map((event) => event.text ?? "")
        .join("");
      expect(already.trimEnd()).toBe(text(shown[index - 1], "dialogue").trimEnd());
    }
  });

  test.each([
    ["a value starting with a line break", 'store nl = "\\nsecond."', "{nl}"],
    ["a value starting with two line breaks", 'store nl = "\\n\\nsecond."', "{nl}"],
    ["a tag", "", "<wait=0>\n    second."],
    ["a wait", "", "<wait>\n    second."],
    ["an empty value", 'store empty = ""', "{empty}\n    second."],
    ["hidden text", "", "<!>secret</!>\n    second."],
  ])("a box carried on into a continuation whose first line holds %s keeps its line break, as the glued line does", async (_label, prelude, continuation) => {
    const body = (carried: boolean) =>
      `${prelude}\nscene start\n  ADA:\n    First. ..${carried ? " >" : ""}\n    .. ${continuation}\nend\n`;
    const [glued] = await play(body(false), 1);
    const { beats, carriedParses } = await playCarried(body(true), 2);
    expect(text(glued, "dialogue")).toContain("\n");
    expect(text(beats[1], "dialogue")).toBe(text(glued, "dialogue"));
    expect(carriedParses).toHaveLength(1);
  });

  test("a continuation whose first line holds only a directive adds no line break", async () => {
    const { beats } = await playCarried(
      `scene start\n  ADA:\n    First. .. >\n    .. [[show illustration picture]]\n    second.\nend\n`,
      2,
    );
    expect(beats.map((beat) => text(beat, "dialogue"))).toEqual(["First.", "First. second."]);
    expect(beats.map(images)).toEqual([[], ["picture"]]);
  });

  test.each([
    ["an empty value", 'store empty = ""', "{empty}\n    second."],
    ["two empty values", 'store empty = ""', "{empty}\n    {empty}\n    second."],
    ["a written line break", "", "\\ \n    second."],
  ])("a directive-only first line leaves the line breaks of a following line holding %s as they are without it", async (_label, prelude, rest) => {
    const body = (directive: boolean) =>
      `${prelude}\nscene start\n  ADA:\n    First. .. >\n    .. ${directive ? "[[show illustration picture]]\n    " : ""}${rest}\nend\n`;
    const { beats: without } = await playCarried(body(false), 2);
    const { beats, carriedParses } = await playCarried(body(true), 2);
    expect(text(without[1], "dialogue")).toContain("\n");
    expect(text(beats[1], "dialogue")).toBe(text(without[1], "dialogue"));
    expect(carriedParses).toHaveLength(1);
  });

  test.each([
    ["a story-text value holding a directive", "store d = @`[[show illustration picture]]`", "{d}\n    second."],
    ["a story-text value holding a directive and the next line", "store d = @`[[show illustration picture]]\\ second.`", "{d}"],
    ["a story-text value holding a directive, above a directive line", "store d = @`[[show illustration picture]]`", "{d}\n    [[show illustration picture]]\n    second."],
    ["a directive, above a story-text value holding a directive", "store d = @`[[show illustration picture]]`", "[[show illustration picture]]\n    {d}\n    second."],
  ])("a continuation whose first lines hold only %s adds no line break", async (_label, prelude, rest) => {
    const { beats } = await playCarried(`${prelude}\nscene start\n  ADA:\n    First. .. >\n    .. ${rest}\nend\n`, 2);
    expect(beats.map((beat) => text(beat, "dialogue"))).toEqual(["First.", "First. second."]);
  });

  test.each([
    [
      "a continuation whose first line holds only a directive",
      "    First. .. >\n    .. [[show illustration picture]]\n    second. .. >\n    .. third.",
      ["First.", "First. second.", "First. second. third."],
    ],
    [
      "a directive line above a parenthetical",
      "    Quiet .. >\n    .. [[show illustration picture]]\n    (louder)\n    now! .. >\n    .. really!",
      ["Quiet", "Quiet now!", "Quiet now! really!"],
    ],
  ])("a box carried on over three beats after %s shows each beat's words unchanged on the next", async (_label, lines, expected) => {
    const { beats, carriedParses } = await playCarried(`scene start\n  ADA:\n${lines}\nend\n`, 3);
    expect(beats.map((beat) => text(beat, "dialogue"))).toEqual(expected);
    for (let index = 1; index < beats.length; index += 1) {
      const events = beats[index]?.text?.["dialogue"] ?? [];
      const already = events
        .slice(0, beats[index]?.extended?.["dialogue"] ?? 0)
        .map((event) => event.text ?? "")
        .join("");
      expect(already.trimEnd()).toBe(text(beats[index - 1], "dialogue"));
    }
    expect(carriedParses).toHaveLength(2);
    expect(carriedParses[1]!.shown).toEqual([...carriedParses[0]!.shown, ...withoutClosingLineBreak(carriedParses[0]!.content)]);
  });

  test("a beat holding only a wait carries the box on with its speaker", async () => {
    const beats = await play(`scene start\n  ADA: First. .. >\n  .. <wait>\nend\n`, 2);
    expect(beats.map((beat) => text(beat, "dialogue"))).toEqual(["First.", "First."]);
    expect(text(beats[1], "action")).toBe("");
    expect(beats[1]?.speaker?.name).toBe("ADA");
  });

  test("a tag an author writes is never read as the end of what a carried box has shown", async () => {
    const harness = createHarness(
      `${DEFINITIONS}\n\nscene start\n  ADA: A <\u0000shown>[[show illustration picture]] B .. >\n  .. C\nend\n`,
    );
    await harness.ready;
    expect(harness.errors).toEqual([]);
    const notice = vi.spyOn((harness.game.module as any).assets, "notice");
    harness.jumpToFlow("start");
    const first = harness.nextBeat();
    const second = harness.nextBeat();
    expect(images(first)).toEqual(["picture"]);
    expect(images(second)).toEqual([]);
    expect(notice.mock.calls.filter(([kind]) => kind === "image")).toHaveLength(1);
    const events = second?.text?.["dialogue"] ?? [];
    expect(second?.extended?.["dialogue"]).toBeLessThan(events.length);
    expect(
      events
        .slice(second?.extended?.["dialogue"] ?? 0)
        .map((event) => event.text ?? "")
        .join(""),
    ).toBe("C");
  });

  test("a tag opened before a box carries on still styles the words after the break, as on the glued line", async () => {
    const bold = (beat: Instructions | undefined) =>
      (beat?.text?.["dialogue"] ?? [])
        .filter((event) => event.style?.["text-weight"] === "700")
        .map((event) => event.text ?? "")
        .join("");
    const [glued] = await play(`scene start\n  ADA: One <b>two ..\n  .. three</b> four.\nend\n`, 1);
    const carried = await play(`scene start\n  ADA: One <b>two .. >\n  .. three</b> four.\nend\n`, 2);
    expect(bold(glued)).toBe("two three");
    expect(text(carried[1], "dialogue")).toBe(text(glued, "dialogue"));
    expect(bold(carried[1])).toBe(bold(glued));
  });

  test("a choice whose story-text value holds a directive notices its picture once on the menu and once on its echo", async () => {
    const harness = createHarness(
      `${DEFINITIONS}\n\nstore pic = @\`[[show illustration picture]] \`\n\nscene start\n  choose\n    * ADA: {pic}Pick the lock\n  end\n  done\nend\n`,
    );
    await harness.ready;
    expect(harness.errors).toEqual([]);
    const notice = vi.spyOn((harness.game.module as any).assets, "notice");
    const pictures = () =>
      notice.mock.calls.filter(([kind, names]) => kind === "image" && (names as string[]).includes("picture")).length;
    harness.jumpToFlow("start");
    expect(harness.nextBeat()?.choices).toHaveLength(1);
    const atMenu = pictures();
    expect(atMenu).toBe(1);
    harness.game.story.ChooseChoiceIndex(0);
    await new Promise((resolve) => setImmediate(resolve));
    const echo = harness.nextBeat();
    expect(echo?.speaker?.name).toBe("ADA");
    expect(pictures() - atMenu).toBe(1);
  });

  test("a box carried on after a directive notices its picture as often as the glued line does", async () => {
    const notices = async (line: string, count: number) => {
      const harness = createHarness(`${DEFINITIONS}\n\nscene start\n  ADA: ${line}\n  .. second.\nend\n`);
      await harness.ready;
      expect(harness.errors).toEqual([]);
      const notice = vi.spyOn((harness.game.module as any).assets, "notice");
      harness.jumpToFlow("start");
      for (let i = 0; i < count; i += 1) harness.nextBeat();
      return notice.mock.calls.filter(([kind, names]) => kind === "image" && (names as string[]).includes("picture")).length;
    };
    const glued = await notices("First. [[show illustration picture]] ..", 1);
    expect(glued).toBeGreaterThan(0);
    expect(await notices("First. [[show illustration picture]] .. >", 2)).toBe(glued);
  });

  test("a raw span's spaces right after a directive stay", async () => {
    const [beat] = await play("scene start\n  [[show illustration picture]]`   x` y\nend\n", 1);
    expect(text(beat, "action")).toBe("   x y");
    expect(images(beat)).toEqual(["picture"]);
  });

  test("a directive inside a typed name plays where it is typed, on the first beat only", async () => {
    const typed = `${DEFINITIONS}\n\ndefine character_name as typewriter with\n  letter_pause = 0.1\nend\n`;
    const beats = await play(`scene start\n  ADA [[show illustration picture]] SMITH: First. > Second. >\nend\n`, 2, typed);
    const letters = (beat: Instructions | undefined) =>
      (beat?.text?.["character_name"] ?? []).map((event) => [event.text, event.after ?? 0]);
    expect(letters(beats[0])).toEqual(letters(beats[1]));
    const smith = letters(beats[0]).find(([letter]) => letter === "S")!;
    expect(beats[0]?.image?.["illustration"]).toEqual([
      { control: "show", assets: ["picture"], after: smith[1], afterIsBeatOffset: true },
    ]);
    expect(beats[1]?.image?.["illustration"]).toBeUndefined();
  });
});
