import { describe, expect, test } from "vitest";
import { undeclaredTargetMessage } from "../../src/game/modules/ui/inspect/UndeclaredTargets";
import { clickToContinue } from "./harness/reactiveDrivers";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const story = (outside: string, template: string, lines: readonly string[]) => `define character.RAFFLES {
  name = "RAFFLES"
}

layout phone {
  ${outside}
  thread {
    stream {
      template #kind=phone { text }
      ${template}
      template.bubble #kind=dialogue { text }
    }
  }
}

scene start
${lines.map((line) => `  ${line}`).join("\n")}
end
`;

async function warnedLines(source: string, clicks: number) {
  const h = createHarness(source, 0, { reactive: true });
  await h.ready;
  expect(h.errors).toEqual([]);
  h.game.context.system.previewing = undefined;
  h.game.start();
  await flushMicrotasks(40);
  for (let click = 0; click < clicks; click += 1) {
    await clickToContinue(h);
  }
  const script = source.split("\n");
  return h.messages
    .filter((m: any) => m?.method === "game/runtimeError")
    .map((m: any) => [m.params.message, script[m.params.location.range.start.line]?.trim()]);
}

describe("the line that a warning about a line written to no element names (#5060)", () => {
  test.each([
    ["inside the stream's template, with a line after it", "text.clock", "template { text.memo }", ["RAFFLES: three >"]],
    ["inside the stream's template, on the last line", "text.clock", "template { text.memo }", []],
    ["outside the stream", "text.memo", "template { text.clock }", ["RAFFLES: three >"]],
  ])("is the line that wrote it when only a class has its name %s", async (_, outside, template, after) => {
    const source = story(outside, template, ["@phone: one >", "@memo: two >", ...after]);
    expect(await warnedLines(source, 1)).toEqual([[undeclaredTargetMessage("memo"), "@memo: two >"]]);
  });

  test("is each line's own when two lines of a run are written to no element", async () => {
    const source = story("text.clock", "template { text.memo text.jotting }", [
      "@phone: one >",
      "@memo: two >",
      "@jotting: three >",
      "RAFFLES: four >",
    ]);
    expect(await warnedLines(source, 2)).toEqual([
      [undeclaredTargetMessage("memo"), "@memo: two >"],
      [undeclaredTargetMessage("jotting"), "@jotting: three >"],
    ]);
  });
});
