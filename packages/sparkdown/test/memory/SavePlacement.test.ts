import { describe, expect, test } from "vitest";
import type { VmOptions } from "../../src/vm";
import type { RecordingContext } from "../corpus/recordedStory";
import { choicesOf, lines, mainFile, memoryStory, playOn, run, runText } from "./memoryRecordingHarness";

const NEWEST_ALONE: VmOptions = { saveHistory: 1 };

const scene = (body: readonly string[], name = "start", header: readonly string[] = []): string =>
  lines(
    ...header,
    ...(name === "start" ? [] : ["scene start", `  -> ${name}`, "end", ""]),
    `scene ${name}`,
    ...body.map((line) => `  ${line}`),
    "end",
  );

const savedAfter = (context: RecordingContext, before: string, shown: readonly string[], options?: VmOptions) => {
  const story = memoryStory(before, context, options);
  expect(shown.map(() => runText(story))).toEqual(shown);
  expect(story.perform({ op: "toSave", gameVersion: "", as: "save" })).toEqual({ op: "toSave", ok: true });
  return {
    story,
    loadedInto: (after: string) => {
      story.edit(mainFile(after));
      const loaded = story.perform({ op: "loadSave", save: "save" });
      if (!loaded.ok) {
        throw new Error(loaded.failure.message);
      }
      return loaded.report;
    },
  };
};

const exactAt = (context: RecordingContext, before: string, shown: readonly string[], after: string, rest: readonly string[]) => {
  const { story, loadedInto } = savedAfter(context, before, shown);
  const report = loadedInto(after);
  expect(report).toMatchObject({ beat: report.beats - 1, exact: true, warnings: [] });
  expect(playOn(story).beats).toEqual(rest);
};

const SHOW = ["", "function show(v)", '  display("Shown " .. v .. ".")', "  return v", "end"];

describe("a save taken below an edit loads at the same statement", () => {
  test("after a line was inserted above it and its own text was edited", (context) => {
    exactAt(
      context,
      scene(["One.", "Two.", "Three.", "Four."]),
      ["One.", "Two."],
      scene(["Zero.", "One.", "Two.", "Three, edited.", "Four."]),
      ["Three, edited.", "Four."],
    );
  });

  test("after both of its neighbours were edited", (context) => {
    exactAt(
      context,
      scene(["A.", "B.", "C.", "D.", "E."]),
      ["A.", "B."],
      scene(["Z.", "A.", "B, edited.", "C.", "D, edited.", "E."]),
      ["C.", "D, edited.", "E."],
    );
  });

  test("after it moved with its neighbours to another place in the scene", (context) => {
    exactAt(
      context,
      scene(["A.", "B.", "C.", "D.", "E.", "F.", "G.", "H."]),
      ["A.", "B.", "C."],
      scene(["A.", "B.", "F.", "G.", "H.", "C.", "D.", "E."]),
      ["D.", "E."],
    );
  });

  test("after the block it is in moved under another condition", (context) => {
    const header = ["store x = 1", ""];
    exactAt(
      context,
      scene(["if x == 1 then", "  P1.", "  P2.", "  P3.", "  P4.", "end", "if x == 2 then", "  Q.", "end", "After."], "start", header),
      ["P1.", "P2."],
      scene(
        ["if x == 1 then", "  New.", "end", "if x >= 1 then", "  P0.", "  P1.", "  P2.", "  P3.", "  P4.", "end", "After."],
        "start",
        header,
      ),
      ["P3.", "P4.", "After."],
    );
  });

  test("after the block it is in moved to another scene", (context) => {
    const header = ["store x = 1", ""];
    exactAt(
      context,
      scene(["A.", "B.", "if x == 1 then", "  X1.", "  X2.", "  X3.", "end", "C."], "start", header),
      ["A.", "B.", "X1."],
      lines(
        ...header,
        ...["scene start", "  A.", "  B.", "  -> other", "end", ""],
        ...["scene other", "  O1.", "  if x == 1 then", "    X1.", "    X2.", "    X3.", "  end", "  O2.", "end"],
      ),
      ["X2.", "X3.", "O2."],
    );
  });

  test("after its lines moved to another scene and others took their place", (context) => {
    const other = (...more: string[]) => lines("", "scene other", "  P.", "  Q.", ...more, "end");
    exactAt(
      context,
      scene(["A.", "B.", "C.", "D.", "E."]) + other(),
      ["A.", "B."],
      scene(["A.", "X.", "Y.", "Z.", "E."]) + other("  B.", "  C.", "  D."),
      ["C.", "D."],
    );
  });

  test("after it was edited while an equal line was written elsewhere", (context) => {
    exactAt(
      context,
      scene(["A.", "S.", "B.", "C."]),
      ["A."],
      scene(["W.", "A.", "T.", "B.", "C.", "S."]),
      ["T.", "B.", "C.", "S."],
    );
  });

  test("after an edit unwrapped the lines around it from a loop", (context) => {
    const header = ["store n = 0", ""];
    exactAt(
      context,
      scene(["Begin.", "while n < 2 do", "  & n = n + 1", "  One {n}.", "  Two {n}.", "  Three {n}.", "end", "Done."], "start", header),
      ["Begin.", "One 1."],
      scene(["Begin.", "& n = n + 1", "One {n}.", "Two {n}.", "Three {n}.", "Done."], "start", header),
      ["Two 1.", "Three 1.", "Done."],
    );
  });

  test("at the menu it was at, where another was written above two that stand side by side", (context) => {
    const menus = (...first: string[]) =>
      scene([
        "Intro.",
        ...first,
        ...["choose", "  * [Red]", "    Picked red.", "end"],
        ...["choose", "  * [Green]", "    Picked green.", "  * [Blue]", "    Picked blue.", "end"],
        "After.",
      ]);
    const story = memoryStory(menus(), context);
    expect(runText(story)).toBe("Intro.");
    expect(choicesOf(run(story).stop)).toEqual(["Red"]);
    story.perform({ op: "toSave", gameVersion: "", as: "at-red" });
    story.perform({ op: "choose", index: 0 });
    expect(runText(story)).toBe("Picked red.");
    expect(choicesOf(run(story).stop)).toEqual(["Green", "Blue"]);
    story.perform({ op: "toSave", gameVersion: "", as: "at-green" });
    story.edit(mainFile(menus("choose", "  * [Yellow]", "    Picked yellow.", "end")));
    expect(story.perform({ op: "loadSave", save: "at-red" })).toMatchObject({ ok: true, report: { exact: true } });
    expect(choicesOf(run(story).stop)).toEqual(["Red"]);
    expect(story.perform({ op: "loadSave", save: "at-green" })).toMatchObject({ ok: true, report: { exact: true } });
    expect(choicesOf(run(story).stop)).toEqual(["Green", "Blue"]);
    story.perform({ op: "choose", index: 1 });
    expect(playOn(story).beats).toEqual(["Picked blue.", "After."]);
  });
});

describe("a save whose statement an edit took away from its neighbours", () => {
  const earlier = (context: RecordingContext, before: string[], shown: string[], after: string, back: number, rest: string[]) => {
    const { story, loadedInto } = savedAfter(context, scene(before), shown);
    const report = loadedInto(after);
    expect(report).toMatchObject({ beat: report.beats - 1 - back, exact: true, warnings: [] });
    expect(playOn(story).beats).toEqual(rest);
  };

  test("loads at an earlier beat where the lines around it stand twice in another scene", (context) => {
    const twice = lines("", "scene other", "  P.", "  Q.", "  R.", "  Z.", "  P.", "  Q.", "  R.", "end");
    earlier(context, ["A.", "B.", "P.", "Q.", "R.", "C."], ["A.", "B.", "P."], scene(["A.", "B.", "C."]) + twice, 2, ["B.", "C."]);
  });

  test("loads at an earlier beat where it moved with one neighbour alone", (context) => {
    const moved = lines("", "scene other", "  X.", "  P.", "  Q.", "  Y.", "end");
    earlier(context, ["A.", "B.", "P.", "Q.", "C."], ["A.", "B."], scene(["A.", "B.", "C."]) + moved, 1, ["B.", "C."]);
  });

  test("loads among equal lines at the one that the lines around them leave it", (context) => {
    const { story, loadedInto } = savedAfter(context, scene(["Intro.", "Same.", "Same.", "Same.", "End."]), ["Intro.", "Same."]);
    expect(loadedInto(scene(["Above.", "Intro.", "Same.", "Same.", "Same.", "Same.", "End."]))).toMatchObject({ exact: true });
    expect(playOn(story).beats).toEqual(["Same.", "Same.", "End."]);
    expect(loadedInto(scene(["Above.", "Intro.", "Same.", "Same.", "End."]))).toMatchObject({ exact: true });
    expect(playOn(story).beats).toEqual(["Same.", "Same.", "End."]);
  });
});

describe("a save inside a scene that was renamed", () => {
  test("loads with the counts of the scene, of its branches and of a label, and with a variable that names a branch", (context) => {
    const act = (name: string) =>
      lines(
        ...["store target = nil", "store hops = 0", ""],
        ...["scene start", `  -> ${name}`, "end", ""],
        ...[`scene ${name}`, `  -> ${name}.first`],
        ...["  branch first", "    label top", `    First {${name}} {${name}.first} {${name}.second}.`],
        ...["    & hops = hops + 1", "    if hops == 1 then", `      & target = -> ${name}.second`, "      -> target", "    end"],
        ...["    M1.", "    M2.", "    M3.", `    Turns {TURNS_SINCE(-> ${name}.first.top)} {${name}}.`],
        ...[`    if ${name}.second > 0 then`, "      Gated.", "    else", "      Open.", "    end", "    Last.", "    -> target", "  end"],
        ...["  branch second", "    In second {hops}.", "    if hops < 2 then", `      -> ${name}.first`, "    end", "  end", "end"],
      );
    exactAt(
      context,
      act("ACT"),
      ["First 1 1 0.", "In second 1.", "First 1 2 1.", "M1."],
      act("PLAY"),
      ["M2.", "M3.", "Turns 0 1.", "Gated.", "Last.", "In second 2."],
    );
  });

  test("loads in a branch that moved under a scene that was there, whose count is its own", (context) => {
    const branch = ["  branch b", "    B one.", "    B two.", "    B three.", "    B four.", "    -> report", "  end"];
    const story = (ofA: string[], ofC: string[], target: string, report: string) =>
      lines(
        ...["scene start", "  -> A", "end", ""],
        ...["scene A", "  A starts.", `  -> ${target}`, ...ofA, "end", ""],
        ...["scene C", "  C starts.", ...ofC, "end", ""],
        ...["scene report", `  Report ${report}.`, "end"],
      );
    exactAt(
      context,
      story(branch, [], "A.b", "{A}"),
      ["A starts.", "B one.", "B two."],
      story([], branch, "C.b", "{A} {C} {C.b}"),
      ["B three.", "B four.", "Report 1 0 1."],
    );
  });

  test("loads with the counts of a renamed scene that only an earlier beat of the save stands in", (context) => {
    const act = (name: string) =>
      lines(
        ...["scene start", `  -> ${name}`, "end", ""],
        ...[`scene ${name}`, `  -> ${name}.b`, "  branch b", "    B1.", "    B2.", "    B3.", "    B4.", "    -> report", "  end", "end", ""],
        ...["scene report", "  R1.", "  R2.", "  R3.", `  Counts {${name}} {${name}.b}.`, "end"],
      );
    exactAt(context, act("ACT"), ["B1.", "B2.", "B3.", "B4.", "R1.", "R2."], act("PLAY"), ["R3.", "Counts 1 1."]);
  });

  test("returns from a tunnel into the scene to where the tunnel was entered", (context) => {
    const tunnel = (name: string) =>
      lines(
        ...["scene start", "  Before.", `  -> ${name}.b ->`, "  After.", "end", ""],
        ...[`scene ${name}`, "  branch b", "    B1.", "    B2.", "    B3.", "    B4.", "    ->->", "  end", "end"],
      );
    exactAt(context, tunnel("ACT"), ["Before.", "B1.", "B2."], tunnel("PLAY"), ["B3.", "B4.", "After."]);
  });
});

describe("a save inside code that an edit changed", () => {
  const warned = (
    context: RecordingContext,
    before: string,
    shown: readonly string[],
    after: string,
    warning: RegExp,
    rest: readonly string[],
  ) => {
    const { story, loadedInto } = savedAfter(context, before, shown, NEWEST_ALONE);
    const report = loadedInto(after);
    expect(report).toMatchObject({ beat: 0, beats: 1, exact: false });
    expect(report.warnings.join(" ")).toMatch(warning);
    const played = playOn(story);
    expect(played.beats).toEqual(rest);
    return played;
  };

  const looped = (limit: number, adds: string, body: readonly string[] = []) =>
    lines(
      ...["store x = 0", "store keep = nil", "", "scene start", "  Before.", `  for i = 1, ${limit} do`],
      ...["    & local v = i * 10", "    & keep = function() return v end", `    & x = x + ${adds} + show(v)`, ...body, "  end"],
      ...["  After {x} {keep()}.", "end", ...SHOW],
    );

  test("of the statement that called a function goes on after that statement, and drops what the function returns", (context) => {
    warned(context, looped(2, "1"), ["Before.", "Shown 10."], looped(2, "5"), /statement 2: a frame inside it resumes after it/, [
      "Shown 20.",
      "After 25 20.",
    ]);
  });

  test("of the loop around it goes on after the loop, and a function keeps the variable of the pass it was made in", (context) => {
    warned(context, looped(2, "1"), ["Before.", "Shown 10."], looped(7, "1"), /inside the loop resumes after it/, ["After 0 10."]);
  });

  test("of the condition of a loop goes on after the loop from a later pass of it", (context) => {
    const passes = (limit: number) =>
      scene(
        ["Begin.", `while n < ${limit} do`, "  & n = n + 1", "  Pass {n} a.", "  Pass {n} b.", "end", "Done {n}."],
        "start",
        ["store n = 0", ""],
      );
    warned(context, passes(3), ["Begin.", "Pass 1 a.", "Pass 1 b.", "Pass 2 a."], passes(5), /inside the loop resumes after it/, ["Done 2."]);
  });

  test("of the last statement of a loop's body goes on with the next pass of the loop", (context) => {
    const last = (call: string) =>
      scene(["for i = 1, 3 do", "  Line {i}.", `  & ${call}(i)`, "end", "Done."]) + lines(...SHOW, "", "function quiet(v)", "  return v", "end");
    warned(context, last("show"), ["Line 1.", "Shown 1."], last("quiet"), /resumes after it/, ["Line 2.", "Line 3.", "Done."]);
  });

  test.for(["continue", "break"])("by taking away a loop goes on after the line in its place, where a %s had just left a pass", (leaves, context) => {
    const story = memoryStory(
      scene(["Before.", "while n < 3 do", "  & n = n + 1", "  Pass {n}.", `  ${leaves}`, "end", "After {n}."], "start", ["store n = 0", ""]),
      context,
    );
    expect([runText(story), runText(story)]).toEqual(["Before.", "Pass 1."]);
    const atTheLoop = () => story.perform({ op: "run", options: { steps: 1 } }).standing.at?.startsWith("main.sd:5:");
    expect([atTheLoop(), atTheLoop()]).toContain(true);
    expect(story.perform({ op: "standing" })).toMatchObject({ status: "paused", at: expect.stringMatching(/^main.sd:5:/) });
    story.perform({ op: "capture", kind: "keyframe", as: "left" });
    expect(story.perform({ op: "toSaveAt", snapshot: "left", gameVersion: "", history: "beat", as: "save" })).toMatchObject({ ok: true });
    story.edit(mainFile(scene(["Before.", "No loop.", "After {n}."], "start", ["store n = 0", ""])));
    expect(story.perform({ op: "loadSave", save: "save" })).toMatchObject({
      ok: true,
      report: {
        exact: false,
        warnings: ["In 'start', at statement 1: a body it resumed after is gone, so the frame resumes after it."],
      },
    });
    expect(playOn(story).beats).toEqual(["After 1."]);
  });

  const variadic = (parameters: string) =>
    lines(
      ...["scene start", "  Before.", "  & vf(1, 2)", "  After.", "end", ""],
      ...[`function vf(${parameters})`, '  display("In vf.")', '  display("Still in vf.")', "  return 0", "end"],
    );

  test("of a function's parameters leaves the function, and goes on after the statement that called it", (context) => {
    warned(
      context,
      variadic("..."),
      ["Before.", "In vf."],
      variadic("first, ..."),
      /The frame of 'vf' is dropped, since it binds its parameters in other code/,
      ["After."],
    );
  });

  test("by taking a function away leaves the function, and goes on after the statement that called it", (context) => {
    warned(
      context,
      variadic("..."),
      ["Before.", "In vf."],
      scene(["Before.", "& other = 1", "After."], "start", ["store other = 0", ""]),
      /The frame of 'vf' is dropped, since the program no longer has it/,
      ["After."],
    );
  });

  const tunnel = (parameters: string) =>
    lines(
      ...["scene start", "  Before.", "  -> helper(10, 20) ->", "  After.", "end", ""],
      ...[`scene helper(${parameters})`, "  <- merchant", "  Helper {a}.", "  Helper again {a}.", "  choose", "    * Leave", "      Left.", "  end", "  ->->", "end", ""],
      ...["scene merchant", "  choose", "    * Ask", "      Asked.", "  end", "  done", "end"],
    );

  test("of the parameters of a scene that a tunnel entered leaves the tunnel, with the choice that a thread raised in it", (context) => {
    const played = warned(
      context,
      tunnel("a, ..."),
      ["Before.", "Helper 10."],
      tunnel("first, a, ..."),
      /The frame of 'helper' is dropped.*A choice waiting at the saved beat \("Ask"\) cannot be placed, and was dropped/,
      ["After."],
    );
    expect(played.stop.kind).toBe("ended");
  });

  test("of a loop that a function was made in leaves a call of the function as it was", (context) => {
    const made = (limit: number) =>
      scene(
        [`for i = 1, ${limit} do`, "  & fns[i] = function() return show(i) end", "end", "Ran.", "& fns[2]()", "After."],
        "start",
        ["store fns = {}", ""],
      ) + lines(...SHOW);
    const { story, loadedInto } = savedAfter(context, made(2), ["Ran.", "Shown 2."]);
    expect(loadedInto(made(3))).toMatchObject({ exact: true, warnings: [] });
    expect(playOn(story).beats).toEqual(["After."]);
  });

  test("by taking away a function that a variable holds warns of it, and a save of that story loads again", (context) => {
    const held = (...first: string[]) => scene([...first, "One.", "Two.", "Three."], "start", ["store cb = nil", ""]);
    const { story, loadedInto } = savedAfter(context, held("& cb = function() return 1 end"), ["One."]);
    expect(loadedInto(held()).warnings.join(" ")).toMatch(/an anonymous function.*names nothing/);
    expect(runText(story)).toBe("Two.");
    story.perform({ op: "toSave", gameVersion: "", as: "again" });
    expect(story.perform({ op: "loadSave", save: "again" })).toMatchObject({ ok: true, report: { exact: true } });
    expect(playOn(story).beats).toEqual(["Three."]);
  });
});

describe("a save inside a scene whose parameters an edit changed", () => {
  const passed = (parameters: string, shown: string) =>
    lines(...["scene start", "  -> s(10, 20)", "end", ""], ...[`scene s(${parameters})`, `  First ${shown}.`, `  Second ${shown}.`, "end"]);

  test.for([
    ["added", "a, b, c", "{a} {b} {c}", "10 20 nil"],
    ["removed", "b", "{b}", "20"],
    ["renamed", "a, x", "{a} {x}", "10 nil"],
    ["reordered", "b, a", "{a} {b}", "10 20"],
  ] as const)("begins the scene again with each bound by its name, where one was %s", ([, parameters, shown, values], context) => {
    const { story, loadedInto } = savedAfter(context, passed("a, b", "{a} {b}"), ["First 10 20."], NEWEST_ALONE);
    const report = loadedInto(passed(parameters, shown));
    expect(report).toMatchObject({ exact: false });
    expect(report.warnings).toEqual([
      "The save inside 's' resumes at its start, since its parameters changed; each parameter takes the saved argument of the same name, or nil.",
    ]);
    expect(playOn(story).beats).toEqual([`First ${values}.`, `Second ${values}.`]);
  });

  test("begins the scene of a branch again, which goes to the branch", (context) => {
    const outer = (parameters: string) =>
      lines(
        ...["scene start", "  -> outer(10, 20)", "end", ""],
        ...[`scene outer(${parameters})`, "  -> inner", "  branch inner", "    First {a} {b}.", "    Second {a} {b}.", "  end", "end"],
      );
    const { story, loadedInto } = savedAfter(context, outer("a, b"), ["First 10 20."], NEWEST_ALONE);
    expect(loadedInto(outer("b, a")).warnings.join(" ")).toMatch(/'outer' resumes at its start/);
    expect(playOn(story).beats).toEqual(["First 10 20.", "Second 10 20."]);
  });

  test("stays at a label that the story went to past the parameters", (context) => {
    const label = (parameters: string) =>
      lines(...["scene start", "  -> s.middle", "end", ""], ...[`scene s(${parameters})`, "  Skipped.", "  label middle", "  Middle.", "  After.", "end"]);
    const { story, loadedInto } = savedAfter(context, label("a, b"), ["Middle."]);
    expect(loadedInto(label("b, a"))).toMatchObject({ exact: true });
    expect(playOn(story).beats).toEqual(["After."]);
  });

  test("keeps the values of a variadic scene, and what a function captured of the parameter before", (context) => {
    const many = (parameters: string, shown: string) =>
      lines(
        ...["store keep = nil", "", "scene start", "  -> s(10, 20, 30)", "end", ""],
        ...[`scene s(${parameters})`, "  & keep = keep or function() return a end", `  First ${shown} {keep()}.`, `  Second ${shown} {keep()}.`, "end"],
      );
    const { story, loadedInto } = savedAfter(context, many("a, ...", '{a} {select("#", ...)}'), ["First 10 2 10."], NEWEST_ALONE);
    expect(loadedInto(many("...", '{select("#", ...)}'))).toMatchObject({ exact: false });
    expect(playOn(story).beats).toEqual(["First 2 10.", "Second 2 10."]);
  });

  const forked = (parameters: string) =>
    lines(
      ...["scene start", "  <- s(10, 20)", "  Main.", "  choose", "    * Stay", "      Stayed.", "  end", "end", ""],
      ...[`scene s(${parameters})`, "  First {a} {b}.", "  Second {a} {b}.", "  choose", "    * Ask", "      Asked {a} {b}.", "  end", "  done", "end"],
    );

  test("begins the scene again in the thread that runs it, which then returns to the one that forked it", (context) => {
    const { story, loadedInto } = savedAfter(context, forked("a, b"), ["First 10 20."], NEWEST_ALONE);
    expect(loadedInto(forked("b, a"))).toMatchObject({ exact: false });
    const played = playOn(story);
    expect(played.beats).toEqual(["First 10 20.", "Second 10 20.", "Main."]);
    expect(choicesOf(played.stop)).toEqual(["Ask", "Stay"]);
  });

  test("drops the choice that a thread raised in the scene", (context) => {
    const { story, loadedInto } = savedAfter(context, forked("a, b"), ["First 10 20.", "Second 10 20.", "Main."], NEWEST_ALONE);
    const report = loadedInto(forked("b, a"));
    expect(report.exact).toBe(false);
    expect(report.warnings).toEqual([
      "A choice raised in 's' is dropped, since the flow's parameters changed.",
      'A choice waiting at the saved beat ("Ask") cannot be placed, and was dropped.',
    ]);
    expect(choicesOf(run(story).stop)).toEqual(["Stay"]);
  });
});

describe("a save at a menu that an edit changed", () => {
  const menu = (...choices: string[]) => scene(["Before.", "choose", ...choices.map((line) => `  ${line}`), "end", "After."]);

  test("shows the menu as it is now, and goes on from the choice taken there", (context) => {
    const story = memoryStory(menu("* [Apple]", "  Ate apple.", "* [Pear]", "  Ate pear."), context);
    expect(runText(story)).toBe("Before.");
    expect(choicesOf(run(story).stop)).toEqual(["Apple", "Pear"]);
    story.perform({ op: "toSave", gameVersion: "", as: "at-menu" });
    story.edit(mainFile(menu("* [Banana]", "  Ate banana.", "* [Apple]", "  Ate apple.", "* [Ripe pear]", "  Ate pear.")));
    expect(story.perform({ op: "loadSave", save: "at-menu" })).toMatchObject({ ok: true, report: { exact: true, warnings: [] } });
    expect(choicesOf(run(story).stop)).toEqual(["Banana", "Apple", "Ripe pear"]);
    story.perform({ op: "choose", index: 2 });
    expect(playOn(story).beats).toEqual(["Ate pear.", "After."]);
  });

  test("keeps a choice that a thread raised before the beat, and goes on in what it is now", (context) => {
    const merchant = (...choices: string[]) =>
      lines(
        ...["scene start", "  You arrive.", "  <- merchant", "  <- guard", "  choose", "    * Leave", "      fin", "  end", "end", ""],
        ...["scene merchant", "  choose", ...choices, "  end", "  done", "end", ""],
        ...["scene guard", "  The guard nods.", "  choose", "    * News", "      None.", "      fin", "  end", "  done", "end"],
      );
    const keep = ["    * Keep", "      Kept.", "      fin"];
    const { story, loadedInto } = savedAfter(context, merchant(...keep, "    * What do you sell?", "      Nothing much.", "      fin"), [
      "You arrive.",
      "The guard nods.",
    ]);
    const edited = merchant("    * Hello?", "      Hello.", "      fin", ...keep, "    * What do you sell now?", "      Nothing much.", "      fin");
    expect(loadedInto(edited)).toMatchObject({ exact: true, warnings: [] });
    const offered = choicesOf(run(story).stop);
    story.perform({ op: "choose", index: offered.indexOf("What do you sell?") });
    expect(playOn(story).beats).toEqual(["What do you sell now?", "Nothing much."]);
  });

  const chosen = (isOffered: boolean, ...first: string[]) =>
    scene(
      ["Before.", "choose", ...first, "  * [Apple]", "    Ate apple.", "  if OK then", "    * [Pear]", "      Ate pear.", "  end", "end", "After."],
      "start",
      [`const OK = ${isOffered}`, ""],
    );

  const afterPear = (context: RecordingContext) => {
    const story = memoryStory(chosen(true), context);
    expect(runText(story)).toBe("Before.");
    expect(choicesOf(run(story).stop)).toEqual(["Apple", "Pear"]);
    story.perform({ op: "choose", index: 1 });
    story.perform({ op: "toSave", gameVersion: "", as: "after-pear" });
    return story;
  };

  test("takes the choice made there again, wherever it stands in the menu now", (context) => {
    const story = afterPear(context);
    story.edit(mainFile(chosen(true, "  * [Banana]", "    Ate banana.")));
    expect(story.perform({ op: "loadSave", save: "after-pear" })).toMatchObject({
      ok: true,
      report: { exact: true, chosen: "taken" },
      chose: { index: 2 },
    });
    expect(playOn(story).beats).toEqual(["Ate pear.", "After."]);
  });

  test("stands before the menu where its condition no longer offers the choice made there", (context) => {
    const story = afterPear(context);
    story.edit(mainFile(chosen(false)));
    expect(story.perform({ op: "loadSave", save: "after-pear" })).toMatchObject({
      ok: true,
      report: { exact: false, chosen: "unplaced", warnings: ["The choice made after the saved beat is not offered by its menu now."] },
      chose: null,
    });
    expect(choicesOf(run(story).stop)).toEqual(["Apple"]);
    story.perform({ op: "choose", index: 0 });
    expect(playOn(story).beats).toEqual(["Ate apple.", "After."]);
  });

  test("stands before the menu, with no later beat to go back to, where a line is shown on the way to it now", (context) => {
    const way = (...shown: string[]) =>
      scene(
        ["Before.", "if seen == 0 then", "  & seen = 1", ...shown, "end", "choose", "  * [Apple]", "    Ate apple.", "end", "After."],
        "start",
        ["store seen = 0", ""],
      );
    const story = memoryStory(way(), context);
    expect(runText(story)).toBe("Before.");
    expect(choicesOf(run(story).stop)).toEqual(["Apple"]);
    story.perform({ op: "choose", index: 0 });
    story.perform({ op: "toSave", gameVersion: "", as: "after-apple" });
    story.edit(mainFile(way("  Between.")));
    expect(story.perform({ op: "loadSave", save: "after-apple" })).toMatchObject({
      ok: true,
      report: { beat: 1, beats: 2, exact: false, chosen: "unplaced" },
      chose: null,
    });
    expect(story.perform({ op: "history", as: "loaded" }).beats).toHaveLength(2);
    const played = playOn(story);
    expect(played.beats).toEqual(["Between."]);
    expect(choicesOf(played.stop)).toEqual(["Apple"]);
  });
});

describe("what a save holds of a global that an edit changed", () => {
  test("is its value, where the edit changed the one it begins with", (context) => {
    const coins = (count: number) => scene(["First.", "Second {coins}."], "start", [`store coins = ${count}`, ""]);
    exactAt(context, coins(1), ["First."], coins(2), ["Second 1."]);
  });

  test("is left alone where the edit made the global a constant, and is still there for another that shares it", (context) => {
    const shared = (declared: string, ...first: string[]) =>
      scene([...first, "& alias = K", "First.", "Value {K} {alias.n}."], "start", [declared, "store alias = nil", ""]);
    exactAt(context, shared("store K = nil", "& K = { n = 1 }"), ["First."], shared("const K = 10"), ["Value 10 1."]);
  });
});
