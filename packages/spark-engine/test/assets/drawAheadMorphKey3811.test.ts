import { describe, expect, test } from "vitest";
import { blinkScript, talkingPortrait } from "@impower/sparkdown/test/morph/fixtures";
import { type File } from "@impower/sparkdown/src/compiler/types";
import { createHarness, flushMicrotasks } from "../ui/harness/uiTestHarness";

const art = (name: string) =>
  ({
    uri: `inmemory:///${name}.svg`,
    type: "image",
    name,
    ext: "svg",
    data: talkingPortrait(),
    src: `/file:/proj/${name}.svg?v=1`,
  }) as File;

const ASSETS = [art("mia"), art("hall"), art("frame")];

const TALK = `define morph.talk {
  blend = "cut"
  default = true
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
    duration = 0.16
  }
}
`;

const story = (picture: string, directive: string) => `define character.mia {
  name = "MIA"
}

define character.ann {
  name = "ANN"
}

define layeredimage.duo {
  assets = {
    ["base"] = image.frame,
    ["face"] = image.mia,
  }
}

${blinkScript()}
${TALK}
override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  talkbox {
    box { image }
    slot { dialogue | action | title | heading | transitional | exchange }
  }
}

define style.box {
  image = "frame"
  (@showing(action)) { image = "${picture}" }
}

scene start
  Line zero.

  MIA:
    [[show ${directive}]]
    Line one.
end
`;

const keys = (content: any) => (content?.morph?.plays ?? []).map((play: any) => [play.morph, play.ref.key]);

const batched = (messages: any[]) => messages.flatMap((m) => (m?.method === "ui/batch" ? m.params.messages : [m]));

const written = (messages: any[], target: string) =>
  batched(messages)
    .filter((m) => m?.method === "ui/write-image" && m.params.target === target && m.params.instructions[0]?.content)
    .at(-1)?.params.instructions[0].content;

const boxId = (root: any): string | undefined =>
  root.name.split(" ").includes("box") ? root.id : root.children.map(boxId).find(Boolean);

async function start(picture: string, directive: string) {
  const source = story(picture, directive);
  const lineOf = (text: string) => source.split("\n").findIndex((line) => line.includes(text));
  const harness = createHarness(source, lineOf("Line zero."), { assets: ASSETS });
  await harness.ready;
  harness.reset();
  harness.game.module.assets.onBeatSettled();
  const drawn = (target: string, name: string) =>
    harness.messages
      .filter((m) => m?.method === "assets/draw")
      .flatMap((m) => m.params.pictures)
      .find((p: any) => p.target === target && p.content.imageNames === name)?.content;
  return { harness, lineOf, drawn };
}

describe("the morph key drawn ahead is the key written (I-3811)", () => {
  test.each([
    ["a character's own picture", "mia", ["blink"]],
    ["a picture no character owns", "hall", ["blink", "talk"]],
    ["a layered picture", "duo", ["blink", "talk", "blink"]],
  ])("a style's picture: %s", async (_, picture, morphs) => {
    const { harness, drawn } = await start(picture, "portrait mia");
    const ahead = keys(drawn("box", picture));
    harness.reset();
    harness.game.connection.receive({
      jsonrpc: "2.0",
      method: "ui/style-image",
      params: { element: boxId((harness.game.module.ui as any)._root), image: picture },
    } as any);
    await flushMicrotasks(20);
    const shown = keys(written(harness.messages, "box"));
    expect(shown.map(([morph]: string[]) => morph)).toEqual(morphs);
    expect(ahead).toEqual(shown);
  });

  test.each([
    ["the speaker's portrait", "portrait", "mia"],
    ["a backdrop", "backdrop", "hall"],
    ["a layered picture", "backdrop", "duo"],
  ])("a beat's picture: %s", async (_, target, picture) => {
    const { harness, lineOf, drawn } = await start("mia", `${target} ${picture}`);
    const ahead = keys(drawn(target, picture));
    harness.reset();
    await harness.preview(lineOf("Line one."));
    const shown = keys(written(harness.messages, target));
    expect(shown.map(([morph]: string[]) => morph)).toContain("talk");
    expect(ahead).toEqual(shown);
  });

  test("a style and a beat that name one picture on one target each keep their own key", async () => {
    const { harness } = await start("mia", "box mia");
    const plays = harness.messages
      .filter((m) => m?.method === "assets/draw")
      .flatMap((m) => m.params.pictures)
      .filter((p: any) => p.target === "box" && p.content.imageNames === "mia")
      .map((p: any) => keys(p.content).map(([morph]: string[]) => morph));
    expect(plays).toHaveLength(2);
    expect(plays).toEqual(expect.arrayContaining([["blink"], ["blink", "talk"]]));
  });
});
