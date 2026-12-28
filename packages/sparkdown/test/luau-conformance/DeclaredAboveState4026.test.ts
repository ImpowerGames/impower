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
