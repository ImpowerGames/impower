import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { StoryRefs } from "../../src/ts-vm/storyVm/StoryRefs";
import { setVariableIn, variablesOf } from "../../src/ts-vm/storyVm/debugView";
import { programSession, recordedScript } from "../program/programHarness";
import { programListing } from "../programListing";
import { closureIn, inBranch, play, played, quiet, rootOf, textOf } from "./flowBodies";

const HELD = [
  "store f = nil",
  "scene start",
  "  local a = 1",
  "  First {a}.",
  "  branch B",
  "    if true then",
  "      & f = function() return a end",
  "    end",
  "    Built {tostring(f())} {a}.",
  "    Again {tostring(f())} {a}.",
  "  end",
  "  local a = 2",
  "  Below {a}.",
  "  -> B",
  "end",
];

const listedIn = (story: ProgramStory) => {
  const thread = story.state.callStack.currentThread.threadIndex;
  return variablesOf(story, { kind: "frame", thread, frame: 0 }, new StoryRefs())!;
};

const stoppedBelow = () => {
  const story = new ProgramStory(rootOf(textOf(HELD)));
  quiet(() => story.Continue());
  quiet(() => story.Continue());
  return story;
};

const deleteLocal = (story: ProgramStory, key: string) => {
  for (const { temporaryScopes } of story.state.callStack.elements) {
    for (const scope of temporaryScopes) scope.delete(key);
  }
};

describe("a local declared twice in a scene, saved and loaded (I-4026)", () => {
  test.for([
    ["before the later local", 1, ["Below 2.", "Built 1 1.", "Again 1 1."]],
    ["below the later local", 2, ["Built 1 1.", "Again 1 1."]],
    ["once the closure is built", 3, ["Again 1 1."]],
  ] as const)("keeps both from a save written %s", ([, beats, rest], context) => {
    const story = quiet(() => recordedScript(textOf(HELD), context));
    story.onError = () => {};
    for (let beat = 0; beat < beats; beat++) quiet(() => story.Continue());
    const save = quiet(() => story.state.toJson());
    const loaded = quiet(() => recordedScript(textOf(HELD), context));
    quiet(() => loaded.state.LoadJson(save));
    expect(played(loaded)).toEqual({ texts: rest, errors: [] });
  });

  test("reads the one local a save from before this rule holds", () => {
    const story = stoppedBelow();
    deleteLocal(story, "a~1");
    expect(played(story)).toEqual({ texts: ["Built 1 1.", "Again 1 1."], errors: [] });
  });

  test("shows a debugger one variable, the later one, and sets it", () => {
    const story = stoppedBelow();
    expect(listedIn(story)).toEqual([{ name: "a", value: { kind: "value", value: 2 } }]);
    const thread = story.state.callStack.currentThread.threadIndex;
    expect(setVariableIn(story, { kind: "frame", thread, frame: 0 }, "a", 7)).toEqual({ ok: true });
    expect(listedIn(story)).toEqual([{ name: "a", value: { kind: "value", value: 7 } }]);
    expect(played(story).texts).toEqual(["Built 1 1.", "Again 1 1."]);
  });
});

describe("a branch entered from another scene, whose scene has run none of its locals (I-4026)", () => {
  const entering = (stores: string[], body: string[]) => [
    ...stores,
    "scene start",
    "  -> home.B",
    "end",
    "scene home",
    "  local a = 1",
    "  local a = 2",
    "  branch B",
    ...body.map((line) => `    ${line}`),
    "  end",
    "  local a = 3",
    "  -> B",
    "end",
  ];

  test("writes the name it reads", (context) => {
    const script = entering([], ["Got {tostring(a)}.", "& a = 9", "Now {a} {(function() return a end)()}."]);
    expect(play(script, context)).toEqual({ texts: ["Got nil.", "Now 9 9."], errors: [] });
  });

  test("leaves no variable of another name behind", () => {
    const story = new ProgramStory(rootOf(textOf(entering([], ["& a = 9", "Now {a}."]))));
    played(story);
    expect([...story.state.variablesState.globalEntries.keys()].filter((name) => name.includes("~"))).toEqual([]);
  });

  test("reads the store of the name", (context) => {
    const script = entering(["store a = 5"], ["Got {a}.", "& a = 9", "Now {a}."]);
    expect(play(script, context)).toEqual({ texts: ["Got 5.", "Now 9."], errors: [] });
  });
});

describe("a jump into a branch past the branch's own local (I-4026)", () => {
  const skipping = (above: string[], stores: string[] = []) => [
    ...stores,
    "scene start",
    ...above,
    "  branch b",
    "    local a = 10",
    "    Ran {a}.",
    "    label past",
    "    Got {tostring(a)} {tostring((function() return a end)())}.",
    "  end",
    "  local a = 2",
    "  -> b.past",
    "end",
  ];

  test("means the local above the branch, not one below it", (context) => {
    expect(play(skipping(["  local a = 1"]), context)).toEqual({ texts: ["Got 1 1."], errors: [] });
  });

  test("writes the global where no local is above the branch", (context) => {
    const script = [
      "store a = 7",
      "scene start",
      "  branch b",
      "    local a = 10",
      "    label past",
      "    & a = 8",
      "    Got {a}.",
      "    -> last",
      "  end",
      "  local a = 2",
      "  -> b.past",
      "end",
      "scene last",
      "  Store {a}.",
      "end",
    ];
    expect(play(script, context)).toEqual({ texts: ["Got 8.", "Store 8."], errors: [] });
  });

  test("means the global where no local is above the branch", (context) => {
    expect(play(skipping([], ["store a = 7"]), context)).toEqual({ texts: ["Got 7 7."], errors: [] });
  });
});

describe("a jump past a local reads what is above it, not a local of the name elsewhere in the scene (I-4026)", () => {
  const STORE = "store a = 7";
  const COUNT = "  local n = 0";
  const skipped = (name: string) => [`    label ${name}`, "    Got {tostring(a)} {tostring((function() return a end)())}.", "    & n = n + 1"];
  const again = (label: string) => ["  if n < 2 then", `    -> ${label}`, "  end"];

  test.for<[string, string[], string[]]>([
    [
      "in an `if` above a later local",
      [STORE, "scene start", COUNT, "  if true then", "    local a = 1", ...skipped("past"), "  end", "  local a = 2", ...again("past"), "end"],
      ["Got 1 1.", "Got 7 7."],
    ],
    [
      "in an `if` between two locals",
      ["scene start", "  local a = 0", COUNT, "  if true then", "    local a = 1", ...skipped("past"), "  end", "  local a = 2", ...again("past"), "end"],
      ["Got 1 1.", "Got 0 0."],
    ],
    [
      "in a `do` block of an `if`, above a later local of the `if`",
      [
        STORE,
        "scene start",
        COUNT,
        "  if true then",
        "    do",
        "      local a = 1",
        ...skipped("past").map((line) => `  ${line}`),
        "    end",
        "    local a = 2",
        ...again("past").map((line) => `  ${line}`),
        "  end",
        "end",
      ],
      ["Got 1 1.", "Got 7 7."],
    ],
    [
      "from a block beside it that declares the name",
      [STORE, "scene start", COUNT, "  if true then", "    local a = 1", ...skipped("past"), "  end", "  if n < 2 then", "    local a = 5", "    Beside {a}.", "    -> past", "  end", "end"],
      ["Got 1 1.", "Beside 5.", "Got 7 7."],
    ],
    [
      "in a story alternator's arm, from the arm beside it",
      [STORE, "scene start", COUNT, "  cycle", "  | One.", "    & local a = 1", "    Beside {a}.", "    -> past", "  | Two.", "    & local a = 3", ...skipped("past"), "  end", "end"],
      ["One.", "Beside 1.", "Got 7 7."],
    ],
    [
      "from a branch beside it that declares the name",
      [STORE, "scene start", "  -> one", "  branch one", "    local a = 1", "    One {a}.", "    -> two.past", "  end", "  branch two", "    local a = 3", "    label past", "    Got {tostring(a)}.", "  end", "end"],
      ["One 1.", "Got 7."],
    ],
    [
      "past a branch's parameter, above a local",
      [STORE, "scene start", "  branch b(a)", "    In {a}.", "    label past", "    Got {tostring(a)}.", "  end", "  local a = 2", "  -> b.past", "end"],
      ["Got 7."],
    ],
    [
      "past a branch's parameter, between two locals",
      ["scene start", "  local a = 1", "  branch b(a)", "    In {a}.", "    label past", "    Got {tostring(a)}.", "  end", "  local a = 2", "  -> b.past", "end"],
      ["Got 1."],
    ],
    [
      "past a branch's parameter, between a scene's parameter and its local",
      [
        "scene start",
        "  -> shop(1)",
        "end",
        "scene shop(a)",
        "  local first = function() return a end",
        "  local a = 2",
        "  local second = function() return a end",
        "  branch b(a)",
        "    In {a}.",
        "    label past",
        "    Got {a} {(function() return a end)()}.",
        "    & a = 9",
        "    Now {a} {first()} {second()}.",
        "  end",
        "  -> b.past",
        "end",
      ],
      ["Got 2 2.", "Now 9 1 9."],
    ],
    [
      "past a branch's local to the branch's parameter, not a scene's local above",
      [
        "scene start",
        "  -> shop(1)",
        "end",
        "scene shop(a)",
        "  local a = 2",
        "  -> b(10)",
        "  branch b(a)",
        "    -> past",
        "    local a = 5",
        "    label past",
        "    Got {a} {(function() return a end)()}.",
        "  end",
        "end",
      ],
      ["Got 10 10."],
    ],
  ])("%s", ([, script, texts], context) => {
    expect(play(script, context)).toEqual({ texts, errors: [] });
  });

  test("and a branch's parameter keeps its own value between two locals", (context) => {
    const script = ["scene start", "  local a = 1", "  branch b(a)", "    In {a}.", "    & a = 20", "    Now {a} {(function() return a end)()}.", "    ->->", "  end", "  local a = 2", "  -> b(10) ->", "  Back {a}.", "end"];
    expect(play(script, context)).toEqual({ texts: ["In 10.", "Now 20 20.", "Back 2."], errors: [] });
  });
});

describe("a call of a library's function in a branch above a local with the library's name (I-4026)", () => {
  const LOCAL = "  local math = { max = function() return 9 end, pi = 3 }";
  const calling = ["scene start", "  branch b", "    Got {math.max(1, 2)} {math.pi > 3}.", "  end", LOCAL, "  -> b", "end"];

  test("calls the store of the name", (context) => {
    const store = "store math = { max = function() return 99 end, pi = 1 }";
    expect(play([store, ...calling], context)).toEqual({ texts: ["Got 99 false."], errors: [] });
  });

  test("calls the library where another scene would set the name", (context) => {
    const other = ["scene other", "  & math = { max = function() return 99 end, pi = 1 }", "end"];
    expect(play([...calling, ...other], context)).toEqual({ texts: ["Got 2 true."], errors: [] });
  });

  test("calls the local above the branch", (context) => {
    const above = ["scene start", LOCAL, ...calling.slice(1, 4), "  local math = nil", "  -> b", "end"];
    expect(play(above, context)).toEqual({ texts: ["Got 9 false."], errors: [] });
  });
});

describe("an incremental compile of a scene that declares a name twice (I-4026)", () => {
  const closures = textOf(
    inBranch(closureIn(["if true then"], ["end"], "& "), ["local a = 1", "local b = 3"], ["local a = 2"]),
  );
  const plain = textOf([
    "scene start",
    "  -> S(7)",
    "end",
    "scene S(p)",
    "  local b = 3",
    "  branch B",
    "    Got {tostring(a)}.",
    "    ->->",
    "  end",
    "  local a = 2",
    "  -> B ->",
    "  Then {a}.",
    "end",
  ]);

  const EDITS: [name: string, base: string, edits: [string, string][], expected: string[]][] = [
    ["a local inserted above a closure's", closures, [["local b = 3", "local b = 3\n  local a = 4"]], ["Got 4."]],
    ["the local below a closure removed", closures, [["  local a = 2\n", ""]], ["Got 1."]],
    ["that local written again", closures, [["  local a = 2\n", ""], ["  -> B", "  local a = 2\n  -> B"]], ["Got 1."]],
    ["the closure's read changed and restored", closures, [["return a", "return b"], ["return b", "return a"]], ["Got 1."]],
    ["the closure's read changed", closures, [["return a", "return b"]], ["Got 3."]],
    ["a local inserted above a plain read", plain, [["local b = 3", "local a = 3"]], ["Got 3.", "Then 2."]],
    ["that local renamed back", plain, [["local b = 3", "local a = 3"], ["local a = 3", "local b = 3"]], ["Got nil.", "Then 2."]],
    ["a parameter given the name", plain, [["scene S(p)", "scene S(a)"]], ["Got 7.", "Then 2."]],
    ["the parameter renamed back", plain, [["scene S(p)", "scene S(a)"], ["scene S(a)", "scene S(p)"]], ["Got nil.", "Then 2."]],
    ["a store given the name", plain, [["scene start", "store a = 5\nscene start"]], ["Got 5.", "Then 2."]],
  ];

  test.each(EDITS)("plays what a cold compile plays with %s", (_, base, edits, expected) => {
    const session = programSession(base);
    let root = session.root;
    for (const [before, after] of edits) root = session.edit(before, after);
    const cold = rootOf(session.text);
    expect(programListing(root)).toEqual(programListing(cold));
    expect(played(new ProgramStory(root))).toEqual(played(new ProgramStory(cold)));
    expect(played(new ProgramStory(root)).texts).toEqual(expected);
  });
});
