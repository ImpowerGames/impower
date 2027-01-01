import { describe, expect, test } from "vitest";
import type { Game } from "../../src/game/core/classes/Game";
import { createHarness, flushMicrotasks } from "./harness/uiTestHarness";

const SOURCE = `define image.raffles {
  src = "https://example.com/raffles.png"
}

override animation.shake {
  keyframes {
    transform = "translateX(-8px)"
  }
}

override style.stage {
  (>> portrait) {
    opacity = 1
    transition_property = "opacity"
    transition_duration = "0.22s"
    (@initial) {
      opacity = 0
    }
  }
}

replace layout stage {
  portrait #clear {
    image
  }
}
replace layout main {
  content #kind=dialogue #clear {
    text
  }
}

scene start
  [[show portrait raffles]]
  First line.
  [[animate stage with shake]]
  Second line.
end
`;

const wire = (messages: any[]): any[] =>
  messages.flatMap((m: any) =>
    m?.method === "ui/batch" && Array.isArray(m.params?.messages)
      ? wire(m.params.messages)
      : [m],
  );

const playing = (game: Game) => {
  game.context.system.previewing = undefined;
  game.context.system.composeBeats = true;
};

describe("animate-only command on container does not trigger data-presence arrival (#3745)", () => {
  test("[[animate stage with shake]] plays target animation without setting data-presence=initial/show on stage", async () => {
    const h = createHarness(SOURCE, 0, {
      reactive: true,
      beforeConnect: playing,
    });
    await h.ready;
    expect(h.errors).toEqual([]);

    const initial = wire(h.messages);
    const stageIds = new Set<string>(
      initial
        .filter((m) => m?.method === "ui/create" && m.params?.name === "stage")
        .map((m) => m.params.element),
    );
    expect(stageIds.size).toBeGreaterThan(0);

    h.jumpToFlow("start");
    h.reset();

    const first = h.nextBeat();
    expect(first).toBeDefined();
    await h.display(first!, false);
    await flushMicrotasks(20);

    const second = h.nextBeat();
    expect(second).toBeDefined();
    await h.display(second!, false);
    await flushMicrotasks(20);

    const all = wire(h.messages);

    const stageImageWrites = all.filter(
      (m) => m?.method === "ui/write-image" && m.params?.target === "stage",
    );
    expect(stageImageWrites.length).toBeGreaterThan(0);
    const hasShake = stageImageWrites.some((m) =>
      m.params?.instructions?.some(
        (inst: any) =>
          Array.isArray(inst.targetAnimations) &&
          inst.targetAnimations.some((a: any) => a?.$name === "shake"),
      ),
    );
    expect(hasShake).toBe(true);

    const stagePresence = all
      .filter(
        (m) =>
          (m?.method === "ui/create" || m?.method === "ui/update") &&
          stageIds.has(m.params?.element) &&
          m.params?.attributes &&
          "data-presence" in m.params.attributes,
      )
      .map((m) => m.params.attributes["data-presence"]);
    expect(stagePresence).not.toContain("initial");
    expect(stagePresence).not.toContain("show");
  });

  test("asset-bearing [[animate portrait raffles with shake]] still triggers normal image arrival", async () => {
    const assetAnimateSource = `define image.raffles {
  src = "https://example.com/raffles.png"
}

override animation.shake {
  keyframes {
    transform = "translateX(-8px)"
  }
}

override style.stage {
  (>> portrait) {
    opacity = 1
    transition_property = "opacity"
    transition_duration = "0.22s"
    (@initial) {
      opacity = 0
    }
  }
}

replace layout stage {
  portrait #clear {
    image
  }
}
replace layout main {
  content #kind=dialogue #clear {
    text
  }
}

scene start
  [[animate portrait raffles with shake]]
  Line with animated image arrival.
end
`;

    const h = createHarness(assetAnimateSource, 0, {
      reactive: true,
      beforeConnect: playing,
    });
    await h.ready;
    expect(h.errors).toEqual([]);

    const initial = wire(h.messages);
    const portraitIds = new Set<string>(
      initial
        .filter((m) => m?.method === "ui/create" && m.params?.name === "portrait")
        .map((m) => m.params.element),
    );
    expect(portraitIds.size).toBeGreaterThan(0);

    h.jumpToFlow("start");
    h.reset();

    const first = h.nextBeat();
    expect(first).toBeDefined();
    await h.display(first!, false);
    await flushMicrotasks(20);

    const all = wire(h.messages);
    const portraitPresence = all
      .filter(
        (m) =>
          (m?.method === "ui/create" || m?.method === "ui/update") &&
          portraitIds.has(m.params?.element) &&
          m.params?.attributes &&
          "data-presence" in m.params.attributes,
      )
      .map((m) => m.params.attributes["data-presence"]);
    expect(portraitPresence).toContain("initial");
  });
});
