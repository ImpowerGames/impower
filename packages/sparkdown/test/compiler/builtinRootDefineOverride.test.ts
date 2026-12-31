import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import {
  errorsOf,
  programCompiler,
  programSession,
  warningsOf,
} from "../program/programHarness";
import { REFUSED_VALUE } from "./valueRefusals";
import { coded } from "../reportText";

const MAIN = "inmemory:///main.sd";

const scriptOverriding = (root: string) => `override ${root} {
  declare probe_field = 1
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
`;

function compileWith(
  texts: Record<string, string>,
  seedBuiltinsIntoStory: boolean,
): SparkProgram {
  return programCompiler(texts, { seedBuiltinsIntoStory }).compile().program;
}

const redefinedBuiltins = (program: SparkProgram) =>
  Object.values(program.diagnostics ?? {})
    .flat()
    .map(({ code }) => String(code))
    .filter((code) => code.startsWith("redefined-builtin"));

function playFirstChoice(program: SparkProgram): string {
  const story = new ProgramStory(program.chunks!);
  const runtimeErrors: string[] = [];
  story.onError = (message: string) => runtimeErrors.push(message);
  story.ContinueMaximally();
  expect(story.currentChoices.map((c) => c.text)).toEqual(["A"]);
  story.ChooseChoiceIndex(0);
  const output = story.ContinueMaximally();
  expect(runtimeErrors).toEqual([]);
  return output;
}

function play(program: SparkProgram): { output: string; errors: string[] } {
  expect(program.chunks, JSON.stringify(errorsOf(program))).toBeDefined();
  const story = new ProgramStory(program.chunks!);
  const errors: string[] = [];
  story.onError = (message: string) => errors.push(message);
  return { output: story.ContinueMaximally(), errors };
}

describe("a root define named after a builtin type root", () => {
  test.each(["game", "config", "color", "world", "image", "mixer", "character"])(
    "`override %s { … }` compiles and plays in a seeded compile",
    (root) => {
      const program = compileWith({ [MAIN]: scriptOverriding(root) }, true);
      expect(errorsOf(program)).toEqual([]);
      expect(program.chunks).toBeDefined();
      expect(playFirstChoice(program)).toBe("A\nChose A.\n");
    },
  );

  test.each(["game", "config", "color", "world"])(
    "the unseeded compile of `override %s { … }` agrees",
    (root) => {
      const texts = { [MAIN]: scriptOverriding(root) };
      const seeded = compileWith(texts, true);
      const unseeded = compileWith(texts, false);
      expect(errorsOf(unseeded)).toEqual(errorsOf(seeded));
      expect(playFirstChoice(unseeded)).toBe(playFirstChoice(seeded));
    },
  );

  test("the authored table takes the slot and keeps the builtin's other values and instances", () => {
    const program = compileWith(
      {
        [MAIN]: `override game {
  declare probe_field = 1
}

override color {
  declare probe_field = 2
}

override config {
  declare probe_field = 3
}

define color.mine {
  value = "rgb(1,2,3)"
}

scene start
  G {game.probe_field} {game.loading.percent}
  C {color.probe_field} {color.red.value} {color.mine.value}
  K {config.probe_field} {config.ui.layouts_element_name}
  fin

end
`,
      },
      true,
    );
    expect(errorsOf(program)).toEqual([]);
    expect(play(program)).toEqual({
      output: "G 1 0\nC 2 rgb(220,38,38) rgb(1,2,3)\nK 3 layouts\n",
      errors: [],
    });
  });

  test("a builtin instance inherits from the authored root", () => {
    const program = compileWith(
      {
        [MAIN]: `define color {
  probe_field = 2
}

scene start
  {color.red.probe_field} {color.red.value}
  fin

end
`,
      },
      true,
    );
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program)).toEqual([
      [0, coded("redefined-builtin", { definition: "`color`", form: "override color { … }" })],
    ]);
    expect(play(program)).toEqual({ output: "2 rgb(220,38,38)\n", errors: [] });
  });

  test.each([true])(
    "the override's initializer reads the authored globals declared before it (seeded: %s)",
    (seeded) => {
      const program = compileWith(
        {
          [MAIN]: `store custom = 7

override game {
  declare probe_field = custom
}

scene start
  {game.probe_field}
  fin

end
`,
        },
        seeded,
      );
      expect(errorsOf(program)).toEqual([]);
      expect(play(program)).toEqual({ output: "7\n", errors: [] });
    },
  );

  test.each([true, false])(
    "a root define written after a member of its type keeps that member (seeded: %s)",
    (seeded) => {
      const program = compileWith(
        {
          [MAIN]: `define rock.pebble {
  size = 1
}

define rock {
  hardness = 5
}

scene start
  {rock.pebble.size} {rock.pebble.hardness}
  fin

end
`,
        },
        seeded,
      );
      expect(errorsOf(program)).toEqual([]);
      expect(play(program)).toEqual({ output: "1 5\n", errors: [] });
    },
  );

  test("a key the author restates takes the authored value", () => {
    const program = compileWith(
      {
        [MAIN]: `override game {
  loading = { percent = 5 }
}

scene start
  {game.loading.percent}
  fin

end
`,
      },
      true,
    );
    expect(errorsOf(program)).toEqual([]);
    expect(play(program)).toEqual({ output: "5\n", errors: [] });
  });

  test("an override in another script of the project applies too", () => {
    const program = compileWith(
      {
        [MAIN]: `scene start
  {game.probe_field} {game.loading.percent}
  fin

end
`,
        "inmemory:///theme.sd": `override game {
  declare probe_field = 7
}
`,
      },
      true,
    );
    expect(errorsOf(program)).toEqual([]);
    expect(play(program)).toEqual({ output: "7 0\n", errors: [] });
  });

  test("later compiles of an edited override agree with a cold compile", () => {
    const text = `override game {
  declare probe_field = 1
}

scene start
  {game.probe_field} {game.loading.percent} {type(color.red)}
  fin

end
`;
    const s = programSession(text, (compiler) =>
      compiler.configure({ seedBuiltinsIntoStory: true }),
    );
    const output = (root: ProgramRoot) => {
      expect(errorsOf(s.program)).toEqual([]);
      const story = new ProgramStory(root);
      const errors: string[] = [];
      story.onError = (message: string) => errors.push(message);
      return { output: story.ContinueMaximally(), errors };
    };
    expect(output(s.root)).toEqual({ output: "1 0 table\n", errors: [] });
    expect(output(s.edit("probe_field = 1", "probe_field = 2"))).toEqual({
      output: "2 0 table\n",
      errors: [],
    });
    expect(
      output(s.edit("override game {\n  declare probe_field = 2\n}\n", "")),
    ).toEqual({ output: "nil 0 table\n", errors: [] });
    expect(
      output(
        s.edit("scene start", "override game {\n  declare probe_field = 3\n}\n\nscene start"),
      ),
    ).toEqual({ output: "3 0 table\n", errors: [] });
  });

  test.each([true, false])(
    "two authored root defines of a builtin type still collide (seeded: %s)",
    (seeded) => {
      const program = compileWith(
        {
          [MAIN]: `define game {
  probe_field = 1
}

define game {
  probe_field = 2
}

scene start
  Hi.
  fin

end
`,
        },
        seeded,
      );
      expect(redefinedBuiltins(program)).toEqual(["redefined-builtin"]);
      expect(errorsOf(program)).toEqual([
        [4, coded("redefinition", { definition: "`game`", form: "override game { … }", line: 1 })],
      ]);
    },
  );
});

describe("the edges of a root override", () => {
  function shows(
    declarations: string,
    line: string,
    expected: string,
    seeded = true,
    refusals: readonly string[] = [],
  ): SparkProgram {
    const program = compileWith(
      {
        [MAIN]: `${declarations}
scene start
  ${line}
  fin

end
`,
      },
      seeded,
    );
    expect(errorsOf(program).map(([, message]) => message)).toEqual(refusals);
    expect(play(program)).toEqual({ output: `${expected}\n`, errors: [] });
    return program;
  }

  test.each(["character", "typewriter"])(
    "an override of the dual-named root `%s` reaches a member defined after it",
    (type) => {
      shows(
        `override ${type} {
  declare probe_field = 7
}

define ${type}.hero {
  other = 3
}
`,
        `{${type}.hero.probe_field} {${type}.hero.other}`,
        "7 3",
      );
    },
  );

  test("a builtin member of the `typewriter` root inherits the override and the synth of that name does not", () => {
    shows(
      `override typewriter {
  declare probe_field = 7
}
`,
      "{typewriter.title.probe_field} {synth.typewriter.shape} {tostring(synth.typewriter.probe_field)}",
      "7 tangent nil",
    );
  });

  const OVERRIDE_MEMBER = `define override.typewriter {
  x = 1
}
`;
  const ROOT_OVERRIDE = `override typewriter {
  declare probe_field = 7
}
`;

  test.each([
    ["before", [OVERRIDE_MEMBER, ROOT_OVERRIDE]],
    ["after", [ROOT_OVERRIDE, OVERRIDE_MEMBER]],
  ])(
    "a root override holds when a member of a type named `override` with its name is written %s it",
    (_place, parts) => {
      shows(
        ["define override {\n}\n", ...parts].join("\n"),
        "{typewriter.probe_field} {typewriter.title.probe_field} {override.typewriter.x}",
        "7 7 1",
      );
    },
  );

  test.each(["character", "typewriter"])(
    "two authored roots of the dual name `%s` collide at the second",
    (type) => {
      const program = compileWith(
        {
          [MAIN]: `define ${type} {
  probe_field = 1
}

define ${type} {
  probe_field = 2
}

scene start
  Hi.
  fin

end
`,
        },
        true,
      );
      expect(redefinedBuiltins(program)).toEqual(["redefined-builtin"]);
      expect(
        errorsOf(program),
      ).toEqual([[4, coded("redefinition", { definition: `\`${type}\``, form: `override ${type} { … }`, line: 1 })]]);
    },
  );

  test("a builtin member owns the `store` defaults the override declares", () => {
    shows(
      `override color {
  declare store score = 7
}

define color.mine {
  own = 1
}
`,
      `& color.score = 9
  {color.red.score} {rawget(color.red, "score")} {color.mine.score} {color.score}`,
      "7 7 7 9",
    );
  });

  test("a member written before its own root owns the root's `store` defaults", () => {
    shows(
      `define rock.pebble {
  size = 1
}

define rock {
  store hardness = 5
}
`,
      `{rock.pebble.hardness} {rawget(rock.pebble, "hardness")}`,
      "5 5",
    );
  });

  test("a grandchild keeps inheriting from its own parent", () => {
    shows(
      `define color.shade {
  probe_field = 8
}

define color.dark as shade {
  own = 1
}

override color {
  declare probe_field = 7
}
`,
      "{color.dark.probe_field} {color.shade.probe_field} {color.red.probe_field}",
      "8 8 7",
    );
  });

  test("a structural block keeps inheriting from its sibling parent", () => {
    shows(
      `define animation.base {
  probe_field = 8
}

define animation.child as base {
  own = 1
}

override animation {
  declare probe_field = 7
}
`,
      "{animation.child.probe_field} {animation.base.probe_field}",
      "8 8",
    );
  });

  test("a structural block waiting for its parent links to it after the override", () => {
    shows(
      `define animation.child as later {
  own = 1
}

override animation {
  declare probe_field = 7
}

define animation.later {
  probe_field = 8
}
`,
      "{animation.child.probe_field} {animation.later.probe_field}",
      "8 8",
    );
  });

  test("a typed define named after a type root leaves that root alone", () => {
    shows(
      `define foo {
}

define foo.game {
  probe_field = 7
}
`,
      "{game.loading.percent} {foo.game.probe_field}",
      "0 7",
    );
  });

  test("a nested table supplied through a variable keeps the builtin's other fields", () => {
    shows(
      `store custom = { percent = 5 }

override game {
  loading = custom
}
`,
      "{game.loading.percent} {game.loading.active}",
      "5 false",
    );
  });

  test("a nested key the author computes takes the authored value", () => {
    shows(
      `store field = "percent"

override game {
  loading = { [field] = 5 }
}
`,
      "{game.loading.percent} {game.loading.active}",
      "5 false",
    );
  });

  test("a member the override restates as a table keeps its registration and values", () => {
    shows(
      `override config {
  declare probe = 7
  ui = { screen_match_mode = "expand" }
}
`,
      "{config.ui.screen_match_mode} {config.ui.layouts_element_name} {config.ui.probe}",
      "expand layouts 7",
    );
  });

  test("a nested table mixing positions with names is merged as a record", () => {
    shows(
      `override game {
  loading = { [1] = 99, percent = 5 }
}
`,
      "{game.loading.percent} {game.loading.active} {game.loading[1]}",
      "5 false 99",
    );
  });

  test("a mixed table restating a member keeps the member", () => {
    shows(
      `override config {
  ui = { [1] = 99, screen_match_mode = "expand" }
}
`,
      "{config.ui.screen_match_mode} {config.ui.layouts_element_name}",
      "expand layouts",
    );
  });

  test("a record replaces a function the type held under that key", () => {
    shows(
      `store setup = rawset(game, "loading", math.abs)

override game {
  loading = { percent = 5 }
}
`,
      "{type(game.loading)} {game.loading.percent}",
      "table 5",
    );
  });

  test("a function replaces the record it meets and leaves that record a table", () => {
    shows(
      `store setup = rawset(game, "kept", game.loading)

override game {
  loading = rawget({ f = math.abs }, "f")
}
`,
      "{type(game.kept)} {type(game.loading)}",
      "table function",
      true,
      [REFUSED_VALUE],
    );
  });

  test("a record the type holds under two keys is filled from each", () => {
    shows(
      `store setup = rawset(game, "alias", game.loading)

override game {
  loading = { percent = 5 }
  declare alias = { percent = 6 }
}
`,
      "{game.loading.active} {game.alias.active} {game.alias.percent}",
      "false false 6",
    );
  });

  test("an empty table restating a nested record keeps the builtin's fields", () => {
    const program = shows(
      `override game {
  loading = {}
}
`,
      "{game.loading.active} {game.loading.percent}",
      "false 0",
    );
    expect(program.context?.["game"]?.["$default"]?.loading).toMatchObject({
      active: false,
      percent: 0,
    });
  });

  test("an empty table restating a member keeps the member", () => {
    shows(
      `override config {
  declare probe = 7
  ui = {}
}
`,
      "{config.ui.layouts_element_name} {config.ui.probe}",
      "layouts 7",
    );
  });

  test("an empty table restating a list empties it, as the context does", () => {
    const program = shows(
      `override inflection {
  lilt = {}
}
`,
      "{#inflection.lilt}",
      "0",
    );
    expect(program.context?.["inflection"]?.["$default"]?.lilt).toEqual({});
  });

  test("a list the override restates replaces the builtin's list whole", () => {
    shows(
      `override inflection {
  lilt = { 9, 8 }
}
`,
      "{#inflection.lilt} {inflection.lilt[1]} {inflection.lilt[2]}",
      "2 9 8",
    );
  });

  test("a nested table the override restates keeps the builtin's other fields, as the context does", () => {
    const program = shows(
      `override game {
  loading = { percent = 5 }
}
`,
      "{game.loading.percent} {game.loading.active}",
      "5 false",
    );
    expect(program.context?.["game"]?.["$default"]?.loading).toMatchObject({
      percent: 5,
      active: false,
    });
  });
});
