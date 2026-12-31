import { describe, expect, test } from "vitest";
import {
  click,
  coordinator,
  release,
  startHeld,
  updateGame,
  wroteText,
} from "./harness/reactiveDrivers";
import { wire } from "./harness/wireMessages";
import { createHarness } from "./harness/uiTestHarness";

type Harness = ReturnType<typeof createHarness>;

const LONG = "The first message has plenty of words to type slowly.";
const FINAL = "The final message.";

const source = `override config.ui {
  layouts_initial = { }
}

define character.jo {
  name = "JO"
}

define image.painting {
  src = "https://example.com/painting.png"
}

define audio.chime {
  src = "https://example.com/chime.wav"
}

replace layout textbox {
  panel {
    illustration { image }
    slot { dialogue | action | title | heading | transitional | exchange | handset }
  }
}

replace layout dialogue {
  speakername #clear { text }
  content #clear { text }
}

layout handset {
  thread {
    stream #advance=auto {
      template.bubble #kind=dialogue #variant=message { text }
    }
  }
}

scene start
  JO: Ready to go.
  JO [message]: ${LONG}
  ((play music chime loop))
  JO [message]: The following message.
  [[show backdrop painting]] JO [message]: ${FINAL}
end
`;

const shownText = (h: Harness) =>
  (coordinator(h)?._instructions?.text?.["dialogue"] ?? []).map((i: any) => i.text).join("");

const finalStarted = (h: Harness) =>
  shownText(h) === FINAL && coordinator(h)?._startedExecution === true;

const loops = (h: Harness) =>
  [...h.game.module.audio.loopsPlaying()].map(([channel, sounds]) => [channel, [...sounds.keys()].sort()]);

const prefetched = (h: Harness) =>
  wire(h.messages)
    .filter((m: any) => m?.method === "assets/prefetch")
    .flatMap((m: any) => m.params.items.map((item: any) => item.src ?? item.params?.src));

describe("a gathered stream run's sounds and pictures are requested before its first line, and each happens on its own line (#3227)", () => {
  test("asks the player to load the run's music and picture by the time the run's first line shows", async () => {
    const h = await startHeld(source);
    await click(h);
    expect(shownText(h)).toBe(LONG);
    expect(coordinator(h)?._startedExecution).toBe(false);
    expect(prefetched(h)).toEqual(
      expect.arrayContaining(["https://example.com/painting.png", "https://example.com/chime.wav"]),
    );
  });

  test("starts the music and shows the picture only when their own lines start", async () => {
    const h = await startHeld(source);
    await click(h);
    for (let count = 0; count < 3; count++) {
      await release(h);
      await updateGame(h, 10);
    }
    expect(shownText(h)).toBe(LONG);
    expect(loops(h)).toEqual([]);
    expect(h.game.module.ui.image.shown("backdrop")).toBeUndefined();
    expect(coordinator(h)?._instructions?.auto).toBe(true);
    await click(h);
    for (let count = 0; count < 12 && !finalStarted(h); count++) {
      await release(h);
      await updateGame(h, 100);
    }
    expect(finalStarted(h)).toBe(true);
    expect(wroteText(h, FINAL)).toBe(true);
    expect(loops(h)).toEqual([["music", ["audio.chime"]]]);
    expect(h.game.module.ui.image.shown("backdrop")?.assets).toEqual(["painting"]);
  });
});
