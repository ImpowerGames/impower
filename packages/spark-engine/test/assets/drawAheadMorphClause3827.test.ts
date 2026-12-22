import { describe, expect, test } from "vitest";
import { blinkScript, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import { type File } from "@impower/sparkdown/src/compiler/types";
import { createHarness } from "../ui/harness/uiTestHarness";

const ASSETS = [
  {
    uri: "inmemory:///mia.svg",
    type: "image",
    name: "mia",
    ext: "svg",
    data: talkingPortrait(),
    src: "/file:/proj/mia.svg?v=1",
  },
] as File[];

const talk = (name: string, chosen: boolean, duration: number) => `define morph.${name} {
  blend = "cut"
  default = ${chosen}
  keyframes {
    (from) {
      mouth {
        state = "closed"
      }
    }
    (50%) {
      mouth {
        state = "open"
      }
    }
    (to) {
      mouth {
        state = "closed"
      }
    }
  }
  timing {
    trigger = "speech"
    duration = ${duration}
  }
}
`;

const story = (first: string, second: string) => `define character.mia {
  name = "MIA"
}

define framing.close {
  zoom = 1.5
}

${blinkScript()}
${talk("talk", true, 0.16)}
${talk("mumble", false, 0.4)}
scene start
  Line zero.

  MIA:
    [[show portrait ${first}]]
    Line one.

  MIA:
    [[show portrait ${second}]]
    Line two.
end
`;

const plays = (content: any): string[][] =>
  (content?.morph?.plays ?? []).map((play: any) => [play.morph, play.ref.key]);

const batched = (messages: any[]) =>
  messages.flatMap((m) => (m?.method === "ui/batch" ? m.params.messages : [m]));

async function start(first: string, second = first) {
  const source = story(first, second);
  const lineOf = (text: string) => source.split("\n").findIndex((line) => line.includes(text));
  const harness = createHarness(source, lineOf("Line zero."), { assets: ASSETS });
  await harness.ready;
  return {
    show: async (line: string) => {
      harness.reset();
      await harness.preview(lineOf(line));
      return plays(
        batched(harness.messages)
          .filter((m) => m?.method === "ui/write-image" && m.params.target === "portrait" && m.params.instructions[0]?.content)
          .at(-1)?.params.instructions[0].content,
      );
    },
    ahead: () => {
      harness.reset();
      harness.game.module.assets.onBeatSettled();
      return harness.messages
        .filter((m) => m?.method === "assets/draw")
        .flatMap((m) => m.params.pictures)
        .filter((p: any) => p.target === "portrait")
        .map((p: any) => ({ plays: plays(p.content), zoom: p.zoom, distance: p.distance }));
    },
  };
}

describe("a picture with a morph clause is drawn ahead with the plays it is written with (I-3827)", () => {
  test.each([
    ["none", "mia morph none", ["blink"]],
    ["a named speech morph", "mia morph mumble", ["blink", "mumble"]],
    ["no clause", "mia", ["blink", "talk"]],
  ])("%s", async (_, directive, morphs) => {
    const { show, ahead } = await start(directive);
    const listed = ahead();
    const written = await show("Line one.");
    expect(written.map(([morph]) => morph)).toEqual(morphs);
    expect(listed.map((p) => p.plays)).toEqual([written]);
  });

  test.each([
    ["adds a clause", "mia", "mia morph none"],
    ["drops the clause", "mia morph none", "mia"],
    ["names another morph", "mia morph none", "mia morph mumble"],
  ])("the picture on screen shown again by a line that %s", async (_, first, second) => {
    const { show, ahead } = await start(first, second);
    const now = await show("Line one.");
    const listed = ahead().map((p) => p.plays);
    const next = await show("Line two.");
    expect(next).not.toEqual(now);
    expect(listed).toHaveLength(2);
    expect(listed).toEqual(expect.arrayContaining([now, next]));
  });

  test("the picture on screen shown again with the same clause is one picture", async () => {
    const { show, ahead } = await start("mia morph none", "mia at close morph none");
    const now = await show("Line one.");
    expect(ahead()).toEqual([{ plays: now, zoom: 1, distance: 1 }]);
  });

  test("two lines whose clauses come to the same morphs share one picture, at the nearer line and the larger zoom", async () => {
    const plain = (await start("mia", "mia at close")).ahead();
    expect(plain).toHaveLength(1);
    expect(plain[0]!.zoom).toBe(1.5);
    expect((await start("mia", "mia at close morph talk")).ahead()).toEqual(plain);
  });
});
