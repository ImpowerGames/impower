import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import type { Game } from "../../src/game/core/classes/Game";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const DEFS = `define character.HERO {
  name = "HERO"
}

define character.BOB {
  name = "BOB"
}

define image.a {
  src = "https://example.com/a.png"
}

replace layout stage {
  portrait #clear {
    image
  }
}
replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
  }
}
`;

function story(body: string) {
  return `${DEFS}\nscene start\n${body}\nend\n`;
}

const portraitPictures = (ui: any): string[] =>
  Object.entries(ui._state.image ?? {})
    .filter(([key]) => /^portrait(#\d+)?$/.test(key))
    .flatMap(([, events]) => (events as any[]).flatMap((e) => e.assets ?? []));

async function picturesAcrossBeats(line: string) {
  const harness = createHarness(
    story(`  HERO:\n    [[a]]\n    First.\n  BOB:\n${line}    Second.`),
  );
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  const game = harness.game as Game;
  game.context.system.previewing = undefined;
  const ui: any = game.module.ui;
  const play = async (beat: Instructions) => {
    const coordinator = new Coordinator(game, beat);
    for (let i = 0; i < 20 && !(coordinator as any)._startedExecution; i++) {
      coordinator.onUpdate({ deltaMS: 16 } as any);
      await flushMicrotasks(10);
    }
    expect((coordinator as any)._startedExecution).toBe(true);
    await flushMicrotasks(10);
  };
  await play(harness.nextBeat()!);
  const first = portraitPictures(ui);
  const second = harness.nextBeat()!;
  await play(second);
  return {
    keys: Object.keys(second.image ?? {}),
    first,
    second: portraitPictures(ui),
  };
}

describe("an indexed picture instruction keeps its #clear holder", () => {
  test.each([
    ["portrait#0", "    [[animate portrait#0 to left over 1s]]\n"],
    ["portrait", "    [[animate portrait to left over 1s]]\n"],
  ])("a beat animating %s keeps the portrait picture", async (key, line) => {
    const { keys, first, second } = await picturesAcrossBeats(line);
    expect(keys).toEqual([key]);
    expect(first).toContain("a");
    expect(second).toContain("a");
  });

  test("a beat writing nothing to the holder clears its picture", async () => {
    const { keys, first, second } = await picturesAcrossBeats("");
    expect(keys).toEqual([]);
    expect(first).toContain("a");
    expect(second).toEqual([]);
  });
});
