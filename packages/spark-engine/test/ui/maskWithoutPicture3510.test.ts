import { describe, expect, test } from "vitest";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { pictureStyleValue } from "../../src/game/modules/ui/classes/messages/WriteImageMessage";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const HIDDEN = "linear-gradient(transparent, transparent)";

const PICTURES = ["mia@happy", "sam@calm"].map((name) => ({
  uri: `file:///${name}.png`,
  type: "image",
  name,
  ext: "png",
  src: `https://example.com/${name}.png`,
}));

const STORY = `define mia as character with
  name = "MIA"
end

define sam as character with
  name = "SAM"
end

layout main {
  stage {
    portrait #clear {
      mask.shadow
      image
    }
    cast {
      template.actor {
        portrait #clear {
          mask.shadow
          image
        }
      }
    }
  }
}

style shadow {
  opacity = 0.3
  > * {
    background_color = black
  }
}

scene start
  [[mia@happy]]
  MIA: One.
  He fiddles with the cushion tassels.
  [[sam@calm]]
  SAM: Two.
end
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    (m?.method === "ui/batch" || m?.method === "ui/beat") && Array.isArray(m.params?.messages) ? wire(m.params.messages) : [m],
  );

const maskPictures = (messages: any[]) => {
  const names = new Map<string, string>();
  const made: { parent: string; maskImage: unknown }[] = [];
  for (const m of wire(messages)) {
    if (m?.method !== "ui/create") continue;
    const { element, parent, name, style } = m.params ?? {};
    names.set(element, name ?? "");
    if (name === "instance" && (names.get(parent) ?? "").split(" ").includes("mask")) {
      made.push({ parent: names.get(parent)!, maskImage: style?.mask_image });
    }
  }
  return made;
};

describe("a mask with no picture paints nothing (#3510)", () => {
  test("every mask picture span made with no picture carries the transparent mask, in a plain portrait and in each cast entry", async () => {
    const h = createHarness(STORY, 0, { reactive: true, assets: PICTURES as never });
    await h.ready;
    expect(h.errors).toEqual([]);
    const atStart = maskPictures(h.messages);
    expect(atStart.length).toBeGreaterThan(0);
    expect(atStart.map((span) => span.maskImage)).toEqual(atStart.map(() => HIDDEN));

    h.jumpToFlow("start");
    const counts: number[] = [];
    for (let beat = h.nextBeat(); beat; beat = h.nextBeat()) {
      new Coordinator(h.game, beat);
      await flushMicrotasks(20);
      counts.push(maskPictures(h.messages).length);
    }
    const all = maskPictures(h.messages);
    expect(counts.at(-1)).toBeGreaterThan(atStart.length);
    expect(all.map((span) => span.maskImage)).toEqual(all.map(() => HIDDEN));
  });

  test("a mask background with no layer to show becomes the transparent mask, and any other value is kept", () => {
    for (const empty of ["", "none", "none, none", " none ,none "]) {
      expect(pictureStyleValue("mask_image", empty)).toBe(HIDDEN);
    }
    for (const shown of ['url("a.png")', 'none, url("a.png")', HIDDEN]) {
      expect(pictureStyleValue("mask_image", shown)).toBe(shown);
    }
    for (const background of ["", "none", 'url("a.png")']) {
      expect(pictureStyleValue("background_image", background)).toBe(background);
    }
  });
});
