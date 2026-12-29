import { describe, expect, test } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { createDOMHarness, flushMicrotasks, type DOMHarness } from "./domTestHarness";

const story = (body: string) => `define character.RAFFLES {
  name = "RAFFLES"
}

component framed {
  box {
    slot
  }
}

layout phone {
${body}
}

scene start
  [[open phone]]
  RAFFLES: first line
  The street is empty.
  RAFFLES: second line
end
`;

async function playAll(body: string) {
  const h = createDOMHarness(story(body), 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  h.jumpTo("start");
  for (let i = 0; i < 3; i += 1) {
    const beat = h.nextBeat();
    expect(beat).toBeDefined();
    new Coordinator(h.game, beat!).onUpdate({ deltaMS: 0 } as Clock);
    await flushMicrotasks(30);
  }
  return h;
}

const textsAt = (h: DOMHarness, selector: string) =>
  [...h.overlay.querySelectorAll<HTMLElement>(selector)].map((el) => el.textContent ?? "");

describe("a stream entry made from a template element shows its line in the player (#3206)", () => {
  test("a template that wraps the kind element in a component shows each line in that element", async () => {
    const h = await playAll("  stream {\n    template.bubble { framed { content #kind=dialogue { text } } }\n  }");
    expect(textsAt(h, ".phone > .stream > .template.bubble > .box > .content[data-kind=dialogue] > .text"), h.overlay.innerHTML).toEqual([
      "first line",
      "second line",
    ]);
  });

  test("a template carrying the kind as a class shows each line in its own text", async () => {
    const h = await playAll("  stream {\n    template.bubble #kind=dialogue { text }\n  }");
    expect(textsAt(h, ".phone > .stream > .template[data-kind=dialogue].bubble > .text"), h.overlay.innerHTML).toEqual([
      "first line",
      "second line",
    ]);
  });

  test("a template holding a dialogue element and an action element takes both kinds, each in its own element", async () => {
    const h = await playAll("  stream {\n    template.note { content #kind=dialogue { text }; content #kind=action { text } }\n  }");
    expect(textsAt(h, ".phone > .stream > .template.note"), h.overlay.innerHTML).toEqual([
      "first line",
      "The street is empty.",
      "second line",
    ]);
  });

  test("a child of the stream that is not a template makes no entries", async () => {
    const h = await playAll("  stream {\n    content.bubble #kind=dialogue { content #kind=dialogue { text } }\n  }");
    expect(h.overlay.querySelectorAll(".phone > .stream > *").length, h.overlay.innerHTML).toBe(0);
  });
});
