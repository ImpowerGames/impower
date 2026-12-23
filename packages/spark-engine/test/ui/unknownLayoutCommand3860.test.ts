import { describe, expect, test } from "vitest";
import { createHarness } from "./harness/uiTestHarness";

const SOURCE = `layout hud {
  text "Score"
}

scene start
  Rain falls.
end
`;

describe("a layout command the engine does not know (I-3860)", () => {
  test("is skipped, and the log lists the layout commands once", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false });
    await h.ready;
    const logged: unknown[][] = [];
    h.game.context.system.log = (...entry: unknown[]) => void logged.push(entry);
    const unknown = { control: "vanish", name: "hud" } as never;
    await h.game.module.ui.applyLayoutInstructions([unknown], true);
    await h.game.module.ui.applyLayoutInstructions([unknown], true);
    expect(logged).toEqual([
      [
        "`vanish` is not a layout command, so it was skipped; the layout commands are `open`, `close`, `navigate`, `clear`.",
        "warning",
      ],
    ]);
  });
});
