import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "@impower/sparkdown/src/compiler/context";
import { createHarness } from "../ui/harness/uiTestHarness";

const SCENE = `
scene start
  Hello.
end
`;

const contextOf = async (source: string) => {
  const harness = createHarness(`${source}${SCENE}`);
  await harness.ready;
  return buildDefinesContext(harness.game.vm.defines()) as any;
};

const HERO = `define character.hero {
  timing {
    duration = 7
  }
}
`;

describe("a config define's `as` parent declared under a type of its kind", () => {
  test("an animation inherits a parent declared under a builtin kind that is one of its animations", async () => {
    const ctx = await contextOf(`define animation.character {
}

${HERO}
define animation.card as hero {
}
`);
    expect(ctx.character.hero.timing.duration).toBe(7);
    expect(ctx.animation.card.timing.duration).toBe(7);
  });

  test("an animation with a parent of another kind takes the fields that parent lacks from the animation defaults", async () => {
    const ctx = await contextOf(`define animation.character {
}

${HERO}
define animation.card as hero {
}
`);
    const defaults = ctx.animation.$default;
    expect(defaults.timing.easing).toBe("ease");
    expect(ctx.animation.card.timing).toEqual({ ...defaults.timing, duration: 7 });
    expect(ctx.animation.card.target).toEqual(defaults.target);
  });

  test("an animation inherits such a parent declared after it", async () => {
    const ctx = await contextOf(`define animation.card as hero {
}

define animation.character {
}

${HERO}`);
    expect(ctx.animation.card.timing.duration).toBe(7);
  });

  test("an animation inherits such a parent when the animation that reaches its kind is declared last", async () => {
    const ctx = await contextOf(`${HERO}
define animation.card as hero {
}

define animation.character {
}
`);
    expect(ctx.animation.card.timing.duration).toBe(7);
  });

  test("an animation inherits a parent declared last two types away", async () => {
    const ctx = await contextOf(`define animation.card as base {
}

define family {
}

define clan {
}

define animation.family {
}

define family.clan {
}

define clan.base {
  timing {
    duration = 7
  }
}
`);
    expect(ctx.animation.card.timing.duration).toBe(7);
  });

  test("an animation named like its parent inherits that parent declared after it under one of its kinds", async () => {
    const ctx = await contextOf(`define animation.hero as hero {
}

define animation.character {
}

${HERO}`);
    expect(ctx.animation.hero.timing.duration).toBe(7);
  });

  test("an animation never takes its parent from a style, even one holding a variable", async () => {
    const ctx = await contextOf(`const radius = "8px"

define animation.style {
}

layout hero {
  text "Hi"
}

define style.hero {
  corner = radius
}

define animation.character {
}

${HERO}
define animation.card as hero {
}
`);
    expect(ctx.animation.card.timing.duration).toBe(7);
  });

  test("an animation's own parent comes before a define of the same name under one of its kinds", async () => {
    const ctx = await contextOf(`define animation.character {
}

define character.base {
  timing {
    duration = 5
  }
}

define animation.base {
  timing {
    duration = 7
  }
}

define animation.card as base {
}
`);
    expect(ctx.animation.card.timing.duration).toBe(7);
  });

  test.each([
    { kind: "animation", field: "timing {\n    duration = 7\n  }", read: (v: any) => v.timing.duration, expected: 7 },
    { kind: "theme", field: 'colors {\n    primary = "#123456"\n  }', read: (v: any) => v.colors.primary, expected: "#123456" },
    { kind: "framing", field: "zoom = 1.5", read: (v: any) => v.zoom, expected: 1.5 },
  ])("a $kind inherits a parent declared under a declared type that is one of its defines", async ({ kind, field, read, expected }) => {
    const ctx = await contextOf(`define family {
}

define ${kind}.family {
}

define family.base {
  ${field}
}

define ${kind}.child as base {
}
`);
    expect(read(ctx.family.base)).toEqual(expected);
    expect(read(ctx[kind].child)).toEqual(expected);
  });
});
