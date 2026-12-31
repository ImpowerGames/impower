import { describe, expect, test } from "vitest";
import type { StopRecord } from "../corpus/caseFormat";
import type { CorpusStory } from "../corpus/CorpusStory";
import { OVER_TYPESCRIPT_VM } from "../vmUnderTest";
import { choicesOf, lines, memoryStory, playOn, run, runText } from "./memoryRecordingHarness";

const choose = (story: CorpusStory, index: number) => story.perform({ op: "choose", index });

const call = (story: CorpusStory, name: string) => story.perform({ op: "call", name, args: [] });

const statusOf = (story: CorpusStory) => story.perform({ op: "standing" }).status;

const globalOf = (story: CorpusStory, name: string) => {
  const read = story.perform({ op: "global", name });
  return read.ok ? read.value : undefined;
};

const menuOf = (stop: StopRecord): string[] => {
  expect(stop.kind).toBe("choices");
  return choicesOf(stop);
};

const played = (story: CorpusStory, index: number): string[] => {
  expect(choose(story, index)).toEqual({ op: "choose", ok: true });
  return playOn(story).beats;
};

describe("a menu", () => {
  test("shows its caption and its choices again each time the story runs, until one is taken", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  Before.",
        "  choose",
        "    Pick one. # caption",
        "    * One # a # b  c",
        "    + Two",
        "      Took two.",
        "  end",
        "  After.",
        "end",
      ),
      context,
    );
    expect(choose(story, 0)).toEqual({ op: "choose", ok: false, failure: { kind: "noMenu" } });
    expect(runText(story)).toBe("Before.");
    const { stop } = story.perform({ op: "run", options: { recordBeatAddresses: true } });
    expect(menuOf(stop)).toEqual(["One", "Two"]);
    expect(stop.kind === "choices" && [stop.caption?.tags, stop.choices[0]?.tags]).toEqual([["caption"], ["a", "b c"]]);
    expect(run(story).stop).toEqual(stop);
    expect(story.perform({ op: "standing" })).toMatchObject({ status: "choosing", at: null });
    expect(choose(story, 2)).toEqual({ op: "choose", ok: false, failure: { kind: "noSuchChoice", choices: 2 } });
    expect(played(story, 1)).toEqual(["Two", "Took two.", "After."]);
    expect(choose(story, 0)).toEqual({ op: "choose", ok: false, failure: { kind: "noMenu" } });
  });

  test("leaves out a choice taken once and one whose condition does not hold, and keeps a sticky one", (context) => {
    const story = memoryStory(
      lines(
        "store asked = 0",
        "function ask()",
        "  asked = asked + 1",
        "  return asked > 2",
        "end",
        "scene start",
        "  label again",
        "  choose",
        "    * Once",
        "    + Always",
        "    if ask() then",
        "      * Late",
        "    end",
        "  end",
        "  -> again",
        "end",
      ),
      context,
    );
    expect(menuOf(run(story).stop)).toEqual(["Once", "Always"]);
    choose(story, 1);
    expect(runText(story)).toBe("Always");
    expect(menuOf(run(story).stop)).toEqual(["Once", "Always"]);
    choose(story, 0);
    expect(runText(story)).toBe("Once");
    expect(menuOf(run(story).stop)).toEqual(["Always", "Late"]);
    choose(story, 1);
    expect(runText(story)).toBe("Late");
    expect(menuOf(run(story).stop)).toEqual(["Always"]);
    expect(globalOf(story, "asked")).toBe(4);
  });

  test("inside a tunnel shows the tunnel's frame, and the choice goes on there and comes back", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  local x = 1",
        "  ->side->",
        "  Back {x}.",
        "end",
        "scene side",
        "  choose",
        "    + Go",
        "      Went.",
        "  end",
        "  ->->",
        "end",
      ),
      context,
    );
    const { stop, standing } = run(story);
    expect(menuOf(stop)).toEqual(["Go"]);
    expect(standing.callDepth).toBe(2);
    expect(story.perform({ op: "stack" }).stack).toEqual(["main.sd:3:3"]);
    expect(played(story, 0)).toEqual(["Go", "Went.", "Back 1."]);
  });

  test("is dropped by a start, by a reset and by an end", (context) => {
    const story = memoryStory(lines("scene start", "  choose", "    + Go", "  end", "end"), context);
    menuOf(run(story).stop);
    story.perform({ op: "start", target: { kind: "beginning" } });
    expect(statusOf(story)).toBe("ready");
    menuOf(run(story).stop);
    story.perform({ op: "reset" });
    expect(statusOf(story)).toBe("ready");
    menuOf(run(story).stop);
    story.perform({ op: "end" });
    expect(statusOf(story)).toBe("stopped");
    expect(choose(story, 0)).toEqual({ op: "choose", ok: false, failure: { kind: "noMenu" } });
  });
});

describe("the thread a choice holds", () => {
  const RAISED_AT_TWO_VALUES = lines(
    "store get = nil",
    "store set = nil",
    "scene start",
    "  local x = 1",
    "  & get = function() return x end",
    "  & set = function(v) x = v end",
    "  choose",
    "    for i = 1, 2 do",
    "      & x = i * 10",
    "      + Raised at {x}",
    "        In {x} {get()} {i}.",
    "        & set(7)",
    "        Then {x} {get()} {i}.",
    "    end",
    "  end",
    "  After {x} {get()}.",
    "end",
  );

  test("holds the locals as they were when it was raised, and a closure made before reads and writes those", (context) => {
    const story = memoryStory(RAISED_AT_TWO_VALUES, context);
    expect(menuOf(run(story).stop)).toEqual(["Raised at 10", "Raised at 20"]);
    expect(played(story, 0)).toEqual(["Raised at 10", "In 10 10 1.", "Then 7 7 1.", "After 7 7."]);
    story.perform({ op: "start", target: { kind: "beginning" } });
    menuOf(run(story).stop);
    expect(played(story, 1)).toEqual(["Raised at 20", "In 20 20 2.", "Then 7 7 2.", "After 7 7."]);
  });

  test("is the forked one's where a fork raised it, whose closures and the flow's then share its variables", (context) => {
    const story = memoryStory(
      lines(
        "store get = nil",
        "store got = nil",
        "function held()",
        "  return get()",
        "end",
        "scene start",
        "  local x = 1",
        "  & get = function() return x end",
        "  <- options",
        "  & x = 5",
        "  Main {x} {get()}.",
        "  -> DONE",
        "  label options",
        "  & x = 2",
        "  & got = function() return x end",
        "  <- deeper",
        "  choose",
        "    + Shallow {x}",
        "      In {x} {get()} {got()}.",
        "  end",
        "  -> DONE",
        "  label deeper",
        "  & x = 3",
        "  choose",
        "    + Deep {x}",
        "      In {x} {get()} {got()}.",
        "      & x = 9",
        "      In {x} {get()} {got()}.",
        "  end",
        "  -> DONE",
        "end",
      ),
      context,
    );
    expect(runText(story)).toBe("Main 5 5.");
    expect(menuOf(run(story).stop)).toEqual(["Deep 3", "Shallow 2"]);
    expect(call(story, "held")).toMatchObject({ values: [5] });
    choose(story, 0);
    expect(call(story, "held")).toMatchObject({ values: [3] });
    expect(playOn(story).beats).toEqual(["Deep 3", "In 3 3 3.", "In 9 9 9."]);
  });

  test("is told from the fork's own by a closure that was made in a fork after the choice was raised", (context) => {
    const story = memoryStory(
      lines(
        "store before = nil",
        "store middle = nil",
        "store late = nil",
        "scene start",
        "  local x = 1",
        "  & before = function() return x end",
        "  <- options",
        "  & x = 5",
        "  -> DONE",
        "  label options",
        "  & x = 2",
        "  <- deeper",
        "  & x = 20",
        "  & middle = function() return x end",
        "  -> DONE",
        "  label deeper",
        "  choose",
        "    for i = 3, 4 do",
        "      & x = i",
        "      if i == 4 then",
        "        & late = function() return x end",
        "      end",
        "      + Go at {x}",
        "        In {x} {before()} {middle()} {late()}.",
        "        & x = 9",
        "        Then {x} {before()} {middle()} {late()}.",
        "    end",
        "  end",
        "  -> DONE",
        "end",
      ),
      context,
    );
    expect(menuOf(run(story).stop)).toEqual(["Go at 3", "Go at 4"]);
    expect(played(story, 0)).toEqual(["Go at 3", "In 3 3 20 4.", "Then 9 9 20 4."]);
    story.perform({ op: "reset" });
    menuOf(run(story).stop);
    expect(played(story, 1)).toEqual(["Go at 4", "In 4 4 20 4.", "Then 9 9 20 9."]);
  });

  test("stays one variable for a closure made before the fork and one made in it, once the scene is left", (context) => {
    const story = memoryStory(
      lines(
        "store get = nil",
        "store set = nil",
        "scene start",
        "  local x = 1",
        "  & get = function() return x end",
        "  <- options",
        "  -> DONE",
        "  label options",
        "  & set = function(v) x = v end",
        "  choose",
        "    + Go",
        "      & set(2)",
        "      In {x} {get()}.",
        "      -> other",
        "  end",
        "end",
        "scene other",
        "  Left {get()}.",
        "  & set(3)",
        "  Then {get()}.",
        "end",
      ),
      context,
    );
    menuOf(run(story).stop);
    expect(played(story, 0)).toEqual(["Go", "In 2 2.", "Left 2.", OVER_TYPESCRIPT_VM ? "Then 2." : "Then 3."]);
  });

  test("counts the scene it goes on in where the story left it, and begins a turn", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  <- options",
        "  ->side->",
        "end",
        "scene side",
        "  Side.",
        "  ->->",
        "end",
        "scene options",
        "  choose",
        "    + Go",
        "      {count.visits(-> options)} {count.visits(-> side)} {count.visits(-> start)} {count.turns(-> side)} {count.turns(-> options)}",
        "  end",
        "end",
      ),
      context,
    );
    expect(runText(story)).toBe("Side.");
    menuOf(run(story).stop);
    expect(played(story, 0)).toEqual(["Go", "2 1 1 1 0"]);
  });

  test("counts the scene a fork raised it in where the story runs out as soon as the fork has ended", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  <- options",
        "end",
        "scene options",
        "  choose",
        "    + Go",
        "      {count.visits(-> options)} {count.visits(-> start)}",
        "  end",
        "end",
      ),
      context,
    );
    menuOf(run(story).stop);
    expect(played(story, 0)).toEqual(["Go", "2 1"]);
  });
});

describe("a fallback choice", () => {
  test("is taken by itself, on the same line and in the same turn, once nothing else is left", (context) => {
    const story = memoryStory(
      lines(
        "scene start",
        "  label again",
        "  choose",
        "    * One",
        "    * ->",
        "      Fell back {count.turns(-> start)}.",
        "      -> again",
        "    + ->",
        "      Sticky {count.turns(-> start)}.",
        "      -> DONE",
        "  end",
        "  -> again",
        "end",
      ),
      context,
    );
    expect(menuOf(run(story).stop)).toEqual(["One"]);
    expect(played(story, 0)).toEqual(["One", "Fell back 1.", "Sticky 1."]);
  });
});

describe("a call from outside while a menu shows", () => {
  const STORY = lines(
    "store log = \"\"",
    "function fine()",
    "  return 1",
    "end",
    "function broken()",
    "  local t = nil",
    "  return t.x",
    "end",
    "scene start",
    "  Hi.",
    "  choose",
    "    + Go",
    "      Went.",
    "  end",
    "end",
    "scene other",
    "  choose",
    "    + X",
    "    + ->",
    "      & log = log .. \"x\"",
    "  end",
    "end",
    "scene falls",
    "  choose",
    "    + ->",
    "      & log = log .. \"f\"",
    "  end",
    "end",
    "scene deep",
    "  ->inner->",
    "  & log = log .. \"d\"",
    "end",
    "scene inner",
    "  choose",
    "    + ->",
    "      & log = log .. \"i\"",
    "  end",
    "  ->->",
    "end",
  );

  test("leaves the menu as it is, drops the choices of a scene it calls, and follows a fallback inside its tunnel", (context) => {
    const story = memoryStory(STORY, context);
    run(story);
    const { stop } = run(story);
    menuOf(stop);
    expect(call(story, "fine")).toMatchObject({ ok: true, values: [1] });
    expect(call(story, "other")).toMatchObject({ ok: true, values: [] });
    expect(call(story, "falls")).toMatchObject({ ok: true, values: [] });
    expect(globalOf(story, "log")).toBe("");
    expect(call(story, "deep")).toMatchObject({ ok: true, values: [] });
    expect(globalOf(story, "log")).toBe("id");
    expect(run(story).stop).toEqual(stop);
    expect(played(story, 0)).toEqual(["Go", "Went."]);
  });

  test("stops the story when the function raises an error, as it does between two lines", (context) => {
    const story = memoryStory(STORY, context);
    run(story);
    expect(call(story, "broken").ok).toBe(false);
    expect(statusOf(story)).toBe("stopped");
    story.perform({ op: "reset" });
    run(story);
    menuOf(run(story).stop);
    expect(call(story, "broken").ok).toBe(false);
    expect(statusOf(story)).toBe("stopped");
    expect(choose(story, 0)).toEqual({ op: "choose", ok: false, failure: { kind: "noMenu" } });
  });
});
