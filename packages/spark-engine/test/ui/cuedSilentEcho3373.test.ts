import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness } from "./harness/uiTestHarness";

const DEFS = `define bunny as character with
  name = "BUNNY"
end

define raffles as character with
  name = "RAFFLES"
end

define hero as character with
  name = "HERO"
end

define villain as character with
  name = "VILLAIN"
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

const choiceScript = (option: string, next: string[]) =>
  `${DEFS}\nscene start\n  choose\n    ${option}\n  end\n  Done.\nend\n\nscene next\n${next.map((line) => `  ${line}\n`).join("")}  done\nend\n`;

async function boot(source: string) {
  const harness = createHarness(source);
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  return harness;
}

async function afterPick(source: string): Promise<Instructions | undefined> {
  const harness = await boot(source);
  const menu = harness.nextBeat();
  expect(menu?.choices).toHaveLength(1);
  expect(harness.game.vm.choose(0)).toEqual({ ok: true });
  return harness.nextBeat();
}

async function firstBeat(body: string[]): Promise<Instructions | undefined> {
  const harness = await boot(`${DEFS}\nscene start\n${body.map((line) => `  ${line}\n`).join("")}end\n\nscene later\n  Someone approaches.\n  VILLAIN: Wait!\n  done\nend\n`);
  return harness.nextBeat();
}

const speaker = (beat: Instructions | undefined): string =>
  (beat?.text?.["character_name"] ?? []).map((event) => event.text ?? "").join("");

describe("a cued choice option whose echo shows nothing (I-3373)", () => {
  test("the line it diverts to keeps its own speaker, as the same option without a cue", async () => {
    for (const [cuedOption, plainOption, next] of [
      ["* BUNNY [send]: [Say nothing] \\  -> next", "* [Say nothing] \\  -> next", ["RAFFLES: Someone will come."]],
      ["* BUNNY [send]: [Say nothing] \\  ((play chime)) -> next", "* [Say nothing] \\  ((play chime)) -> next", ["RAFFLES: Someone will come."]],
      ['* BUNNY [send]: [Say nothing] {""} -> next', '* [Say nothing] {""} -> next', ["RAFFLES: Someone will come."]],
      ["* BUNNY [send]: [Say nothing] \\  -> next", "* [Say nothing] \\  -> next", ["RAFFLES: ((play chime)) ..", ".. Someone will come."]],
    ] as const) {
      const cued = await afterPick(choiceScript(cuedOption, [...next]));
      const plain = await afterPick(choiceScript(plainOption, [...next]));
      expect(speaker(cued), `${cuedOption} / ${next.join(" / ")}`).toBe("RAFFLES");
      expect(cued, `${cuedOption} / ${next.join(" / ")}`).toEqual(plain);
    }
  });

  test("an echo alone in its beat names no speaker, as the same option without a cue", async () => {
    const cued = await afterPick(choiceScript("* BUNNY [send]: [Say nothing] \\ ", ["Next."]));
    const plain = await afterPick(choiceScript("* [Say nothing] \\ ", ["Next."]));
    expect(speaker(cued)).toBe("");
    expect(cued).toEqual(plain);
  });

  test("a cued option whose echo writes words still speaks as the cue's character", async () => {
    const beat = await afterPick(choiceScript("* BUNNY [send]: [Wait] Hush. -> next", ["RAFFLES: Someone will come."]));
    expect(speaker(beat)).toBe("BUNNY");
  });

  test("a dialogue line that shows nothing before its divert or glue keeps its own speaker", async () => {
    expect(speaker(await firstBeat(["HERO: ((play fanfare)) -> later"]))).toBe("HERO");
    expect(speaker(await firstBeat(["HERO: ((play gasp)) ..", "VILLAIN: .. wait!"]))).toBe("HERO");
  });
});
