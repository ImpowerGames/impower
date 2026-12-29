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
  RAFFLES: slot line one
  RAFFLES: slot line two
end
`;

async function showNext(h: DOMHarness) {
  const beat = h.nextBeat();
  expect(beat).toBeDefined();
  const coordinator = new Coordinator(h.game, beat!);
  coordinator.onUpdate({ deltaMS: 0 } as Clock);
  await flushMicrotasks(30);
}

async function playBoth(body: string) {
  const h = createDOMHarness(story(body), 0, { reactive: true, autoOpenAll: false });
  await h.ready;
  h.jumpTo("start");
  await showNext(h);
  await showNext(h);
  return h;
}

const textsAt = (h: DOMHarness, selector: string) =>
  [...h.overlay.querySelectorAll<HTMLElement>(selector)].map((el) => el.textContent ?? "");

describe("a line's text inside a component's slot or a wrapper under the kind element (I-3182)", () => {
  test.each([
    [
      "a stream entry rooted at a kind-named element",
      "  stream {\n    template.bubble #kind=dialogue { framed { content { text } } }\n  }",
      ".phone > .stream > .bubble > .box > .content > .text",
      ["slot line one", "slot line two"],
    ],
    [
      "a plain layout",
      "  content #kind=dialogue { framed { content #kind=dialogue { text } } }",
      ".phone > .content[data-kind=dialogue] > .box > .content[data-kind=dialogue] > .text",
      ["slot line two"],
    ],
    [
      "a plain wrapper in a plain layout",
      "  content #kind=dialogue { wrap { content #kind=dialogue { text } } }",
      ".phone > .content[data-kind=dialogue] > .wrap > .content[data-kind=dialogue] > .text",
      ["slot line two"],
    ],
  ])("shows the line in a kind-named element around the text: %s", async (_, body, leaf, expected) => {
    const h = await playBoth(body);
    expect(textsAt(h, leaf), h.overlay.innerHTML).toEqual(expected);
  });

  test.each([
    [
      "a stream entry",
      "  stream {\n    template.bubble #kind=dialogue { framed { text } }\n  }",
      ".phone > .stream > .bubble > .box > .text",
      2,
    ],
    [
      "a plain layout",
      "  content #kind=dialogue { framed { text } }",
      ".phone > .content[data-kind=dialogue] > .box > .text",
      1,
    ],
  ])("leaves a text with no kind-named element directly around it empty: %s", async (_, body, leaf, count) => {
    const h = await playBoth(body);
    expect(textsAt(h, leaf), h.overlay.innerHTML).toEqual(Array.from({ length: count }, () => ""));
  });
});
