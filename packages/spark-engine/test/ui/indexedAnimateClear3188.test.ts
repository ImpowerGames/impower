import { describe, expect, test, vi } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const DEFS = `define HERO as character with
  name = "HERO"
end

define BOB as character with
  name = "BOB"
end

define a as image with
  src = "https://example.com/a.png"
end

layout main {
  stage {
    portrait #clear {
      image
    }
  }
  textbox {
    dialogue #clear {
      text
    }
  }
}
`;

function story(body: string) {
  return `${DEFS}\n-> start\n\nscene start\n${body}\nend\n`;
}

async function clearedOnSecondBeat(line: string) {
  const harness = createHarness(
    story(`  HERO:\n    [[a]]\n    First.\n  BOB:\n${line}    Second.`),
  );
  await harness.ready;
  harness.jumpToFlow("start");
  const game = harness.game as Game;
  game.context.system.previewing = undefined;
  const cleared: string[][] = [];
  vi.spyOn(game.module.ui.image, "clearMarked").mockImplementation(
    async (targets: readonly string[]) => {
      cleared.push([...targets]);
    },
  );
  const play = async (beat: Instructions) => {
    const coordinator = new Coordinator(game, beat);
    for (let i = 0; i < 20 && !(coordinator as any)._startedExecution; i++) {
      coordinator.onUpdate({ deltaMS: 16 } as any);
      await flushMicrotasks(10);
    }
    expect((coordinator as any)._startedExecution).toBe(true);
  };
  await play(harness.nextBeat()!);
  cleared.length = 0;
  const second = harness.nextBeat()!;
  await play(second);
  return { keys: Object.keys(second.image ?? {}), cleared: cleared.flat() };
}

describe("an indexed picture instruction keeps its #clear holder", () => {
  test.each([
    ["portrait#0", "    [[animate portrait#0 to left over 1s]]\n"],
    ["portrait", "    [[animate portrait to left over 1s]]\n"],
  ])("a beat animating %s clears no portrait", async (key, line) => {
    const { keys, cleared } = await clearedOnSecondBeat(line);
    expect(keys).toEqual([key]);
    expect(cleared).not.toContain("portrait");
  });

  test("a beat writing nothing to the holder still clears it", async () => {
    const { keys, cleared } = await clearedOnSecondBeat("");
    expect(keys).toEqual([]);
    expect(cleared).toContain("portrait");
  });
});
