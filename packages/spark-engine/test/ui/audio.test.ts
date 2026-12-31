import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const DEFS = `define character.HERO {
  name = "HERO"
}

define audio.beep {
  src = "https://example.com/beep.wav"
}

replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
  }
}
`;

function story(body: string) {
  return `${DEFS}\n-> start\n\nscene start\n${body}\nend\n`;
}

async function runBeat(body: string) {
  const harness = createHarness(story(body));
  await harness.ready;
  harness.jumpToFlow("start");
  harness.reset();
  const beat = harness.nextBeat();
  await harness.display(beat!, false);
  await flushMicrotasks();
  return { harness, beat };
}

describe("audio", () => {
  test("explicit SFX directive schedules audio/load + audio/batch", async () => {
    const { harness, beat } = await runBeat(`  ((play sound beep))\n  Hi.`);
    expect(Object.keys(beat?.audio ?? {})).toContain("sound");
    expect(harness.snapshotFiltered("audio/")).toMatchSnapshot();
  });

  test("typewriter synth tones scheduled for voiced dialogue", async () => {
    const { harness, beat } = await runBeat(`  HERO: Hello.`);
    expect(Object.keys(beat?.audio ?? {})).toContain("typewriter");
    expect(harness.snapshotFiltered("audio/")).toMatchSnapshot();
  });

  test("a speaker with no voice of their own beeps with the typewriter synth on a line an authored typewriter types", async () => {
    const beeps = async (letterPause: string) => {
      const harness = createHarness(
        `define typewriter.receive {\n  letter_pause = ${letterPause}\n}\n${story("  GUEST [receive]: Hello there.")}`,
      );
      await harness.ready;
      harness.jumpToFlow("start");
      harness.reset();
      const events = harness.nextBeat()?.audio?.["typewriter"] ?? [];
      return events.map((event) => ({ voice: event.assets![0]!.split("~")[0], tones: event.assets![0]! }));
    };
    const slow = await beeps("0.05");
    const fast = await beeps("0.025");
    expect(slow.map(({ voice }) => voice)).toEqual(["typewriter"]);
    expect(fast.map(({ voice }) => voice)).toEqual(["typewriter"]);
    expect(slow[0]!.tones).not.toBe(fast[0]!.tones);
  });
});
