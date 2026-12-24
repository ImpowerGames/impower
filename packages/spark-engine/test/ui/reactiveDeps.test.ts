import { describe, expect, test } from "vitest";
import { createHarness, type UIHarness } from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { callInStory } from "../harness/gameUnderTest";
import { type Deps } from "@impower/sparkdown/src/vm";

function bindingAt(program: any, screen: string, childIndex: number): any {
  const node = program.sparkle.layouts[screen].children[childIndex];
  return node.content.find((p: any) => p.kind === "binding").binding;
}

function readsOf(h: UIHarness, exprId: string): Deps {
  const called = h.game.vm.callTracked(exprId, []);
  if (!called.ok) {
    throw new Error(`The binding ${exprId} was not evaluated: ${called.failure.kind}.`);
  }
  return called.reads;
}

describe("reactive dependency primitive (Phase 4 I7)", () => {
  test("read-tracking captures a binding's global + table deps", async () => {
    const h = createHarness(
      `store hp = 100
store player = { hp = 50 }
layout hud {
  text "{hp}"
  text "{player.hp}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const program = h.game.program as any;

    const hpDeps = readsOf(h, bindingAt(program, "hud", 0).exprId);
    expect(hpDeps.globals).toContain("hp");

    const playerDeps = readsOf(h, bindingAt(program, "hud", 1).exprId);
    expect(playerDeps.globals).toContain("player");
    expect(playerDeps.tables.length).toBeGreaterThan(0);
  });

  test("a global write registers as a global change", async () => {
    const h = createHarness(
      `store hp = 100
layout hud {
  text "{hp}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    h.game.vm.takeChanges();
    setGlobal(h.game.vm, "hp", 42);
    expect(h.game.vm.takeChanges().globals).toContain("hp");
  });

  test("a table-field write registers as a table change matching the read dep", async () => {
    const h = createHarness(
      `store player = { hp = 50 }
function hurt()
  player.hp = 10
end
layout hud {
  text "{player.hp}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const program = h.game.program as any;

    const deps = readsOf(h, bindingAt(program, "hud", 0).exprId);

    h.game.vm.takeChanges();
    callInStory(h.game, "hurt");
    const changes = h.game.vm.takeChanges();

    expect(changes.globals).not.toContain("player");
    expect(changes.tables.length).toBeGreaterThan(0);
    expect(changes.tables.some((table) => deps.tables.includes(table))).toBe(true);
  });

  test("dep tracking is enabled once reactive screens mount", async () => {
    const h = createHarness(
      `store hp = 100
layout hud {
  text "{hp}"
}
`,
    );
    await h.ready;
    setGlobal(h.game.vm, "hp", 7);
    expect(h.game.vm.takeChanges().globals).toContain("hp");
  });
});
