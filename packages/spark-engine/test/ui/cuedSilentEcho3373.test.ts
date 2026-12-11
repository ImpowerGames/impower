import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness } from "./harness/uiTestHarness";

const DEFS = `define bunny as character with
  name = "BUNNY"
end

define raffles as character with
  name = "RAFFLES"
end

layout main {
  textbox {
    character_info {
      character_name #clear {
        text
      }
    }
    dialogue #clear {
      text
    }
    action #clear {
      text
    }
  }
  choice.0 #clear {
    text
  }
}
`;

const script = (option: string, next: string) =>
  `${DEFS}\nscene start\n  choose\n    ${option}\n  end\nend\n\nscene next\n  ${next}\n  done\nend\n`;

async function afterPick(source: string): Promise<Instructions | undefined> {
  const harness = createHarness(source);
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  const menu = harness.nextBeat();
  expect(menu?.choices).toHaveLength(1);
  expect(harness.game.vm.choose(0)).toEqual({ ok: true });
  return harness.nextBeat();
}

const speaker = (beat: Instructions | undefined): string =>
  (beat?.text?.["character_name"] ?? []).map((event) => event.text ?? "").join("");

describe("a cued choice option whose echo shows nothing (I-3373)", () => {
  test("the line it diverts to keeps its own speaker, as the same option without a cue", async () => {
    for (const [cuedOption, plainOption, next] of [
      ["* BUNNY [send]: [Say nothing] \\  -> next", "* [Say nothing] \\  -> next", "RAFFLES: Someone will come."],
      ["* BUNNY [send]: [Say nothing] \\  ((play chime)) -> next", "* [Say nothing] \\  ((play chime)) -> next", "RAFFLES: Someone will come."],
      ['* BUNNY [send]: [Say nothing] {""} -> next', '* [Say nothing] {""} -> next', "RAFFLES: Someone will come."],
      ["* BUNNY [send]: [Say nothing] \\  -> next", "* [Say nothing] \\  -> next", "The door stays locked."],
    ]) {
      const cued = await afterPick(script(cuedOption!, next!));
      const plain = await afterPick(script(plainOption!, next!));
      expect(speaker(cued), `${cuedOption} / ${next}`).toBe(speaker(plain));
      expect(cued, `${cuedOption} / ${next}`).toEqual(plain);
    }
  });

  test("a cued option whose echo writes words still speaks as the cue's character", async () => {
    const beat = await afterPick(script("* BUNNY [send]: [Wait] Hush. -> next", "RAFFLES: Someone will come."));
    expect(speaker(beat)).toBe("BUNNY");
  });
});
