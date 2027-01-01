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

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {}
  slot { dialogue | action | title | heading | transitional | exchange }
}

replace layout dialogue {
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
    content #clear {
      text
    }
  }
}

replace layout action {
  page {
    content #clear {
      text
    }
  }
}

override style.textbox {
  (>> frame) {
    transition_duration = "80ms"
  }
  (@showing(action)) {
    (>> frame) {
      opacity = 0.9
    }
  }
}

override style.dialogue {
  (> content) {
    (@hide) {
      opacity = 0
      transition_duration = "80ms"
    }
  }
  (>> pip) {
    display = "none"
  }
  (@speaker(bunny)) {
    (>> pip_bunny) {
      display = "block"
    }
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

const LAYOUT_MOTION_SOURCE = `define character.bunny {
  name = "BUNNY"
}

define character.raffles {
  name = "RAFFLES"
}

override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  frame {}
  slot { dialogue | action | title | heading | transitional | exchange }
}

replace layout dialogue {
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
    content #clear {
      text
    }
  }
}

replace layout action {
  page {
    content #clear {
      text
    }
  }
}

override style.textbox {
  (>> frame) {
    transition = "layout 80ms"
  }
  (@showing(action)) {
    (>> frame) {
      opacity = 0.9
    }
  }
}

override style.dialogue {
  (>> pip) {
    display = "none"
  }
  (@speaker(bunny)) {
    (>> pip_bunny) {
      display = "block"
    }
  }
}

scene start
  BUNNY:
    Uugh...

  RAFFLES:
    Hey.

  Bunny sits on the arm of the sofa --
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

const lineMarksOutsideBeats = (messages: any[]): unknown[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && m?.params?.beat !== undefined
      ? []
      : m?.method === "ui/batch" && Array.isArray(m.params?.messages)
        ? lineMarksOutsideBeats(m.params.messages)
        : m?.method === "ui/showing" && m.params?.line
          ? [m.params.line]
          : [],
  );

describe("data-speaker updates in the line's own batch rather than an earlier one (#3731)", () => {
  test("dialogue -> action clears data-speaker in the line's first batch, beside dialogue's departure and action's arrival (#3799)", async () => {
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

    expect(lineClearIndex).toBe(0);
    expect(actionCommitIndex).toBe(0);
    expect(batches[0]?.params?.beat).toBeDefined();
    expect(
      flattenBatch(batches[0]?.params?.messages ?? []).flatMap((m: any) =>
        m?.method === "ui/presence" ? m.params.effects.filter((effect: any) => effect.lifts && effect.removed) : [],
      ),
    ).toHaveLength(1);
    expect(flattenBatch(h.messages).filter((m: any) => m?.method === "ui/destroy")).toHaveLength(1);
    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);
  });

  test("data-speaker is cleared in the line's first batch, and a batch flushed while dialogue still leaves carries no line marks", async () => {
    const h = createHarness(SOURCE, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: live,
      holdPresence: true,
    });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    const beat1 = h.nextBeat()!;
    const c1 = new Coordinator(h.game, beat1);
    await flushMicrotasks(20);
    c1.onUpdate({ deltaMS: 100 } as Clock);
    await flushMicrotasks(20);
    h.releasePresence();
    await flushMicrotasks(30);

    h.messages.length = 0;
    const beat2 = h.nextBeat()!;
    const c2 = new Coordinator(h.game, beat2);
    await flushMicrotasks(20);
    c2.onUpdate({ deltaMS: 100 } as Clock);
    await flushMicrotasks(20);

    (h.game.module.ui as any).markFocused(["frame"], 0);
    await flushMicrotasks(20);

    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);

    h.releasePresence();
    await flushMicrotasks(30);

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
    expect([lineClearIndex, actionCommitIndex]).toEqual([0, 0]);
    expect(batches[0]?.params?.beat).toBeDefined();
    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);
  });

  test("non-removal layout leave motion updates data-speaker in the beat batch, never in a non-beat batch", async () => {
    const h = createHarness(LAYOUT_MOTION_SOURCE, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: live,
    });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    await displayLive(h, h.nextBeat());

    h.messages.length = 0;
    await displayLive(h, h.nextBeat());
    const s2sBatches = h.messages.filter((m: any) => m?.method === "ui/batch");
    const rafflesIndex = s2sBatches.findIndex((b: any) =>
      flattenBatch(b.params?.messages ?? []).some(
        (m: any) => m?.method === "ui/showing" && m.params?.line?.speaker === "raffles",
      ),
    );
    expect(rafflesIndex).toBe(0);
    expect(s2sBatches[0]?.params?.beat).toBeDefined();
    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);

    h.messages.length = 0;
    await displayLive(h, h.nextBeat());
    const d2aBatches = h.messages.filter((m: any) => m?.method === "ui/batch");
    const clearIndex = d2aBatches.findIndex((b: any) =>
      flattenBatch(b.params?.messages ?? []).some(
        (m: any) => m?.method === "ui/showing" && m.params?.line !== undefined && m.params.line.speaker === undefined,
      ),
    );
    expect(clearIndex).toBe(0);
    expect(d2aBatches[0]?.params?.beat).toBeDefined();
    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);
  });

  test("action -> dialogue sets data-speaker in a beat batch with no non-beat line marks", async () => {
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
    expect(batches[lineSetIndex]?.params?.beat).toBeDefined();
    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);
  });

  test("data-speaker is cleared in the line's first batch, and a display composed while dialogue still leaves carries no line marks", async () => {
    const h = createHarness(SOURCE, 0, {
      reactive: true,
      autoOpenAll: false,
      beforeConnect: live,
      holdPresence: true,
    });
    await h.ready;
    await flushMicrotasks(10);
    h.jumpToFlow("start");
    const beat1 = h.nextBeat()!;
    const c1 = new Coordinator(h.game, beat1);
    await flushMicrotasks(20);
    c1.onUpdate({ deltaMS: 100 } as Clock);
    await flushMicrotasks(20);
    h.releasePresence();
    await flushMicrotasks(30);

    h.messages.length = 0;
    const beat2 = h.nextBeat()!;
    const c2 = new Coordinator(h.game, beat2);
    await flushMicrotasks(20);
    c2.onUpdate({ deltaMS: 100 } as Clock);
    await flushMicrotasks(20);

    const ui = h.game.module.ui as any;
    expect(ui.composer.composing).toBe(false);
    ui.composer.composeDisplay(() => expect(ui.composer.kind).toBe("display"));
    await flushMicrotasks(20);

    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);

    h.releasePresence();
    await flushMicrotasks(30);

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
    expect([lineClearIndex, actionCommitIndex]).toEqual([0, 0]);
    expect(batches[0]?.params?.beat).toBeDefined();
    expect(lineMarksOutsideBeats(h.messages)).toEqual([]);
  });
});
