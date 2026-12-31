import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import {
  collectDiagnostics,
  makeRuntimeStoryFromSource,
} from "./runtimeRecordingHarness";
import { programListing } from "../programListing";
import { coded, reportText } from "../reportText";
import { isUnresolved } from "../missingNames";

const storyOpeningWith = (name: string) => `scene start
  -> ${name}
end
scene ${name}
  Hello from ${name}.
  fin

end
`;

const URI = "inmemory:///main.sd";

const scriptFile = (text: string, version: number) => ({
  uri: URI,
  type: "script" as const,
  name: "main",
  ext: "sd",
  text,
  version,
  languageId: "sparkdown",
});

function compileUnseeded(text: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [scriptFile(text, 1)] });
  return compiler.compile({ textDocument: { uri: URI } }).program;
}

function messagesOf(program: { diagnostics?: Record<string, any[]> }) {
  return Object.values(program.diagnostics ?? {})
    .flat()
    .map((d) => (reportText(d)));
}

function redefinitionsOf(program: { diagnostics?: Record<string, any[]> }) {
  return Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ code }) => code)
    .filter((code) => /^redefin/.test(code));
}

function collisionsOf(program: { diagnostics?: Record<string, any[]> }) {
  return Object.values(program.diagnostics ?? {})
    .flat()
    .filter((d) => /builtin[ -]global/.test(reportText(d)))
    .map((d) => ({
      message: reportText(d),
      start: d.range.start,
      end: d.range.end,
    }))
    .sort((a, b) => (a.message < b.message ? -1 : a.message > b.message ? 1 : 0));
}

const SCENE_MESSAGE = (name: string) =>
  coded("builtin-global-name", { name });
const DIVERT_MESSAGE = (name: string) =>
  `\`${name}\` is a builtin global, so this divert binds to it and cannot reach a scene, branch, or label named \`${name}\``;
const DIVERT_WARNING = (name: string) =>
  `\`${name}\` is a builtin global; unless the \`${name}\` this divert reads holds a divert target when it runs, the divert binds to the builtin and cannot reach a scene, branch, or label named \`${name}\``;

describe("targets named after prelude entries that are not runtime globals", () => {
  test.for(["main", "loading", "red", "title", "text", "assets"])(
    "`-> %s` reaches the scene of that name",
    (name, context) => {
      const ctx = makeRuntimeStoryFromSource(storyOpeningWith(name), context);
      expect(ctx.errorMessages).toEqual([]);
      expect(ctx.story.ContinueMaximally()).toBe(`Hello from ${name}.\n`);
    },
  );

  test("the divert is emitted as a direct path, not a variable divert", (context) => {
    const ctx = makeRuntimeStoryFromSource(storyOpeningWith("main"), context);
    const listing = programListing(ctx.root);
    expect(listing).toContain('JumpSym "main"');
    expect(listing.filter((line) => line.startsWith("JumpVar"))).toEqual([]);
  });

  test("a scene may still be reached from a later divert, not only the opening one", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  First.
  -> main

end
scene main
  Second.
  fin

end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("First.\nSecond.\n");
  });

  test("a label may take such a name too", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  label main
  Hi.
  & i = i + 1
  if i < 2 then
    -> main
  end
  fin

end
store i = 0
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Hi.\nHi.\n");
  });
});

describe("the markers still make references to the builtins resolve", () => {
  test("`game.loading.percent` and `config.assets.predict_distance` compile clean", () => {
    const program = compileUnseeded(`replace layout loading {
  body {
    text "Loading {game.loading.percent}% ahead {config.assets.predict_distance}"
  }
}

scene start
  & local ahead = 1 + config.assets.predict_distance
  Hi.
  fin

end
`);
    expect(program.chunks).toBeTruthy();
    expect(messagesOf(program).filter((m) => isUnresolved(m))).toEqual([]);
  });

  test("a bare instance name is not a global: `assets.predict_distance` warns", () => {
    const program = compileUnseeded(`replace layout loading {
  body {
    text "Ahead {assets.predict_distance}"
  }
}

scene start
  Hi.
  fin

end
`);
    expect(
      messagesOf(program).some((m) =>
        m.includes(coded("unresolved-path", { path: "assets.predict_distance" })),
      ),
    ).toBe(true);
  });
});

describe("an authored define may take a builtin's name in an unseeded compile", () => {
  test("a root override replaces the marker and compiles", () => {
    const program = compileUnseeded(`define game {
  loading = { percent = 5 }
}

scene start
  {game.loading.percent}
  fin

end
`);
    expect(redefinitionsOf(program)).toEqual(["redefined-builtin"]);
    expect(program.chunks).toBeTruthy();
    expect(messagesOf(program).filter((m) => m.includes("Duplicate identifier"))).toEqual([]);
    expect(messagesOf(program).filter((m) => isUnresolved(m))).toEqual([]);
  });

  test("a leaf-instance override keeps its scoped key", () => {
    const program = compileUnseeded(`define color.red {
  value = "rgb(1,2,3)"
}

scene start
  Hi.
  fin

end
`);
    expect(redefinitionsOf(program)).toEqual(["redefined-builtin"]);
    const listing = programListing(program.chunks);
    expect(listing.some((line) => /^SetVar \$color_red\b/.test(line))).toBe(true);
    expect(listing.join("\n")).not.toContain("$color_$color_red");
    expect(messagesOf(program).filter((m) => m.includes("Duplicate identifier"))).toEqual([]);
  });

  test("a dual-typed name used as a type still produces a program", () => {
    const program = compileUnseeded(`define synth.character {
  wave = "sine"
}

define character.alice {
  name = "Alice"
}

scene start
  choose
    * A
      -> a
  end
end

scene a
  Chose A.
  fin

end
`);
    expect(redefinitionsOf(program)).toEqual(["redefined-builtin"]);
    expect(program.chunks).toBeTruthy();
    expect(messagesOf(program).filter((m) => m.includes("Duplicate identifier"))).toEqual([]);
  });
});

describe("scenes and functions named after real builtin globals", () => {
  test.each(["game", "config", "mixer", "world"])(
    "`scene %s` is reported as colliding with a builtin global",
    (name) => {
      const { errorMessages } = collectDiagnostics(storyOpeningWith(name));
      expect(errorMessages).toContain(SCENE_MESSAGE(name));
    },
  );

  test("the scene's report covers its name, and the opening divert is reported too", () => {
    const program = compileUnseeded(storyOpeningWith("game"));
    expect(collisionsOf(program)).toEqual([
      {
        message: DIVERT_MESSAGE("game"),
        start: { line: 1, character: 5 },
        end: { line: 1, character: 9 },
      },
      {
        message: SCENE_MESSAGE("game"),
        start: { line: 3, character: 6 },
        end: { line: 3, character: 10 },
      },
    ]);
  });

  test("a function's report covers its name, not its body", () => {
    const program = compileUnseeded(`function game()
  local x = 1
  return x
end
scene start
  Hi.
  fin

end
`);
    expect(
      collisionsOf(program)
        .filter((c) => c.message === SCENE_MESSAGE("game"))
        .map((c) => [c.start, c.end]),
    ).toEqual([
      [
        { line: 0, character: 9 },
        { line: 0, character: 13 },
      ],
    ]);
  });

  test("both of two scenes sharing a builtin's name are reported", () => {
    const program = compileUnseeded(`scene start
  -> game
end
scene game
  A.
  fin

end
scene game
  B.
  fin

end
`);
    expect(
      collisionsOf(program)
        .filter((c) => c.message === SCENE_MESSAGE("game"))
        .map((c) => c.start.line),
    ).toEqual([3, 8]);
  });

  test("a scene still named after a builtin global is reported when an authored define took the marker's slot", () => {
    const program = compileUnseeded(`define game {
  loading = { percent = 5 }
}

scene start
  -> game
end
scene game
  Hi.
  fin

end
`);
    expect(redefinitionsOf(program)).toEqual(["redefined-builtin"]);
    expect(collisionsOf(program).map((c) => c.message)).toEqual([
      DIVERT_MESSAGE("game"),
      SCENE_MESSAGE("game"),
    ]);
  });

  test("a scene with an unrelated name draws no such diagnostic", () => {
    const { errorMessages } = collectDiagnostics(storyOpeningWith("intro"));
    expect(errorMessages).toEqual([]);
  });
});

describe("diverts captured by a builtin global", () => {
  test("a bare divert to a label named after a builtin global is reported at the divert", () => {
    const program = compileUnseeded(`scene start
  label game
  Hi.
  -> game

end
`);
    expect(collisionsOf(program)).toEqual([
      {
        message: DIVERT_MESSAGE("game"),
        start: { line: 3, character: 5 },
        end: { line: 3, character: 9 },
      },
    ]);
  });

  test("a bare divert to a branch named after a builtin global is reported, even under an authored override", () => {
    const program = compileUnseeded(`define game {
  loading = { percent = 5 }
}

scene start
  Hi.
  -> game
  branch game
    Nested.
    fin
  end
end
`);
    expect(redefinitionsOf(program)).toEqual(["redefined-builtin"]);
    expect(collisionsOf(program)).toEqual([
      {
        message: DIVERT_MESSAGE("game"),
        start: { line: 6, character: 5 },
        end: { line: 6, character: 9 },
      },
    ]);
  });

  test("a label that is only a gather anchor draws no diagnostic", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  -> s
end
scene s
  Before.
  label world
  After.
  fin

end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Before.\nAfter.\n");
  });

  test("a branch reached by its qualified path draws no diagnostic", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  -> s.world
end
scene s
  branch world
    Nested.
    fin
  end
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Nested.\n");
  });

  test("the report sits on the divert's target, not on the same word earlier in the line", () => {
    const program = compileUnseeded(`scene start
  choose
    + Play game -> game
  end

end
`);
    expect(collisionsOf(program).map((c) => [c.start, c.end])).toEqual([
      [
        { line: 2, character: 19 },
        { line: 2, character: 23 },
      ],
    ]);
  });

  test("a call-form divert (`-> game(5)`) is reported on its target", () => {
    const program = compileUnseeded(`scene start
  -> game(5)

end
`);
    expect(collisionsOf(program).map((c) => [c.start, c.end])).toEqual([
      [
        { line: 1, character: 5 },
        { line: 1, character: 9 },
      ],
    ]);
  });

  test("two diverts to the same builtin global on one line are both reported", () => {
    const program = compileUnseeded(`scene start
  -> game -> game

end
`);
    expect(collisionsOf(program).map((c) => c.start.character)).toEqual([5, 13]);
  });

  test("a Luau call to a builtin global's name is not a divert and draws no divert report", () => {
    const program = compileUnseeded(`scene start
  & local c = color("red")
  Hi.
  fin

end
`);
    expect(collisionsOf(program)).toEqual([]);
  });

  test("a parameter of an enclosing scene used from a branch it diverts to is a warning, and the story runs", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  -> go(-> there)

end
scene go(game)
  -> inner
  branch inner
    -> game
  end
end
scene there
  Arrived.
  fin

end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.warningMessages).toContain(DIVERT_WARNING("game"));
    expect(ctx.story.ContinueMaximally()).toBe("Arrived.\n");
  });

  test("a local declared in a sibling branch of the same scene leaves the report an error", () => {
    const program = compileUnseeded(`scene start
  -> s
end
scene s
  -> s.one
  branch one
    & local game = -> there
    -> s.two
  end
  branch two
    -> game
  end
end
scene there
  Arrived.
  fin

end
`);
    const all: any[] = Object.values(program.diagnostics ?? {}).flat();
    const reports = all.filter((d) => /builtin[ -]global/.test(reportText(d)));
    expect(reports.map((d) => [d.severity, d.range.start])).toEqual([
      [1, { line: 10, character: 7 }],
    ]);
    expect(String(reports[0].message?.value)).toBe(DIVERT_MESSAGE("game"));
  });

  test("a local declared after the divert in the same flow is a warning, not silence", () => {
    const program = compileUnseeded(`scene start
  -> s
end
scene s
  -> game
  & local game = -> there
  fin

end
scene there
  Arrived.
  fin

end
`);
    const all: any[] = Object.values(program.diagnostics ?? {}).flat();
    const reports = all.filter((d) => /builtin[ -]global/.test(reportText(d)));
    expect(reports.map((d) => [d.severity, d.range.start])).toEqual([
      [2, { line: 4, character: 5 }],
    ]);
  });

  test("a local of an enclosing scene used from its branch leaves the report an error", () => {
    const source = `scene start
  -> s
end
scene s
  & local game = -> there
  -> s.inner
  branch inner
    -> game
  end
end
scene there
  Arrived.
  fin

end
`;
    const all: any[] = Object.values(compileUnseeded(source).diagnostics ?? {}).flat();
    expect(
      all.filter((d) => /builtin[ -]global/.test(reportText(d))).map((d) => d.severity),
    ).toEqual([1]);
  });

  test("a divert inside a nested closure does not see the enclosing function's local", () => {
    const program = compileUnseeded(`scene start
  & outer()
  fin

end
function outer()
  local game = -> there
  local inner = function()
    local x = -> game
    return x
  end
  return inner
end
scene game
  Game.
  fin

end
scene there
  Arrived.
  fin

end
`);
    expect(collisionsOf(program).map((c) => c.message)).toEqual([
      DIVERT_MESSAGE("game"),
      SCENE_MESSAGE("game"),
    ]);
  });

  test("a local inside a nested function does not exempt a divert in the enclosing function", () => {
    const program = compileUnseeded(`scene start
  & outer()
  fin

end
function outer()
  local inner = function()
    local game = -> there
    return 1
  end
  local f = -> game
  return f
end
scene game
  Game.
  fin

end
scene there
  Arrived.
  fin

end
`);
    expect(collisionsOf(program).map((c) => c.message)).toEqual([
      DIVERT_MESSAGE("game"),
      SCENE_MESSAGE("game"),
    ]);
  });

  test("a dotted divert target in an expression keeps its segments in source order", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  & local f = -> there.inner
  -> f

end
scene there
  branch inner
    Arrived.
    fin
  end
end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.story.ContinueMaximally()).toBe("Arrived.\n");
  });

  test("an assignment to the builtin's name in the flow is a warning, and the story runs", (context) => {
    const source = `scene start
  -> s
end
scene s
  & game = -> there
  -> game

end
scene there
  Arrived.
  fin

end
`;
    const ctx = makeRuntimeStoryFromSource(source, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.warningMessages).toContain(DIVERT_WARNING("game"));
    expect(ctx.story.ContinueMaximally()).toBe("Arrived.\n");
  });

  test("an assignment to the builtin's name in another scene is a warning, and the story runs", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  -> s
end
scene s
  & game = -> there
  -> t

end
scene t
  -> game

end
scene there
  Arrived.
  fin

end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.warningMessages).toContain(DIVERT_WARNING("game"));
    expect(ctx.story.ContinueMaximally()).toBe("Arrived.\n");
  });

  test("an assignment to the builtin's name inside a closure is a warning, and the story runs", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  -> s
end
scene s
  & local f = function()
      game = -> there
    end
  & f()
  -> game

end
scene there
  Arrived.
  fin

end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.warningMessages).toContain(DIVERT_WARNING("game"));
    expect(ctx.story.ContinueMaximally()).toBe("Arrived.\n");
  });

  test("an assignment to a parameter of the builtin's name elsewhere does not soften the report", (context) => {
    const source = `scene start
  -> s
end
scene s
  -> game

end
function pick(game)
  game = 1
  return game
end
scene there
  Arrived.
  fin

end
`;
    expect(collisionsOf(compileUnseeded(source)).map((c) => c.message)).toEqual([
      DIVERT_MESSAGE("game"),
    ]);
    const ctx = makeRuntimeStoryFromSource(source, context);
    const runtimeErrors: string[] = [];
    ctx.story.onError = (message) => {
      runtimeErrors.push(message);
    };
    expect(ctx.story.ContinueMaximally()).toBe("");
    expect(runtimeErrors.join("\n")).toContain("could not be found (game)");
  });

  test("a nested local function named after the builtin does not soften the report", () => {
    const source = `scene start
  -> s
end
scene s
  -> color

end
function outer()
  local function color()
    return 1
  end
  return color()
end
scene there
  Arrived.
  fin

end
`;
    expect(collisionsOf(compileUnseeded(source)).map((c) => c.message)).toEqual([
      DIVERT_MESSAGE("color"),
    ]);
  });

  test("a nested function statement named after the builtin writes the global, so the report is a warning", () => {
    const source = `scene start
  -> s
end
scene s
  -> color

end
function outer()
  function color()
    return 1
  end
  return color()
end
scene there
  Arrived.
  fin

end
`;
    expect(collisionsOf(compileUnseeded(source)).map((c) => c.message)).toEqual([
      DIVERT_WARNING("color"),
    ]);
  });

  test("a closure that only reads the builtin's name does not soften the report", (context) => {
    const source = `scene start
  -> s
end
scene s
  & local f = function()
      local q = game
      return q
    end
  & f()
  -> game

end
scene there
  Arrived.
  fin

end
`;
    expect(collisionsOf(compileUnseeded(source)).map((c) => c.message)).toEqual([
      DIVERT_MESSAGE("game"),
    ]);
    const ctx = makeRuntimeStoryFromSource(source, context);
    const runtimeErrors: string[] = [];
    ctx.story.onError = (message) => {
      runtimeErrors.push(message);
    };
    expect(ctx.story.ContinueMaximally()).toBe("");
    expect(runtimeErrors.join("\n")).toContain("could not be found (game)");
  });

  test("`target not found` covers the whole path now that its identifiers carry positions", () => {
    const program = compileUnseeded(`scene start
  -> start.nowhere

end
`);
    const notFound = Object.values(program.diagnostics ?? {})
      .flat()
      .filter((d: any) => reportText(d).includes("target not found"))
      .map((d: any) => [d.range.start, d.range.end]);
    expect(notFound).toEqual([
      [
        { line: 1, character: 5 },
        { line: 1, character: 18 },
      ],
    ]);
  });

  test("a parameter of the divert's own flow is a warning, and the story runs when entered at the head", (context) => {
    const ctx = makeRuntimeStoryFromSource(`scene start
  -> go(-> there)

end
scene go(game)
  -> game

end
scene there
  Arrived.
  fin

end
`, context);
    expect(ctx.errorMessages).toEqual([]);
    expect(ctx.warningMessages).toContain(DIVERT_WARNING("game"));
    expect(ctx.story.ContinueMaximally()).toBe("Arrived.\n");
  });

  test("the report follows range edits on one compiler", () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [scriptFile(storyOpeningWith("intro"), 1)] });
    expect(
      collisionsOf(compiler.compile({ textDocument: { uri: URI } }).program),
    ).toEqual([]);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        {
          range: { start: { line: 1, character: 5 }, end: { line: 1, character: 10 } },
          text: "game",
        },
        {
          range: { start: { line: 3, character: 6 }, end: { line: 3, character: 11 } },
          text: "game",
        },
      ],
    });
    expect(
      collisionsOf(compiler.compile({ textDocument: { uri: URI } }).program).map(
        (c) => c.message,
      ),
    ).toEqual([DIVERT_MESSAGE("game"), SCENE_MESSAGE("game")]);
    compiler.updateDocument({
      textDocument: { uri: URI, version: 3 },
      contentChanges: [
        {
          range: { start: { line: 1, character: 5 }, end: { line: 1, character: 9 } },
          text: "intro",
        },
        {
          range: { start: { line: 3, character: 6 }, end: { line: 3, character: 10 } },
          text: "intro",
        },
      ],
    });
    expect(
      collisionsOf(compiler.compile({ textDocument: { uri: URI } }).program),
    ).toEqual([]);
  });

  test("a nested function's write to a captured local of the name leaves the report an error", () => {
    const program = compileUnseeded(`function f() return 7 end
function swap()
  local game = 1
  function h(...)
    game = 2
  end
  h()
end
scene start
  & f = function() return 2 end
  & swap()
  -> game
end
`);
    const all: any[] = Object.values(program.diagnostics ?? {}).flat();
    const reports = all.filter((d) =>
      /builtin[ -]global/.test(reportText(d)),
    );
    expect(reports.map((d) => [d.severity, reportText(d)])).toEqual([
      [1, DIVERT_MESSAGE("game")],
    ]);
  });

  test("a same-named function nested elsewhere leaves the captured-local report an error", () => {
    const program = compileUnseeded(`function swap()
  local game = 1
  function h(...)
    game = 2
  end
  h()
  function g(...)
    function h(...) return 0 end
    h()
  end
  g()
end
scene start
  & swap()
  -> game
end
`);
    const all: any[] = Object.values(program.diagnostics ?? {}).flat();
    const reports = all.filter((d) =>
      /builtin[ -]global/.test(reportText(d)),
    );
    expect(reports.map((d) => [d.severity, reportText(d)])).toEqual([
      [1, DIVERT_MESSAGE("game")],
    ]);
  });

  test("a nested function's write through a capture that reaches the global makes the report a warning", () => {
    const program = compileUnseeded(`function swap()
  function h(...)
    game = 2
  end
  h()
end
scene start
  & swap()
  -> game
end
`);
    const all: any[] = Object.values(program.diagnostics ?? {}).flat();
    const reports = all.filter((d) =>
      /builtin[ -]global/.test(reportText(d)),
    );
    expect(reports.map((d) => [d.severity, reportText(d)])).toEqual([
      [2, DIVERT_WARNING("game")],
    ]);
  });
});
