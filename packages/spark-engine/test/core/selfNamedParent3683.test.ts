import { describe, expect, test } from "vitest";
import { buildDefinesContext } from "@impower/sparkdown/src/compiler/context";
import { createHarness } from "../ui/harness/uiTestHarness";

const SCENE = `
scene start
  Hello.
end
`;

const contextOf = async (source: string, redefinitions: string[] = []) => {
  const harness = createHarness(`${source}${SCENE}`);
  await harness.ready;
  const reports = Object.values(harness.game.program.diagnostics ?? {}).flat();
  expect(reports.map(({ code }) => String(code)).filter((code) => code.startsWith("redefin"))).toEqual(redefinitions);
  return buildDefinesContext(harness.game.vm.defines()) as any;
};

describe("a define whose `as` parent is its own name", () => {
  test("an animation named like a builtin animation is refused with its parent, and the builtin keeps its values", async () => {
    const kinds = `define animation.character {
}

define character.show {
  origin = 5
  timing {
    duration = 5
  }
}
`;
    const ctx = await contextOf(`${kinds}
define animation.show as show {
  marker = 1
}
`, ["redefined-builtin-with-parent"]);
    expect(ctx.animation.show).toEqual((await contextOf(kinds)).animation.show);
    expect(ctx.animation.show.origin).toBeUndefined();
    expect(ctx.animation.show.marker).toBeUndefined();
  });

  test("an animation takes a define of one of its kinds with its name as its parent", async () => {
    const ctx = await contextOf(`define animation.character {
}

define character.card {
  timing {
    duration = 5
  }
}

define animation.card as card {
  marker = 1
}
`);
    expect(ctx.animation.card.timing.duration).toBe(5);
    expect(ctx.animation.card.marker).toBe(1);
  });
});
