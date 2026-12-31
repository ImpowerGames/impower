import { type File } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test } from "vitest";
import { type Game } from "../../src/game/core/classes/Game";
import {
  createHarness,
  flattenMessages,
  flushMicrotasks,
} from "./harness/uiTestHarness";

const FONTS: File[] = [
  {
    uri: "inmemory:///chelsea.ttf",
    type: "font",
    name: "chelsea_market",
    ext: "ttf",
    src: "/file:/proj/chelsea.ttf?v=1",
  } as File,
  {
    uri: "inmemory:///courier.ttf",
    type: "font",
    name: "courier_prime_sans",
    ext: "ttf",
    src: "/file:/proj/courier.ttf?v=1",
  } as File,
];

const STORY = `define font.chelsea_market {
  font_family = "chelsea_market"
}

define font.courier_prime_sans {
  font_family = "courier_prime_sans"
}

override style.stage {
  font_family = font.chelsea_market
}

define style.hud {
  font_family = font.courier_prime_sans
  (>> stats) {
    font_family = font.courier_prime_sans
  }
}

override style.dialogue {
  (>> speakername) {
    font_family = font.chelsea_market
  }
  (>> pip_raffles) {
    display = "none"
  }
  (@speaker(raffles)) {
    (>> pip_raffles) {
      display = "block"
    }
  }
}

define character.raffles {
  name = "RAFFLES"
}

replace layout stage {
  backdrop { image "black" }
}

replace layout textbox {
  talkbox {
    slot { dialogue | action | title | heading | transitional | exchange | hud }
  }
}

replace layout dialogue {
  speakerinfo {
    pip.pip_raffles { text "♠" }
    speakername #clear { text }
  }
  content #clear { text }
}

replace layout action {
  content #clear { text }
}

layout hud {
  stats #clear { text }
}

scene start
  Raffles sighs.
  raffles: Alright.
end
`;

const batches = (messages: any[]) =>
  messages
    .filter((m) => m.method === "ui/batch" && m.params?.beat !== undefined)
    .map((m) => m.params);

const opsOf = (batch: any) => flattenMessages(batch.messages);

const screenOps = (messages: any[]) =>
  flattenMessages(messages).filter(
    (m) =>
      m.method?.startsWith("ui/") &&
      !(m.method === "ui/batch" && m.params?.beat !== undefined),
  );

describe("Play connect composes initial reconcile atomically (#3714)", () => {
  test("does not flush partial reconcile or showing reset while fonts are loading, and delivers one swept batch", async () => {
    const h = createHarness(STORY, 0, {
      assets: FONTS,
      holdAssets: true,
      beforeConnect: (game: Game) => {
        game.context.system.composeBeats = true;
        game.context.system.previewing = undefined;
      },
    });

    await flushMicrotasks(20);
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    expect(screenOps(h.messages)).toEqual([]);
    expect(batches(h.messages)).toEqual([]);

    for (let i = 0; i < 5; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
    }
    await h.ready;

    expect(screenOps(h.messages)).toEqual([]);
    const [batch, ...more] = batches(h.messages);
    expect(more).toEqual([]);
    expect(batch).toBeTruthy();
    expect(batch.sweep).toBe(true);
    expect(opsOf(batch).some((m: any) => m.method === "ui/reconcile-begin")).toBe(true);
    expect(opsOf(batch).some((m: any) => m.method === "ui/create")).toBe(true);

    h.reset();
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(10);
    expect(screenOps(h.messages)).toEqual([]);
    expect(batches(h.messages)).toEqual([]);
  });

  test("a Play connect superseded during restore does not prematurely flush the newer connect's display composition", async () => {
    const h = createHarness(STORY, 0, {
      assets: FONTS,
      holdAssets: true,
      beforeConnect: (game: Game) => {
        game.context.system.composeBeats = true;
        game.context.system.previewing = undefined;
      },
    });
    for (let i = 0; i < 5; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
    }
    await h.ready;

    const origRestore = h.game.module.ui.onRestore.bind(h.game.module.ui);
    let resolveRestore!: () => void;
    let restorePaused = false;
    h.game.module.ui.onRestore = async () => {
      if (!restorePaused) {
        restorePaused = true;
        await new Promise<void>((resolve) => {
          resolveRestore = resolve;
        });
        return;
      }
      return origRestore();
    };
    h.reset();

    const first = h.reconnect();
    await flushMicrotasks(20);
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);
    for (let i = 0; i < 5 && !restorePaused; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
    }
    expect(restorePaused).toBe(true);
    expect(batches(h.messages)).toEqual([]);

    const second = h.reconnect();
    await flushMicrotasks(20);
    expect(h.heldAssetLoadCount()).toBeGreaterThan(0);

    resolveRestore();
    await flushMicrotasks(20);
    await first;
    expect(screenOps(h.messages)).toEqual([]);
    expect(batches(h.messages)).toEqual([]);

    for (let i = 0; i < 5; i += 1) {
      h.releaseAssets();
      await flushMicrotasks(20);
    }
    await second;
    expect(screenOps(h.messages)).toEqual([]);
    const [batch, ...more] = batches(h.messages);
    expect(more).toEqual([]);
    expect(batch?.sweep).toBe(true);
  });
});
