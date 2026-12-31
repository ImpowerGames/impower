import { describe, expect, test } from "vitest";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const LAYOUT = `replace layout main {
  content #kind=dialogue #clear {
    text
  }
  content #kind=action #clear {
    text
  }
}
`;

const WOBBLE = `define texteffect.wobble {
  keyframes {
    { rotate = "-6deg" }
    { rotate = "6deg" }
    { rotate = "-6deg" }
  }
  timing {
    duration = 0.6
    iterations = "infinite"
    stagger_delay = 0.08
  }
}
`;

async function runBeats(source: string, count: number, allowErrors = false) {
  const harness = createHarness(source);
  if (!allowErrors && harness.errors.length > 0) {
    harness.game.destroy();
    throw new Error(`fixture failed to compile: ${harness.errors.join("; ")}`);
  }
  await harness.ready;
  harness.jumpToFlow("start");
  harness.reset();
  const beats = [];
  for (let i = 0; i < count; i += 1) {
    const beat = harness.nextBeat()!;
    await harness.display(beat, true);
    await flushMicrotasks();
    beats.push(beat);
  }
  harness.game.destroy();
  return beats;
}

describe("typewriter tilde_effect and colon_effect", () => {
  test("variant typewriter colon_effect overrides :: on that variant line while other lines play shaky", async () => {
    const [robotBeat, normalBeat] = await runBeats(
      `${LAYOUT}
${WOBBLE}
define typewriter.robot {
  colon_effect = "wobble"
}

scene start
  BOT [robot]: ::x::
  BOT: ::x::
end
`,
      2,
    );

    const robotEvents = (robotBeat!.text?.["dialogue"] ?? []).filter(
      (e) => e.text === "x",
    );
    expect(robotEvents).toHaveLength(1);
    expect(robotEvents[0]).toMatchObject({
      text: "x",
      effects: [{ name: "wobble", index: 0 }],
    });

    const normalEvents = (normalBeat!.text?.["dialogue"] ?? []).filter(
      (e) => e.text === "x",
    );
    expect(normalEvents).toHaveLength(1);
    expect(normalEvents[0]).toMatchObject({
      text: "x",
      effects: [{ name: "shaky", index: 0 }],
    });
  });

  test("project setting neither property plays wavy on ~~ and shaky on ::", async () => {
    const [beat] = await runBeats(
      `${LAYOUT}
scene start
  ~~a~~ ::b::
end
`,
      1,
    );
    const events = beat!.text?.["action"] ?? [];
    expect(events.find((e) => e.text === "a")).toMatchObject({
      text: "a",
      effects: [{ name: "wavy", index: 0 }],
    });
    expect(events.find((e) => e.text === "b")).toMatchObject({
      text: "b",
      effects: [{ name: "shaky", index: 0 }],
    });
  });

  test("unknown tilde_effect name leaves ~~x~~ carrying no effect", async () => {
    const [beat] = await runBeats(
      `${LAYOUT}
define typewriter.broken {
  tilde_effect = "wobbel"
}

scene start
  BOT [broken]: ~~x~~
end
`,
      1,
      true,
    );
    const xEvent = (beat!.text?.["dialogue"] ?? []).find((e) => e.text === "x");
    expect(xEvent).toBeDefined();
    expect(xEvent!.effects).toBeUndefined();
  });
});
