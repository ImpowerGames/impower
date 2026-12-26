import { describe, expect, test } from "vitest";
import { createHarness, type UIHarness } from "./harness/uiTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";
import { callInStory } from "../harness/gameUnderTest";

function exprId(program: any, screen: string, childIndex: number): string {
  const node = program.sparkle.layouts[screen].children[childIndex];
  return node.content.find((p: any) => p.kind === "binding").binding.exprId;
}

function spyEvalFunction(h: UIHarness): Record<string, number> {
  const { vm } = h.game;
  const calls: Record<string, number> = {};
  const callTracked = vm.callTracked.bind(vm);
  vm.callTracked = (name, args) => {
    calls[name] = (calls[name] ?? 0) + 1;
    return callTracked(name, args);
  };
  return calls;
}

const run = (h: UIHarness, fn: string): void => {
  callInStory(h.game, fn);
};
const refresh = (h: UIHarness): void =>
  (h.game.module.ui as any).refreshLayouts();
const updates = (h: UIHarness): string[] =>
  h
    .snapshotFiltered("ui/update")
    .map((m: any) => m.params?.content?.text)
    .filter((t: any) => typeof t === "string");

describe("dep-gated refresh (Phase 4 I8)", () => {
  test("only the binding whose global changed is re-evaluated", async () => {
    const h = createHarness(
      `store a = 1
store b = 2
function bumpA()
  a = a + 1
end
layout hud {
  text "a={a}"
  text "b={b}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const program = h.game.program as any;
    const aId = exprId(program, "hud", 0);
    const bId = exprId(program, "hud", 1);

    h.reset();
    const calls = spyEvalFunction(h);
    run(h, "bumpA");
    refresh(h);

    expect(calls[aId]).toBeGreaterThanOrEqual(1);
    expect(calls[bId] ?? 0).toBe(0);
    expect(updates(h)).toContain("a=2");
    expect(updates(h)).not.toContain("b=2");
  });

  test("a table-field write re-evaluates only the binding that read that table", async () => {
    const h = createHarness(
      `store player = { hp = 100 }
store score = 0
function hurt()
  player.hp = player.hp - 10
end
layout hud {
  text "hp={player.hp}"
  text "score={score}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const program = h.game.program as any;
    const hpId = exprId(program, "hud", 0);
    const scoreId = exprId(program, "hud", 1);

    h.reset();
    const calls = spyEvalFunction(h);
    run(h, "hurt");
    refresh(h);

    expect(calls[hpId]).toBeGreaterThanOrEqual(1);
    expect(calls[scoreId] ?? 0).toBe(0);
    expect(updates(h)).toContain("hp=90");
  });

  test("unrelated change re-evaluates nothing", async () => {
    const h = createHarness(
      `store a = 1
store b = 2
function bumpHidden()
  b = b
end
layout hud {
  text "a={a}"
}
`,
      0,
      { reactive: true },
    );
    await h.ready;
    const program = h.game.program as any;
    const aId = exprId(program, "hud", 0);

    h.reset();
    const calls = spyEvalFunction(h);
    setGlobal(h.game.vm, "b", 5);
    refresh(h);

    expect(calls[aId] ?? 0).toBe(0);
    expect(h.snapshotFiltered("ui/update")).toEqual([]);
  });
});
