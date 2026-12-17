import { describe, expect, test } from "vitest";
import { blinkScript, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import { createHarness } from "../ui/harness/uiTestHarness";

const ART = {
  uri: "inmemory:///bunny.svg",
  type: "image",
  name: "bunny",
  ext: "svg",
  data: talkingPortrait(),
} as any;

const timing = (rate: string) => `  timing {\n    duration = 0.04\n    easing = "linear"\n${rate}  }\n`;

const scene = (morph: string) => `${morph}


scene start
  HERO:
    [[show portrait bunny]]
    Line.
end
`;

async function sentTiming(source: string) {
  const harness = createHarness(source, 0, { assets: [ART] });
  await harness.ready;
  await harness.preview(source.split("\n").findIndex((line) => line.includes("Line.")));
  const writes = harness.messages
    .flatMap((message) => (message?.method === "ui/batch" ? message.params.messages : [message]))
    .filter((message) => message?.method === "ui/write-image" && message.params.target === "portrait" && message.params.instructions.length);
  const play = writes.at(-1)?.params.instructions[0].content.morph.plays[0];
  expect(play?.morph).toBe("blink");
  return play.timing;
}

describe("the play an image write carries for a morph's `frame_rate` (#3095)", () => {
  test("a written `frame_rate` is sent as written", async () => {
    expect((await sentTiming(scene(blinkScript(timing("    frame_rate = 120\n"))))).frame_rate).toBe(120);
  });

  test("a morph that does not write it is sent 60", async () => {
    expect((await sentTiming(scene(blinkScript(timing(""))))).frame_rate).toBe(60);
  });
});
