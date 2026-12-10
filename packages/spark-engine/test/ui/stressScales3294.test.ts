import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const MIA = `define mia as character with
  name = "MIA"
end
`;

async function beatOf(line: string, prelude = ""): Promise<Instructions> {
  const h = createHarness(`${MIA}${prelude}\n\nscene start\n  MIA:\n    ${line}\nend\n`);
  await h.ready;
  h.jumpToFlow("start");
  await flushMicrotasks(10);
  const beat = h.nextBeat();
  expect(beat).toBeTruthy();
  return beat!;
}

function tones(beat: Instructions): [number, number][] {
  const event = (beat.audio?.["typewriter"] ?? []).find(
    (e) => e.assets![0]!.split("~")[0]!.endsWith("character"),
  );
  if (!event) console.log(JSON.stringify(beat.audio));
  return event!.assets![0]!
    .split("~")
    .slice(1)
    .map((tone) => {
      const [, time, bend] = /^t(.*?)s.*?b(.*)$/.exec(tone)!;
      return [Number(time), Number(bend)];
    });
}

describe("probe", () => {
  test.each([
    ["plain", "Hello there my friend"],
    ["bold", "Hello *there* my friend"],
    ["bold2", "Hello **there** my friend"],
    ["italic", "Hello /there/ my friend"],
    ["underline", "Hello _there_ my friend"],
    ["yelled", "Hello THERE my friend"],
    ["lilt", "Hello~ there my friend"],
    ["strike", "Hello -there- my friend"],
  ])("%s", async (label, line) => {
    console.log(label, JSON.stringify(tones(await beatOf(line))));
  });
});
