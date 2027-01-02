import { afterEach, describe, expect, test, vi } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { EventMessage } from "../../../spark-engine/src/game/core/classes/messages/EventMessage";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphPlayback, type MorphLayer } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { wordWaits } from "./harness/wordWaits";
import { animations, TimedAnimation, TimedEffect } from "./timedAnimation";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="100" height="120">
<g data-name="shape.dialogue default"><path data-name="rim" d="M10,40 C30,40 70,40 90,40 C70,45 30,45 10,40Z" fill="#a33"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,100 C30,100 70,100 90,100 C70,105 30,105 10,100Z" fill="#a33"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const FRAME = 1 / 60;

const FIRST_STEP = 52;

type Trim = "none" | "inside" | "beside";

const source = (trim: Trim, beatTimeout?: number, exit?: boolean) => `define character.HERO {
  name = "HERO"
}
${beatTimeout === undefined ? "" : `\noverride config.assets {\n  beat_timeout = ${beatTimeout}\n}\n`}
${exit ? `\noverride animation {\n  declare hide = { timing = { duration = 0.5 } }\n}\n` : ""}
override config.ui {
  layouts_initial = { }
}

replace layout textbox {
  talkbox {
    box {
      image
      ${trim === "inside" ? "trim { image }" : ""}
    }
    ${trim === "beside" ? "trim { image }" : ""}
    body {
      slot { dialogue | action | title | heading | transitional | exchange }
    }
  }
}

define style.box {
  image = "ui_box"
  (@showing(action)) { image = "ui_box:shape.action" }
}

define morph.bend {
  method = "match"
  timing {
    trigger = "change"
    duration = 0.08
    easing = "linear"
  }
}

scene start
  ${trim === "none" ? "" : "[[show trim ui_box:shape.dialogue]]"}
  HERO:
    Hello.
  ${trim === "none" ? "" : "[[show trim ui_box:shape.action]]\n  HERO:\n    Still here."}
  The door opens, and for a long while nobody in the room finds a word to say about it.
end
`;

type Message = { method?: string; params?: { messages?: Message[]; target?: string; held?: boolean; instructions?: unknown[] } };

const flatten = (messages: Message[]): Message[] =>
  messages.flatMap((message) => (Array.isArray(message.params?.messages) ? flatten(message.params.messages) : [message]));

type Instance = HTMLElement & { __sdMorph?: MorphLayer };

const holdExits = (outgoing: Element) => {
  vi.stubGlobal("KeyframeEffect", TimedEffect);
  vi.stubGlobal("Animation", TimedAnimation);
  return () => animations.filter(({ effect }) => outgoing.contains(effect.target));
};

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
  vi.unstubAllGlobals();
  animations.length = 0;
  vi.restoreAllMocks();
});

async function bending(options: { trim?: Trim; hidden?: boolean; slowArtwork?: boolean; beatTimeout?: number; exit?: boolean } = {}) {
  const trim = options.trim ?? "none";
  const sent: Message[] = [];
  const h = createDOMHarness(source(trim, options.beatTimeout, options.exit), 0, { files: FILES, autoOpenAll: false, reactive: true, afterEachMessage: (message) => sent.push(message) });
  const playback = MorphPlayback.for(h.overlay);
  unlayOut = layOutPictures(h.overlay.ownerDocument);
  const host = createMorphHost({
    service: new MorphBakeService(),
    channel: () => h.game.program.morphs,
    readSource: inlineMorphSource(() => h.game.program.context),
  });
  let gated = false;
  let gatedRequests = 0;
  let openGate = () => {};
  const gate = new Promise<void>((resolve) => (openGate = resolve));
  playback.configure({
    host: {
      async resolve(ref, resolveOptions) {
        if (gated) {
          gatedRequests += 1;
          await gate;
        }
        return host.resolve(ref, resolveOptions);
      },
    },
    seed: "test",
  });
  playback.attachClock(h);
  const poses = drawPosesOnCanvases(playback, { files: FILES });
  await h.ready;
  const view = h.overlay.ownerDocument.defaultView!;
  const computed = view.getComputedStyle.bind(view);
  vi.spyOn(view, "getComputedStyle").mockImplementation((el, pseudo) =>
    new Proxy(computed(el, pseudo), {
      get(target, key, receiver) {
        if (key === "getPropertyValue") {
          return (name: string) =>
            name === "--image"
              ? el.matches(".box")
                ? el.closest('[data-showing~="action"]')
                  ? '"ui_box:shape.action"'
                  : '"ui_box"'
                : ""
              : target.getPropertyValue(name);
        }
        return Reflect.get(target, key, receiver);
      },
    }),
  );
  Object.assign(h.game.context.system, { composeBeats: true, previewing: undefined });
  h.jumpTo("start");
  const clock = h.overlay.ownerDocument.timeline as unknown as { currentTime: number };
  const tick = async (line: { onUpdate(clock: Clock): void }, steps: number, frame?: number) => {
    for (let i = 0; i < steps; i += 1) {
      line.onUpdate({ deltaMS: 50 } as Clock);
      if (frame !== undefined) {
        clock.currentTime += frame * 1000;
        playback.advance(frame);
      }
      await flushMicrotasks(40);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  await tick(new Coordinator(h.game, h.nextBeat()!), 20);
  (h.ui as unknown as { readStyleImages(): void }).readStyleImages();
  await flushMicrotasks(40);
  const box = h.overlay.querySelector<HTMLElement>(".box")!;
  const instance = (el: HTMLElement) => [...el.querySelectorAll<Instance>(":scope > .image > .instance")].at(-1) ?? null;
  const pose = (el: HTMLElement) => {
    const shadow = instance(el)?.querySelector(":scope > span.morph")?.shadowRoot ?? null;
    const shown = Array.from(poses.shownDoc(shadow).querySelectorAll("path")).find(
      (path) => !/display:\s*none/.test(path.closest("[style*='display']")?.getAttribute("style") ?? ""),
    );
    return Number(shown?.getAttribute("d")?.match(/-?\d+(?:\.\d+)?/g)?.[1]);
  };
  await vi.waitFor(() => expect(instance(box)).toBeTruthy(), { timeout: 10_000 });
  const firstBox = instance(box);
  const decoration = h.overlay.querySelector<HTMLElement>(".trim");
  if (trim !== "none") {
    const firstTrim = instance(decoration!);
    expect(box.contains(decoration)).toBe(trim === "inside");
    decoration!.style.setProperty("opacity", "0", "important");
    await tick(new Coordinator(h.game, h.nextBeat()!), 20);
    await vi.waitFor(
      () => {
        expect(instance(decoration!)).not.toBe(firstTrim);
        expect(instance(decoration!)?.__sdMorph?.drawn).toBe(true);
        expect(pose(decoration!)).toBe(FIRST_STEP);
      },
      { timeout: 10_000 },
    );
  }
  gated = !!options.slowArtwork;
  const exits = options.exit ? holdExits(firstBox!) : () => [];
  if (options.hidden) box.style.setProperty("opacity", "0", "important");
  sent.length = 0;
  const wordsAfter = wordWaits(h);
  const line = new Coordinator(h.game, h.nextBeat()!);
  await tick(line, 20);
  const drawn = () =>
    vi.waitFor(
      () => {
        expect(instance(box)).not.toBe(firstBox);
        expect(instance(box)?.__sdMorph?.drawn).toBe(true);
        expect(pose(box)).toBe(options.slowArtwork ? 40 : FIRST_STEP);
      },
      { timeout: 15_000 },
    );
  if (options.slowArtwork) {
    await vi.waitFor(
      () => {
        expect(instance(box)).not.toBe(firstBox);
        expect(gatedRequests).toBeGreaterThan(0);
      },
      { timeout: 10_000 },
    );
  } else {
    await drawn();
  }
  const shownWhole = () =>
    flatten(sent).some(({ method, params }) => method === "ui/write-text" && params?.target === "action" && !!params.instructions?.length && !params.held);
  return {
    frames: (steps: number, frame = FRAME) => tick(line, steps, frame),
    settle: (steps: number) => tick(line, steps),
    drawn,
    exitDurations: () => exits().map((exit) => exit.effect.timing.duration),
    exiting: () => firstBox!.isConnected,
    endExit: () => {
      for (const exit of exits()) exit.finish();
    },
    reveal: () => box.style.removeProperty("opacity"),
    click: () => line.onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never)),
    openGate,
    pose: () => pose(box),
    trimPose: () => pose(decoration!),
    wordsAfter,
    shownWhole,
  };
}

const BEND = 80 - 1000 / 60;

const SOONEST = 10;

describe("a line's words wait as long as its text box's bend takes, whether or not the bend can be seen yet (#3109)", () => {
  test("held under a fully transparent ancestor, the bend plays from the reveal at 60 Hz and the words have waited for its length", async () => {
    const bend = await bending({ hidden: true });
    await bend.frames(12);
    expect([bend.pose(), bend.wordsAfter()]).toEqual([40, [BEND]]);
    bend.reveal();
    await bend.frames(3);
    expect(bend.pose()).toBeGreaterThan(40);
    expect(bend.pose()).toBeLessThan(100);
    await bend.frames(9);
    expect([bend.pose(), bend.wordsAfter()]).toEqual([100, [BEND]]);
  });

  test("a reveal frame longer than the bend starts the bend on that frame", async () => {
    const bend = await bending({ hidden: true });
    await bend.frames(12);
    expect(bend.pose()).toBe(40);
    bend.reveal();
    await bend.frames(1, 0.12);
    expect(bend.pose()).toBe(40);
    await bend.frames(1, 0.12);
    await bend.frames(2);
    expect([bend.pose(), bend.wordsAfter()]).toEqual([100, [BEND]]);
  });

  test("a held change on another picture nested inside the bending element does not hold the words", async () => {
    const bend = await bending({ trim: "inside" });
    await bend.frames(15);
    expect([bend.pose(), bend.trimPose(), bend.wordsAfter()]).toEqual([100, 40, [BEND]]);
  });

  test("a held change on a picture beside the bending element does not hold the words", async () => {
    const bend = await bending({ trim: "beside" });
    await bend.frames(15);
    expect([bend.pose(), bend.trimPose(), bend.wordsAfter()]).toEqual([100, 40, [BEND]]);
  });

  test("artwork that is still loading when the beat's drawing timeout passes does not hold the words", async () => {
    const bend = await bending({ slowArtwork: true, beatTimeout: 0.2 });
    try {
      await bend.frames(24);
      expect(bend.wordsAfter()).toEqual([SOONEST]);
    } finally {
      bend.openGate();
    }
  });

  test("a click shows the whole line while its bend is still held out of sight", async () => {
    const bend = await bending({ hidden: true });
    await bend.frames(1);
    expect(bend.shownWhole()).toBe(false);
    bend.click();
    await bend.frames(3);
    expect(bend.shownWhole()).toBe(true);
  });
});

describe("a text box's old picture leaves beside its bend, and its exit holds no words (#3121)", () => {
  test("a bend that plays during a longer exit holds the words for the bend alone", async () => {
    const bend = await bending({ exit: true });
    expect(bend.exitDurations()).toEqual([500]);
    await bend.frames(15);
    expect([bend.pose(), bend.wordsAfter(), bend.exiting()]).toEqual([100, [BEND], true]);
    bend.endExit();
    await bend.settle(3);
    expect([bend.exiting(), bend.wordsAfter()]).toEqual([false, [BEND]]);
  });

  test("a bend held out of sight through the exit still plays once it can be seen", async () => {
    const bend = await bending({ exit: true, hidden: true });
    await bend.frames(15);
    bend.endExit();
    await bend.settle(3);
    expect([bend.pose(), bend.wordsAfter(), bend.exiting()]).toEqual([40, [BEND], false]);
    bend.reveal();
    await bend.frames(12);
    expect(bend.pose()).toBe(100);
  });

  test("a bend whose artwork arrives late in the exit plays when it arrives, and the words have not waited for it", async () => {
    const bend = await bending({ exit: true, slowArtwork: true, beatTimeout: 0.2 });
    try {
      await bend.frames(30);
      expect([bend.exiting(), bend.wordsAfter()]).toEqual([true, [SOONEST]]);
      bend.openGate();
      await bend.drawn();
      bend.endExit();
      await bend.settle(3);
      expect([bend.pose(), bend.exiting()]).toEqual([40, false]);
      await bend.frames(3);
      expect(bend.pose()).toBeGreaterThan(40);
      expect(bend.pose()).toBeLessThan(100);
      await bend.frames(6);
      expect([bend.pose(), bend.wordsAfter()]).toEqual([100, [SOONEST]]);
    } finally {
      bend.openGate();
    }
  });
});
