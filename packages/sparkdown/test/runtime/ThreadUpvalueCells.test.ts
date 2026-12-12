import { describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, type RecordingContext } from "./runtimeRecordingHarness";

function chooseFirst(context: RecordingContext, source: string): {
  beforeChoice: string;
  afterChoice: string;
  afterLoad: string;
  errors: string[];
} {
  const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
  const errors = errorMessages.map((m) => `[compile] ${m}`);
  story.onError = (m: string) => errors.push(`[straight] ${m}`);
  const beforeChoice = story.ContinueMaximally();
  expect(story.currentChoices.map((c) => c.text)).toEqual(["Pick"]);
  const savedJson = story.state.ToJson();
  story.ChooseChoiceIndex(0);
  const afterChoice = story.ContinueMaximally();

  const again = makeRuntimeStoryFromSource(source, context).story;
  again.onError = (m: string) => errors.push(`[after load] ${m}`);
  again.state.LoadJson(savedJson);
  expect(again.ContinueMaximally()).toBe("");
  expect(again.currentChoices.map((c) => c.text)).toEqual(["Pick"]);
  again.ChooseChoiceIndex(0);
  const afterLoad = again.ContinueMaximally();
  return { beforeChoice, afterChoice, afterLoad, errors };
}

function straightAndRestored(context: RecordingContext, source: string): {
  straight: string;
  restored: string;
  errors: string[];
} {
  const { story, errorMessages } = makeRuntimeStoryFromSource(source, context);
  const errors = errorMessages.map((m) => `[compile] ${m}`);
  story.onError = (m: string) => errors.push(`[straight] ${m}`);
  const straight = story.ContinueMaximally();

  const { story: saving } = makeRuntimeStoryFromSource(source, context);
  saving.onError = (m: string) => errors.push(`[before save] ${m}`);
  const first = saving.Continue() ?? "";
  const savedJson = saving.state.ToJson();
  const again = makeRuntimeStoryFromSource(source, context).story;
  again.onError = (m: string) => errors.push(`[after load] ${m}`);
  again.state.LoadJson(savedJson);
  const restored = first + again.ContinueMaximally();
  return { straight, restored, errors };
}

describe("closures over variables a `<-` thread also binds", () => {
  test("a closure a `<-` thread makes over its own local keeps that value after the thread ends", (context) => {
    const run = straightAndRestored(context, `store f = nil
scene start
  & local x = 1
  <- side
  First.
  Result {f()}.
  fin
end
scene side
  & local x = 2
  & f = function() return x end
  done
end
`);
    expect(run.errors).toEqual([]);
    expect(run.straight).toBe("First.\nResult 2.\n");
    expect(run.restored).toBe("First.\nResult 2.\n");
  });

  test("a taken choice from a `<-` thread reads the thread's own local its closure captured", (context) => {
    const run = chooseFirst(context, `store f = nil
scene start
  & local x = 1
  <- side
  Main {f()}.
  done
end
scene side
  & local x = 2
  & f = function() return x end
  choose
    * Pick
      & x = 7
      Result {f()}.
      fin
  end
  done
end
`);
    expect(run.errors).toEqual([]);
    expect(run.beforeChoice).toBe("Main 2.\n");
    expect(run.afterChoice).toBe("Pick\nResult 7.\n");
    expect(run.afterLoad).toBe("Pick\nResult 7.\n");
  });

  test("a taken choice from a `<-` thread that declared its own same-named local keeps the parent's variable in the closure", (context) => {
    const run = chooseFirst(context, `store get = nil
scene start
  & local x = 1
  & get = function() return x end
  <- side
  Main {get()}.
  done
end
scene side
  & local x = 2
  choose
    * Pick
      Result {get()} {x}.
      fin
  end
  done
end
`);
    expect(run.errors).toEqual([]);
    expect(run.beforeChoice).toBe("Main 1.\n");
    expect(run.afterChoice).toBe("Pick\nResult 1 2.\n");
    expect(run.afterLoad).toBe("Pick\nResult 1 2.\n");
  });

  test("a choice from a `<-` thread started while an inner local shadows the captured name reads the captured variable", (context) => {
    const run = chooseFirst(context, `store get = nil
scene start
  & local x = "outer"
  & get = function() return x end
  do
    local x = "inner"
    <- side
  end
  done
end
scene side
  Side.
  choose
    * Pick
      Result {get()}.
      fin
  end
  done
end
`);
    expect(run.errors).toEqual([]);
    expect(run.beforeChoice).toBe("Side.\n");
    expect(run.afterChoice).toBe("Pick\nResult outer.\n");
    expect(run.afterLoad).toBe("Pick\nResult outer.\n");
  });

  test("the first line of a `<-` thread started while an inner local shadows the captured name reads the captured variable", (context) => {
    const run = chooseFirst(context, `store get = nil
scene start
  & local x = "outer"
  & get = function() return x end
  do
    local x = "inner"
    <- side
  end
  done
end
scene side
  Side {get()}.
  choose
    * Pick
      Result {get()}.
      fin
  end
  done
end
`);
    expect(run.errors).toEqual([]);
    expect(run.beforeChoice).toBe("Side outer.\n");
    expect(run.afterChoice).toBe("Pick\nResult outer.\n");
    expect(run.afterLoad).toBe("Pick\nResult outer.\n");
  });

  test("the first line of a `<-` thread writes a variable its starter captured", (context) => {
    const run = chooseFirst(context, `store get = nil
store set = nil
scene start
  & local x = "outer"
  & get = function() return x end
  & set = function(v) x = v end
  do
    local x = "inner"
    <- side
  end
  done
end
scene side
  & set("written")
  Side {get()}.
  choose
    * Pick
      Result {get()}.
      fin
  end
  done
end
`);
    expect(run.errors).toEqual([]);
    expect(run.beforeChoice).toBe("Side written.\n");
    expect(run.afterChoice).toBe("Pick\nResult written.\n");
    expect(run.afterLoad).toBe("Pick\nResult written.\n");
  });

  test("a closure called on a `<-` thread binds its captured variable, not a same-named pointer the thread holds at that frame depth", (context) => {
    const run = straightAndRestored(context, `store get = nil
store set = nil
store wrap = nil
store in_thread = false
scene start
  & local x = "wrong"
  & wrap = function(cb)
      local _ = x
      return cb()
    end
  -> host ->
  if in_thread then
    Read {wrap(get)}.
    & wrap(function() set("written") end)
    After {x}.
  end
  done
end
scene host
  & local x = "outer"
  & get = function() return x end
  & set = function(v) x = v end
  <- side
  Host {x}.
  ->->
end
scene side
  & in_thread = true
  ->->
end
`);
    expect(run.errors).toEqual([]);
    expect(run.straight).toBe(
      "Read outer.\nAfter wrong.\nHost written.\nRead written.\nAfter wrong.\n",
    );
    expect(run.restored).toBe(
      "Read outer.\nAfter wrong.\nHost written.\nRead written.\nAfter wrong.\n",
    );
  });

  test("the first line of a `<-` thread reads a variable its starter captured", (context) => {
    const run = chooseFirst(context, `store get = nil
scene start
  & local x = "outer"
  & get = function() return x end
  <- side
  done
end
scene side
  Side {get()}.
  choose
    * Pick
      Result {get()}.
      fin
  end
  done
end
`);
    expect(run.errors).toEqual([]);
    expect(run.beforeChoice).toBe("Side outer.\n");
    expect(run.afterChoice).toBe("Pick\nResult outer.\n");
    expect(run.afterLoad).toBe("Pick\nResult outer.\n");
  });

});

describe("closures over a variable an inner local of the same name shadows", () => {
  test("the closure reads the variable it captured, not the shadowing local", (context) => {
    const run = straightAndRestored(context, `scene start
  & local x = "outer"
  & local get = function() return x end
  First.
  do
    local x = "inner"
    Read {get()}.
  end
  After {get()}.
  fin
end
`);
    expect(run.errors).toEqual([]);
    expect(run.straight).toBe("First.\nRead outer.\nAfter outer.\n");
    expect(run.restored).toBe("First.\nRead outer.\nAfter outer.\n");
  });

  test("the closure writes the variable it captured, not the shadowing local", (context) => {
    const run = straightAndRestored(context, `scene start
  & local x = "outer"
  & local set = function(v) x = v end
  First.
  do
    local x = "inner"
    & set("written")
    Inner {x}.
  end
  Outer {x}.
  fin
end
`);
    expect(run.errors).toEqual([]);
    expect(run.straight).toBe("First.\nInner inner.\nOuter written.\n");
    expect(run.restored).toBe("First.\nInner inner.\nOuter written.\n");
  });

  test("the captured variable's cell stays open when the shadowing block ends", (context) => {
    const run = straightAndRestored(context, `store get = nil
scene start
  do
    local x = "outer"
    get = function() return x end
    First.
    do
      local x = "inner"
    end
    x = "changed"
  end
  Result {get()}.
  fin
end
`);
    expect(run.errors).toEqual([]);
    expect(run.straight).toBe("First.\nResult changed.\n");
    expect(run.restored).toBe("First.\nResult changed.\n");
  });

  test("a closure over the shadowing local gets a cell of its own", (context) => {
    const run = straightAndRestored(context, `scene start
  & local x = "outer"
  & local getOuter = function() return x end
  First.
  do
    local x = "inner"
    local getInner = function() return x end
    x = "inner2"
    Both {getOuter()} {getInner()}.
  end
  fin
end
`);
    expect(run.errors).toEqual([]);
    expect(run.straight).toBe("First.\nBoth outer inner2.\n");
    expect(run.restored).toBe("First.\nBoth outer inner2.\n");
  });
});
