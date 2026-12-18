import { describe, expect, test } from "vitest";
import type { Clock } from "../../src/game/core/classes/Clock";
import { Coordinator } from "../../src/game/core/classes/Coordinator";
import { createHarness, flushMicrotasks, type UIHarness } from "./harness/uiTestHarness";

const SOURCE = `define character.bunny {
  name = "BUNNY"
}

define character.raffles {
  name = "RAFFLES"
}

define config.ui {
  layouts_initial = { "textbox" }
}

layout textbox {
  frame {}
}

layout dialogue in textbox {
  speakerinfo {
    pip.pip_bunny {
      stroke "♥"
      text "♥"
    }
    speakername #clear {
      stroke
      text
    }
  }
  page {
    dialogue #clear {
      text
    }
  }
}

layout action in textbox {
  page {
    action #clear {
      text
    }
  }
}

define style.frame {
  transition_duration = "80ms"
  (@showing(action)) {
    opacity = 0.9
  }
}

define style.dialogue {
  (@hide) {
    opacity = 0
    transition_duration = "80ms"
  }
}

define style.pip {
  display = "none"
}

define style.pip_bunny {
  (@speaker(bunny)) {
    display = "block"
  }
}

scene start
  BUNNY:
    Uugh...

  Bunny sits on the arm of the sofa --

  RAFFLES:
    Hey.
end
`;

const live = (game: any) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

async function displayLive(h: UIHarness, beat: any) {
  const coordinator = new Coordinator(h.game, beat);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks(20);
    coordinator.onUpdate({ deltaMS: 100 } as Clock);
  }
  await flushMicrotasks(30);
}

const flattenBatch = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages)
      ? flattenBatch(m.params.messages)
      : [m],
  );

describe("data-speaker updates with layout retirement rather than an earlier batch (#3731)", () => {
  test("dialogue -> action clears data-speaker in the same batch that commits the action layout", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, beforeConnect: live });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await displayLive(h, h.nextBeat());
    h.messages.length = 0;
    await displayLive(h, h.nextBeat());

    const batches = h.messages.filter((m: any) => m?.method === "ui/batch");
    const lineClearIndex = batches.findIndex((b: any) =>
      flattenBatch(b.params?.messages ?? []).some(
        (m: any) => m?.method === "ui/showing" && m.params?.line !== undefined && m.params.line.speaker === undefined,
      ),
    );
    const actionCommitIndex = batches.findIndex((b: any) =>
      flattenBatch(b.params?.messages ?? []).some(
        (m: any) => m?.method === "ui/showing" && m.params?.changes?.action === 1,
      ),
    );

    expect(lineClearIndex).toBeGreaterThan(0);
    expect(actionCommitIndex).toBeGreaterThan(0);
    expect(lineClearIndex).toBe(actionCommitIndex);
  });

  test("action -> dialogue sets data-speaker in the beat batch for the incoming speaker", async () => {
    const h = createHarness(SOURCE, 0, { reactive: true, autoOpenAll: false, beforeConnect: live });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await displayLive(h, h.nextBeat());
    await displayLive(h, h.nextBeat());
    h.messages.length = 0;
    await displayLive(h, h.nextBeat());

    const batches = h.messages.filter((m: any) => m?.method === "ui/batch");
    const lineSetIndex = batches.findIndex((b: any) =>
      flattenBatch(b.params?.messages ?? []).some(
        (m: any) => m?.method === "ui/showing" && m.params?.line?.speaker === "raffles",
      ),
    );
    expect(lineSetIndex).toBeGreaterThanOrEqual(0);
  });
});
