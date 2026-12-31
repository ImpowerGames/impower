import { PlayBeatMessage } from "@impower/spark-editor-protocol/src/protocols/preview/PlayBeatMessage";
import { StartGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/StartGameMessage";
import { afterEach, describe, expect, it } from "vitest";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";

const LAYOUTS = `define style.styled {
  (>> panel) {
    opacity = 1
    (@initial) { opacity = 0 }
    (@show) { transition_duration = "1500ms" }
    (@hide) { opacity = 0, transition_duration = "1500ms" }
  }
}

define style.outgoing {
  (>> panel) {
    opacity = 1
    (@initial) { opacity = 0 }
    (@show) { transition_duration = "1500ms" }
    (@hide) { opacity = 0, transition_duration = "1500ms" }
  }
}

layout styled {
  panel {
    text "Styled"
  }
}

layout outgoing {
  panel {
    text "Outgoing"
  }
}
`;

const OPENS = `${LAYOUTS}
scene start
  Setup.
  Arrive. [[open styled]]
  Stay.
end
`;

const SWAPS = `${LAYOUTS}
scene start
  Setup. [[open outgoing]]
  Arrive. [[close outgoing]] [[open styled]]
  Stay.
end
`;

const BACKDROP = `define image.bg {
  src = "https://example.com/bg.png"
}

scene start
  HERO: First line.
  HERO: Selected line. [[show backdrop bg]]
  HERO: Next line.
end
`;

type Harness =Awaited<ReturnType<typeof createPlayerHarness>>;

let harness: Harness | undefined;

afterEach(() => {
  harness?.dispose();
  harness = undefined;
});

interface Transition {
  presence: string;
  text: string;
  duration: number;
  end: () => void;
}

interface ClassRule {
  base: Record<string, string>;
  states: Record<string, Record<string, string>>;
}

const declarations = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split(";")
      .map((declaration) => declaration.trim())
      .filter((declaration) => declaration.includes(":"))
      .map((declaration) => {
        const colon = declaration.indexOf(":");
        return [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim()];
      }),
  );

const classRule = (css: string, owner: string, part: string): ClassRule | null => {
  const owned = css.indexOf(`#game .${owner} {`);
  const start = css.indexOf(`.${part} {`, owned);
  if (owned < 0 || start < 0) {
    return null;
  }
  const states: Record<string, Record<string, string>> = {};
  let own = "";
  let nested = "";
  let selector = "";
  let depth = 1;
  for (let i = css.indexOf("{", start) + 1; i < css.length && depth > 0; i += 1) {
    const c = css[i]!;
    if (c === "{") {
      depth += 1;
      if (depth === 2) {
        const cut = own.lastIndexOf(";") + 1;
        selector = own.slice(cut);
        own = own.slice(0, cut);
        nested = "";
        continue;
      }
    } else if (c === "}") {
      depth -= 1;
      if (depth === 1) {
        const state = /data-presence="(\w+)"/.exec(selector)?.[1];
        if (state) {
          states[state] = declarations(nested);
        }
        continue;
      }
    }
    if (depth === 1) {
      own += c;
    } else if (depth > 1) {
      nested += c;
    }
  }
  return { base: declarations(own), states };
};

const authoredTransition = (element: Element, presence: string): number | null => {
  const css = [...element.ownerDocument.querySelectorAll("style")].map((style) => style.textContent ?? "").join("\n");
  const owner = element.closest(".styled") ? "styled" : "outgoing";
  const classes = new Set([element, ...element.querySelectorAll("*")].flatMap((e) => [...e.classList]));
  for (const name of classes) {
    const rule = classRule(css, owner, name);
    const moving = rule?.states[presence];
    const duration = /^([\d.]+)(ms|s)$/.exec(moving?.["transition-duration"] ?? "");
    if (!rule || !moving || !duration) {
      continue;
    }
    const changed = presence === "show" ? (rule.states["initial"] ?? {}) : moving;
    const changes = Object.entries(changed).some(
      ([property, value]) => !property.startsWith("transition") && rule.base[property] !== value,
    );
    if (changes) {
      return Number(duration[1]) * (duration[2] === "s" ? 1000 : 1);
    }
  }
  return null;
};

const holdTransitions = (player: Harness): Transition[] => {
  const win = player.overlay.ownerDocument.defaultView as any;
  const started: Transition[] = [];
  const running = new WeakMap<Element, { presence: string; animation: any }>();
  win.Element.prototype.getAnimations = function (this: Element) {
    const presence = this.getAttribute("data-presence");
    const text = this.textContent?.trim() ?? "";
    if ((presence !== "show" && presence !== "hide") || (text !== "Styled" && text !== "Outgoing")) {
      return [];
    }
    const duration = authoredTransition(this, presence);
    if (!duration) {
      return [];
    }
    let held = running.get(this);
    if (held?.presence !== presence) {
      let end!: () => void;
      const finished = new Promise<void>((resolve) => {
        end = resolve;
      });
      const animation: any = {
        transitionProperty: "opacity",
        playState: "running",
        finished,
        effect: { target: this, getComputedTiming: () => ({ endTime: duration }) },
        finish() {
          animation.playState = "finished";
          end();
        },
      };
      held = { presence, animation };
      running.set(this, held);
      started.push({ presence, text, duration, end: () => animation.finish() });
    }
    return held.animation.playState === "running" ? [held.animation] : [];
  };
  return started;
};

const seen = (started: Transition[]) =>
  started.map(({ presence, text, duration }) => `${presence} ${text} ${duration}ms`);

const sweeps = (player: Harness, from: number) =>
  player.toRouter
    .slice(from)
    .filter((m: any) => m?.method === "ui/reconcile-sweep" || ((m?.method === "ui/batch" && m?.params?.beat !== undefined) && m.params?.sweep === true))
    .length;

const endAll = (started: Transition[]) => started.forEach((transition) => transition.end());

async function stillAt(source: string, text: string) {
  const line = source.split("\n").findIndex((l) => l.trim().startsWith(text));
  const player = await createPlayerHarness({
    files: [{ uri: MAIN_URI, text: source }],
    startFrom: { file: MAIN_URI, line },
    manualClock: true,
  });
  harness = player;
  const win = player.overlay.ownerDocument.defaultView as any;
  win.requestAnimationFrame ??= (callback: () => void) => setTimeout(callback, 0);
  win.document.getAnimations ??= () => [];
  player.controller.registerProtocolHandlers();
  await player.compile();
  await player.select(line);
  await settle(40);
  return player;
}

const beatPlaying = (player: Harness) => player.controller.getGameState().beat?.playing;

async function replay(player: Harness) {
  void player.controller.handlePlayBeat(PlayBeatMessage.type.request({}));
  await settle(20);
  await player.tick(100, 6);
}

async function playToEnd(player: Harness) {
  for (let frame = 0; frame < 60 && beatPlaying(player); frame += 1) {
    await player.tick(100);
  }
  await settle(20);
}

describe("Replay beat plays a styled arrival (#3088)", () => {
  it("fades in a layout the replayed beat opens and plays until the fade ends", async () => {
    const player = await stillAt(OPENS, "Arrive.");
    expect(player.overlay.textContent).toContain("Styled");
    const started = holdTransitions(player);
    await replay(player);
    expect(seen(started)).toEqual(["show Styled 1500ms"]);
    await player.tick(100, 10);
    expect(beatPlaying(player)).toBe(true);
    endAll(started);
    await playToEnd(player);
    expect(beatPlaying(player)).toBe(false);
    expect(player.overlay.textContent).toContain("Styled");
    expect(player.overlay.querySelectorAll("[data-presence]")).toHaveLength(0);
  }, 120_000);

  it("does not fade in a layout an earlier beat opened", async () => {
    const player = await stillAt(OPENS, "Stay.");
    const started = holdTransitions(player);
    await replay(player);
    await playToEnd(player);
    expect(seen(started)).toEqual([]);
    expect(player.overlay.textContent).toContain("Styled");
  }, 120_000);

  it("sweeps the restored frame once per replay, on either display path", async () => {
    const player = await stillAt(BACKDROP, "HERO: Selected line.");
    const still = player.overlay.textContent;
    const paths: (boolean | undefined)[] = [];
    for (let run = 0; run < 2; run += 1) {
      const from = player.toRouter.length;
      await replay(player);
      await playToEnd(player);
      paths.push(player.workerState.player.lastDisplayPath()?.beatOnly);
      expect(sweeps(player, from)).toBe(1);
      expect(player.overlay.textContent).toBe(still);
    }
    expect(paths.sort()).toEqual([false, true]);
  }, 120_000);

  it("settles a click while one layout leaves and another arrives on the beat's end frame", async () => {
    const player = await stillAt(SWAPS, "Arrive.");
    const started = holdTransitions(player);
    await replay(player);
    expect(seen(started)).toEqual(["hide Outgoing 1500ms", "show Styled 1500ms"]);
    player.workerState.gameState.game!.connection.receive({
      jsonrpc: "2.0",
      method: "event",
      params: { type: "pointerdown", button: 0 },
    } as any);
    await settle(20);
    await player.tick(100, 6);
    expect(beatPlaying(player)).toBe(false);
    expect(player.overlay.textContent).toContain("Styled");
    expect(player.overlay.textContent).not.toContain("Outgoing");
    expect(player.overlay.querySelectorAll("[data-presence]")).toHaveLength(0);
  }, 120_000);

  it("plays a layout the beat closes and the one it opens at the same time on Replay Beat, while Play From Here shows the beat whole (#3748)", async () => {
    const replayed = await stillAt(SWAPS, "Arrive.");
    const replayStarted = holdTransitions(replayed);
    await replay(replayed);
    expect(seen(replayStarted)).toEqual(["hide Outgoing 1500ms", "show Styled 1500ms"]);
    expect(replayed.overlay.textContent).toContain("Outgoing");
    replayStarted[0]!.end();
    await replayed.tick(100, 6);
    expect(replayed.overlay.textContent).not.toContain("Outgoing");
    expect(beatPlaying(replayed)).toBe(true);
    replayStarted[1]!.end();
    await playToEnd(replayed);
    expect(replayed.overlay.textContent).toContain("Styled");
    expect(replayed.overlay.textContent).not.toContain("Outgoing");
    replayed.dispose();
    harness = undefined;

    const played = await stillAt(SWAPS, "Arrive.");
    const playStarted = holdTransitions(played);
    await played.controller.handleStartGame(StartGameMessage.type.request({}));
    await played.tick(100, 12);
    expect(seen(playStarted)).toEqual([]);
    expect(played.overlay.textContent).toContain("Styled");
    expect(played.overlay.textContent).not.toContain("Outgoing");
  }, 180_000);
});
