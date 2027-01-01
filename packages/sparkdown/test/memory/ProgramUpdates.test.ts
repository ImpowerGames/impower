import { describe, expect, test } from "vitest";
import type { CorpusStory } from "../corpus/CorpusStory";
import type { Files } from "../corpus/caseFormat";
import { choicesOf, lines, mainFile, memoryStory, playOn, run, runText } from "./memoryRecordingHarness";

const STEPS = lines(
  "store n = 0",
  "store boosted = boost()",
  "",
  "function boost()",
  "  return 2",
  "end",
  "",
  "scene start",
  "  One {n} {boosted}.",
  "  & n = n + 1",
  "  Two {n}.",
  "  & n = n + 10",
  "  Three {n}.",
  "  & n = n + 100",
  "  Four {n}.",
  "end",
  "",
  "scene other",
  "  Elsewhere.",
  "end",
);

const edited = (from: string, to: string): Files => {
  if (!STEPS.includes(from)) {
    throw new Error(`The script holds no ${from}.`);
  }
  return mainFile(STEPS.replace(from, to));
};

describe("a program update", () => {
  test("that changes no code a declaration runs carries the declared globals over, and the story plays again from its beginning with them", (context) => {
    const story = memoryStory(STEPS, context);
    expect([runText(story), runText(story)]).toEqual(["One 0 2.", "Two 1."]);
    expect(story.edit(edited("  Three {n}.", "  Three, now {n}."))).toEqual({
      op: "setProgram",
      ok: true,
      declarations: "carried",
      diagnostics: [],
    });
    expect(story.perform({ op: "global", name: "n" })).toEqual({ op: "global", ok: true, value: 1 });
    expect(playOn(story).beats).toEqual(["One 1 2.", "Two 2.", "Three, now 12.", "Four 112."]);
  });

  test("that changes a global's initial value runs the declarations again", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    expect(story.edit(edited("store n = 0", "store n = 5"))).toMatchObject({ ok: true, declarations: "rerun" });
    expect(story.perform({ op: "global", name: "n" })).toEqual({ op: "global", ok: true, value: 5 });
  });

  test("that changes a function a declaration calls runs the declarations again", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    expect(story.perform({ op: "global", name: "boosted" })).toEqual({ op: "global", ok: true, value: 2 });
    expect(story.edit(edited("  return 2", "  return 7"))).toMatchObject({ ok: true, declarations: "rerun" });
    expect(story.perform({ op: "global", name: "boosted" })).toEqual({ op: "global", ok: true, value: 7 });
  });

  test("keeps the history, and a checkpoint taken before it restores exactly where its statement was not emitted again", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    run(story);
    story.perform({ op: "captureBeat", kind: "keyframe", as: "two" });
    run(story);
    const before = story.perform({ op: "history", as: "before" });
    story.edit(edited("scene other\n  Elsewhere.", "scene other\n  Somewhere else."));
    expect(story.perform({ op: "history", as: "after" })).toEqual({ ...before, op: "history" });
    expect(story.perform({ op: "restore", snapshot: "two", placement: "exact" })).toEqual({ op: "restore", ok: true });
    expect(runText(story)).toBe("Three 11.");
  });

  test("leaves a checkpoint whose statement was emitted again to be translated, which an exact restore refuses", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    run(story);
    story.perform({ op: "captureBeat", kind: "keyframe", as: "two" });
    run(story);
    story.edit(edited("  & n = n + 10", "  & n = n + 20"));
    expect(story.perform({ op: "restore", snapshot: "two", placement: "exact" })).toEqual({
      op: "restore",
      ok: false,
      failure: { kind: "unplaced", flow: "start" },
    });
    expect(story.perform({ op: "restore", snapshot: "two", placement: "translated" })).toEqual({ op: "restore", ok: true });
    expect(playOn(story).beats).toEqual(["Three 21.", "Four 121."]);
  });

  test("leaves a checkpoint in a flow it deleted unplaced, naming the flow", (context) => {
    const story = memoryStory(STEPS, context);
    story.perform({ op: "start", target: { kind: "flow", name: "other" } });
    expect(runText(story)).toBe("Elsewhere.");
    story.perform({ op: "captureBeat", kind: "keyframe", as: "elsewhere" });
    story.edit(edited("\nscene other\n  Elsewhere.\nend\n", ""));
    expect(story.perform({ op: "restore", snapshot: "elsewhere" })).toEqual({
      op: "restore",
      ok: false,
      failure: { kind: "unplaced", flow: "other" },
    });
  });

  test("lets a save written before it load after it, placed exactly", (context) => {
    const story = memoryStory(STEPS, context);
    run(story);
    run(story);
    story.perform({ op: "toSave", gameVersion: "", as: "at-two" });
    story.edit(edited("  Four {n}.", "  Four {n}.\n  Five."));
    expect(story.perform({ op: "loadSave", save: "at-two" })).toMatchObject({ ok: true, report: { exact: true } });
    expect(playOn(story).beats).toEqual(["Three 11.", "Four 111.", "Five."]);
  });
});

const LANTERNS = lines(
  "const LIMITS = { 3, 4 }",
  "store lit = 0",
  "store oil = 0",
  "",
  "scene start",
  "  At the gate.",
  "  for number = 1, 3 do",
  "    Lantern {number}.",
  "    & lit = lit + 1",
  "  end",
  "  Lit {lit}.",
  '  -> hall(7, "cold")',
  "end",
  "",
  "scene hall(steps, air)",
  "  The hall is {air}.",
  "  ->pour(2)->",
  "  <- wind(5)",
  "  choose",
  "    + Go up",
  "      Up {steps} steps.",
  "    + Go down",
  "      Down {steps} steps.",
  "  end",
  "  Done {oil}.",
  "end",
  "",
  "scene pour(cups)",
  "  Pouring {cups}.",
  "  & oil = oil + cups",
  "  Poured {oil}.",
  "  ->->",
  "end",
  "",
  "scene wind(force)",
  "  Wind {force}.",
  "  choose",
  "    + Shut the door",
  "      Shut against {force}.",
  "  end",
  "  done",
  "end",
);

type Replacement = readonly [string, string];

const lanternsWith = (...replacements: readonly Replacement[]): Files =>
  mainFile(
    replacements.reduce((text, [from, to]) => {
      if (!text.includes(from)) {
        throw new Error(`The script holds no ${from}.`);
      }
      return text.replace(from, to);
    }, LANTERNS),
  );

const nested = (outer: string, inner: string): string =>
  lines("store dark = true", "scene start", `  ${outer}`, `    ${inner}`, "      Lantern {number}.", "      Lit {number}.", "    end", "  end", "  Done.", "end");

const holdAfter = (story: CorpusStory, line: string): void => {
  for (let runs = 0; runs < 20; runs += 1) {
    if (runText(story) === line) {
      story.perform({ op: "captureBeat", kind: "keyframe", as: "held" });
      return;
    }
  }
  throw new Error(`The story never showed ${line}`);
};

const goBack = (story: CorpusStory): void => {
  expect(story.perform({ op: "restore", snapshot: "held", placement: "translated" })).toEqual({ op: "restore", ok: true });
};

describe("a checkpoint from before a program update", () => {
  test("in a loop whose code is the same goes on with the pass it was in, through a line that the edit wrote there", (context) => {
    const story = memoryStory(LANTERNS, context);
    holdAfter(story, "Lantern 2.");
    story.edit(lanternsWith(["    & lit = lit + 1", "    & lit = lit + 1\n    Now {lit}."]));
    goBack(story);
    expect([runText(story), runText(story), runText(story), runText(story)]).toEqual(["Now 2.", "Lantern 3.", "Now 3.", "Lit 3."]);
  });

  test("in a loop that is written as another kind of loop goes on with the pass it was in", (context) => {
    const story = memoryStory(LANTERNS, context);
    holdAfter(story, "Lantern 2.");
    story.edit(lanternsWith(["for number = 1, 3 do\n    Lantern {number}.", "while lit < 3 do\n    A lantern."]));
    goBack(story);
    expect([runText(story), runText(story)]).toEqual(["A lantern.", "Lit 3."]);
  });

  test("in an edited loop that changed places with the condition inside it goes on with the pass it was in", (context) => {
    const story = memoryStory(nested("for number = 1, 3 do", "if dark then"), context);
    holdAfter(story, "Lantern 2.");
    story.edit(mainFile(nested("if dark then", "for number = 1, 4 do")));
    goBack(story);
    expect(playOn(story).beats).toEqual(["Lit 2.", "Lantern 3.", "Lit 3.", "Done."]);
  });

  test("in an edited loop whose outer loop became a condition goes on with the pass it was in", (context) => {
    const story = memoryStory(nested("for round = 1, 2 do", "for number = 1, 3 do"), context);
    holdAfter(story, "Lantern 2.");
    story.edit(mainFile(nested("if dark then", "for number = 1, 4 do")));
    goBack(story);
    expect(playOn(story).beats).toEqual(["Lit 2.", "Lantern 3.", "Lit 3.", "Done."]);
  });

  test("in the inner one of two loops that read the same goes on with the pass it was in where the outer one was edited", (context) => {
    const story = memoryStory(nested("for number = 1, 2 do", "for number = 1, 2 do"), context);
    holdAfter(story, "Lantern 2.");
    story.edit(mainFile(nested("for number = 1, 3 do", "for number = 1, 2 do")));
    goBack(story);
    expect(runText(story)).toBe("Lit 2.");
  });

  test("in a loop whose header was written otherwise for the same code goes on with a pass where its outer loop was taken away", (context) => {
    const story = memoryStory(nested("for number = 1, 3 do", "for number = 1, 3 do"), context);
    holdAfter(story, "Lantern 1.");
    story.edit(mainFile(lines("store dark = true", "scene start", "  for number = 1, 3, 1 do", "    Lantern {number}.", "    Lit {number}.", "  end", "  Done.", "end")));
    goBack(story);
    expect(playOn(story).beats).toEqual(["Lit 1.", "Lantern 2.", "Lit 2.", "Lantern 3.", "Lit 3.", "Done."]);
  });

  test("in a scene whose parameters are other ones begins the scene again, with each parameter bound by its name", (context) => {
    const story = memoryStory(LANTERNS, context);
    holdAfter(story, "The hall is cold.");
    story.edit(
      lanternsWith(
        ["scene hall(steps, air)", "scene hall(air, steps, light)"],
        ["The hall is {air}.", "The hall is {air} {steps} {light}."],
        ['-> hall(7, "cold")', '-> hall("warm", 8, "dim")'],
      ),
    );
    goBack(story);
    expect(runText(story)).toBe("The hall is cold 7 nil.");
  });

  test("in a tunnel whose parameters are other ones goes on after the statement that went there", (context) => {
    const story = memoryStory(LANTERNS, context);
    holdAfter(story, "Pouring 2.");
    story.edit(lanternsWith(["scene pour(cups)", "scene pour(cups, from)"]));
    goBack(story);
    expect(playOn(story).beats).toEqual(["Wind 5."]);
    expect(story.perform({ op: "global", name: "oil" })).toMatchObject({ value: 0 });
  });

  test("in a function whose parameters changed places ends the call with the values it was given, where its statement is the same", (context) => {
    const between = (header: string) =>
      lines(`function between(${header})`, "  local far = a - b", "  return far", "end", "scene start", "  One.", "  It is {between(10, 3)}.", "  Two.", "end");
    const story = memoryStory(between("a, b"), context);
    run(story);
    while (story.perform({ op: "run", options: { steps: 1 } }).standing.at !== "main.sd:3:3") {
      expect(story.steps.length).toBeLessThan(40);
    }
    story.perform({ op: "capture", kind: "keyframe", as: "held" });
    story.edit(mainFile(between("b, a")));
    expect(story.perform({ op: "restore", snapshot: "held", placement: "exact" })).toEqual({ op: "restore", ok: true });
    expect([runText(story), runText(story)]).toEqual(["It is 7.", "Two."]);
  });

  test("at a menu offers what the program still has of it, and a choice that is taken goes on in the new program", (context) => {
    const story = memoryStory(LANTERNS, context);
    holdAfter(story, "Wind 5.");
    expect(choicesOf(run(story).stop)).toHaveLength(3);
    story.perform({ op: "capture", kind: "delta", as: "menu" });
    story.edit(
      lanternsWith(["    + Go up\n      Up {steps} steps.\n", ""], ["Down {steps} steps.", "Down all {steps} steps."]),
    );
    expect(story.perform({ op: "restore", snapshot: "menu", placement: "exact" })).toMatchObject({ ok: false });
    expect(story.perform({ op: "restore", snapshot: "menu" })).toEqual({ op: "restore", ok: true });
    story.perform({ op: "choose", index: 1 });
    expect(playOn(story).beats).toEqual(["Go down", "Down all 7 steps.", "Done 2."]);
  });

  test("in a scene that was renamed goes on in the scene that has its lines now", (context) => {
    const story = memoryStory(LANTERNS, context);
    holdAfter(story, "Poured 2.");
    story.edit(lanternsWith(["scene hall(", "scene lobby("], ["-> hall(", "-> lobby("]));
    goBack(story);
    expect(choicesOf(playOn(story).stop)).toHaveLength(3);
  });

  test("in a scene that one edit deletes and the next gives back has its place again", (context) => {
    const story = memoryStory(LANTERNS, context);
    holdAfter(story, "Pouring 2.");
    const pour = "scene pour(cups)\n  Pouring {cups}.\n  & oil = oil + cups\n  Poured {oil}.\n  ->->\nend\n";
    story.edit(lanternsWith(["  ->pour(2)->\n", ""], [pour, ""]));
    expect(story.perform({ op: "restore", snapshot: "held" })).toEqual({
      op: "restore",
      ok: false,
      failure: { kind: "unplaced", flow: "pour" },
    });
    story.edit(mainFile(LANTERNS));
    goBack(story);
    expect(runText(story)).toBe("Poured 2.");
  });

  test("gives the constants what the program gives them, and a global that it does not hold its first value", (context) => {
    const story = memoryStory(LANTERNS, context);
    holdAfter(story, "Lantern 2.");
    story.edit(
      lanternsWith(
        ["const LIMITS = { 3, 4 }", "const LIMITS = { 8, 9 }\nstore wicks = 6"],
        ["Lit {lit}.", "Lit {lit} of {LIMITS[1]} with {wicks}."],
      ),
    );
    goBack(story);
    expect([runText(story), runText(story)]).toEqual(["Lantern 3.", "Lit 3 of 8 with 6."]);
  });
});

describe("the declarations after a program update that changes only a scene", () => {
  const edit: Replacement = ["At the gate.", "By the gate."];

  test("run again where the story wrote to a constant's table", (context) => {
    const story = memoryStory(LANTERNS.replace("  At the gate.", "  & LIMITS[1] = 30\n  At the gate."), context);
    run(story);
    expect(story.edit(lanternsWith(edit))).toMatchObject({ ok: true, declarations: "rerun" });
    expect(story.perform({ op: "global", name: "LIMITS" })).toMatchObject({ value: [3, 4] });
  });

  test("run again where one of them raised a warning, and raise it again", (context) => {
    const joining = 'function join()\n  display({ text = "A", continues = true })\n  return 6\nend\nstore joined = join()\n';
    const story = memoryStory(`${joining}${LANTERNS}`, context);
    run(story);
    const updated = story.edit(mainFile(`${joining}${LANTERNS.replace(...edit)}`));
    expect(updated).toMatchObject({ ok: true, declarations: "rerun", diagnostics: [{ severity: "warning" }] });
  });
});

const ARMOURY = lines(
  "define item { weight = 1, marks = { old = 1 } }",
  "define item.axe { weight = 5 }",
  "define item.bow { weight = 2 }",
  "store held = item.axe",
  "store made = nil",
  "",
  "scene start",
  "  One {item.axe.weight}.",
  "  & made = new item.axe()",
  "  & made.weight = 7",
  "  Two {made.weight} {made.marks.old}.",
  "  & item.bow.weight = 3",
  "  Three {held.weight} {item.bow.weight}.",
  "end",
);

const armouryWith = ([from, to]: Replacement): Files => {
  if (!ARMOURY.includes(from)) {
    throw new Error(`The script holds no ${from}.`);
  }
  return mainFile(ARMOURY.replace(from, to));
};

describe("the definitions after a program update", () => {
  test("that changes only a scene hold what the story wrote to them", (context) => {
    const story = memoryStory(ARMOURY, context);
    expect(playOn(story).beats).toEqual(["One 5.", "Two 7 1.", "Three 5 3."]);
    expect(story.edit(armouryWith(["  Two", "  Then"]))).toMatchObject({ ok: true, declarations: "carried" });
    expect(story.perform({ op: "global", name: "made" })).toMatchObject({ ok: true });
    expect(playOn(story).beats).toEqual(["One 5.", "Then 7 1.", "Three 5 3."]);
  });

  test("that changes one of them are made again, and a checkpoint from before it holds the ones it was taken with", (context) => {
    const story = memoryStory(ARMOURY, context);
    expect([runText(story), runText(story)]).toEqual(["One 5.", "Two 7 1."]);
    story.perform({ op: "captureBeat", kind: "keyframe", as: "held" });
    expect(story.edit(armouryWith(["define item.axe { weight = 5 }", "define item.axe { weight = 6 }"]))).toMatchObject({
      ok: true,
      declarations: "rerun",
    });
    expect(runText(story)).toBe("One 6.");
    goBack(story);
    expect(story.perform({ op: "global", name: "made" })).toMatchObject({ ok: true });
    expect(runText(story)).toBe("Three 5 3.");
  });

  test("that adds one that waits for its parent are linked once the story has the parent", (context) => {
    const story = memoryStory(ARMOURY, context);
    run(story);
    story.perform({ op: "captureBeat", kind: "keyframe", as: "held" });
    story.edit(armouryWith(["define item.bow { weight = 2 }", "define item.bow as longbow { weight = 2 }\ndefine item.longbow { reach = 9 }"]));
    expect(story.perform({ op: "global", name: "item" })).toMatchObject({ ok: true });
    goBack(story);
    expect(runText(story)).toBe("Two 7 1.");
  });
});
