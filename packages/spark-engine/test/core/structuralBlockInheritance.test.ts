import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "@impower/sparkdown/src/compiler/context";
import { compileUI, createHarness } from "../ui/harness/uiTestHarness";
import { storyOf } from "@impower/sparkdown/test/tsVmInternals";

const SCENE = `
scene start
  Hello.
end
`;

const gameOf = async (source: string) => {
  const harness = createHarness(`${source}${SCENE}`);
  await harness.ready;
  return harness.game;
};

const storyFrom = async (source: string) => storyOf((await gameOf(source)).vm);

const contextOf = async (source: string) =>
  buildDefinesContext((await gameOf(source)).vm.defines()) as any;

const chainOf = (story: any, global: string): string[] => {
  const names: string[] = [];
  const seen = new Set<unknown>();
  let table = story.state.variablesState.GetVariableWithName(global);
  while (table?.metatable && !seen.has(table)) {
    seen.add(table);
    const meta = table.metatable.value as Map<string, any>;
    names.push(String(meta.get("__define")?.value ?? "?"));
    table = meta.get("__index");
  }
  if (table && seen.has(table)) names.push("<cycle>");
  return names;
};

describe("structural blocks inherit from their `as` parent at runtime", () => {
  test("a builtin parent is inherited, and the child stays an animation", async () => {
    const ctx = await contextOf(`define animation.slow_fade as fadein {
  timing {
    duration = 3
  }
}
`);
    expect(ctx.animation?.fadein?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(ctx.animation?.slow_fade).toMatchObject({
      $type: "animation",
      $name: "slow_fade",
      target: ctx.animation?.fadein?.target,
      keyframes: [{ opacity: 0 }, { opacity: 1 }],
      timing: { ...ctx.animation?.fadein?.timing, duration: 3 },
    });
    expect(ctx.fadein).toBeUndefined();
  });

  test("the builtin entering animations start from transparent", async () => {
    const ctx = await contextOf("");
    expect(ctx.animation?.fadein?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(ctx.animation?.waitin?.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  test("an authored parent animation is inherited, nested fields included", async () => {
    const ctx = await contextOf(`define animation.glow {
  keyframes {
    (from) {
      opacity = "0"
    }
    (to) {
      opacity = "1"
    }
  }
  timing {
    duration = 2
    easing = "linear"
  }
}

define animation.quick_glow as glow {
  timing {
    duration = 0.5
  }
}
`);
    const quick = ctx.animation?.quick_glow;
    expect(quick).toMatchObject({ $type: "animation", $name: "quick_glow" });
    expect(quick?.keyframes).toEqual([
      { offset: 0, opacity: 0 },
      { offset: 1, opacity: 1 },
    ]);
    expect(quick?.timing).toMatchObject({ duration: 0.5, easing: "linear" });
    expect(quick?.timing?.fill).toBe(ctx.animation?.$default?.timing?.fill);
    expect(ctx.glow).toBeUndefined();
  });

  test("an authored parent theme is inherited", async () => {
    const ctx = await contextOf(`define theme.dusk {
  colors {
    primary = "#123456"
    secondary = "#654321"
  }
}

define theme.late_dusk as dusk {
  colors {
    primary = "#000000"
  }
}
`);
    expect(ctx.theme?.late_dusk).toMatchObject({
      $type: "theme",
      colors: { primary: "#000000", secondary: "#654321" },
    });
    expect(ctx.dusk).toBeUndefined();
  });

  test("an authored parent morph is inherited", async () => {
    const ctx = await contextOf(`define morph.blink {
  method = "bend"
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}

define morph.slow as blink {
  timing {
    duration = 1
  }
}
`);
    expect(ctx.morph?.slow).toMatchObject({
      $type: "morph",
      method: "bend",
      blend: "morph",
      timing: { duration: 1 },
    });
    expect(ctx.morph?.slow?.keyframes).toHaveLength(2);
  });

  test("a parent declared after its child is linked when it registers", async () => {
    const ctx = await contextOf(`define morph.slow as blink {
  timing {
    duration = 1
  }
}

define morph.blink {
  method = "bend"
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}
`);
    expect(ctx.morph?.slow).toMatchObject({ $type: "morph", method: "bend" });
    expect(ctx.morph?.slow?.keyframes).toHaveLength(2);
  });

  test.each([
    [
      "before",
      `define morph.base {
  method = "bend"
}

define morph.child as base {
  fallback = "cut"
}
`,
    ],
    [
      "after",
      `define morph.child as base {
  fallback = "cut"
}

define morph.base {
  method = "bend"
}
`,
    ],
  ])("a parent block declared %s its child is inherited", async (_, src) => {
    const ctx = await contextOf(src);
    expect(ctx.morph?.child).toMatchObject({
      $type: "morph",
      method: "bend",
      fallback: "cut",
    });
  });

  test("blocks of different types and a variable may share a parent's name", async () => {
    const src = `store base = 1

define animation.base {
  keyframes {
    (from) {
      opacity = "0"
    }
    (to) {
      opacity = "1"
    }
  }
}

define animation.child as base {
  timing {
    duration = 2
  }
}

define morph.base {
  method = "trace"
  keyframes {
    (from) {
      eyes {
        state = "open"
      }
    }
    (to) {
      eyes {
        state = "closed"
      }
    }
  }
}

define morph.other as base {
  fallback = "cut"
}
`;
    expect(compileUI(`${src}${SCENE}`).errors).toEqual([]);
    const ctx = await contextOf(src);
    expect(ctx.animation?.child?.keyframes).toEqual(
      ctx.animation?.base?.keyframes,
    );
    expect(ctx.morph?.other).toMatchObject({ method: "trace", fallback: "cut" });
    expect(ctx.morph?.other?.keyframes).not.toEqual(
      ctx.animation?.base?.keyframes,
    );
  });

  test("a cycle of parents is refused rather than looping", async () => {
    const game = await gameOf(`define morph.a as b {
  method = "bend"
}

define morph.b as a {
  fallback = "cut"
}
`);
    const story = storyOf(game.vm);
    expect(chainOf(story, "$morph_a")).toEqual(["a", "morph"]);
    expect(chainOf(story, "$morph_b")).toEqual(["b", "a", "morph"]);
    const ctx = buildDefinesContext(game.vm.defines()) as any;
    expect(ctx.morph?.b).toMatchObject({ fallback: "cut", method: "bend" });
  });

  test("a cycle longer than a chain walk's step limit is still refused", async () => {
    const count = 66;
    const blocks = Array.from(
      { length: count },
      (_, i) => `define theme.n${i} as n${(i + 1) % count} {
  p${i} = "v${i}"
}
`,
    ).join("\n");
    const story = await storyFrom(blocks);
    for (let i = 0; i < count; i += 1) {
      const chain = chainOf(story, `$theme_n${i}`);
      expect(chain).not.toContain("<cycle>");
      expect(chain.at(-1)).toBe("theme");
    }
  });

  test("a parent that never registers leaves the child inheriting from its type", async () => {
    const ctx = await contextOf(`define animation.lonely as nowhere {
  timing {
    duration = 4
  }
}
`);
    expect(ctx.animation?.lonely).toMatchObject({
      $type: "animation",
      timing: { ...ctx.animation?.$default?.timing, duration: 4 },
    });
    expect(ctx.nowhere).toBeUndefined();
  });
});
