import { afterEach, describe, expect, test, vi } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { createMorphHost, inlineMorphSource } from "@impower/sparkdown/src/morph/hosts";
import { MorphBakeService } from "@impower/sparkdown/src/morph/service";
import { MorphPlayback, type MorphLayer } from "../../src/app/morph/MorphPlayback";
import { drawPosesOnCanvases, layOutPictures } from "./canvasPoses";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";

vi.setConfig({ testTimeout: 60_000 });

const BOX = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 120" width="100" height="120">
<g data-name="shape.dialogue default"><path data-name="rim" d="M10,40 C30,40 70,40 90,40 C70,45 30,45 10,40Z" fill="#a33"/></g>
<g data-name="shape.action"><path data-name="rim" d="M10,100 C30,100 70,100 90,100 C70,105 30,105 10,100Z" fill="#a33"/></g>
</svg>`;

const FILES = [{ uri: "inmemory:///ui_box.svg", type: "image", name: "ui_box", ext: "svg", data: BOX }];

const FRAME = 1 / 60;

const SOURCE = `define HERO as character with
  name = "HERO"
end

define ui as config with
  layouts_initial = { "textbox" }
end

define animation with
  hide = { timing = { duration = 0.5 } }
end

screen textbox {
  textbox {
    box {
      image
    }
    textbox_content {
      slot
    }
  }
}

style box {
  image = ui_box
  @showing(action) { image = ui_box:shape.action }
}

morph bend {
  method = match
  timing {
    trigger = change
    duration = 0.08
    easing = linear
  }
}

scene start
  HERO:
    Hello.
  The door opens.
end
`;

type Message = { method?: string; params?: { messages?: Message[]; target?: string; held?: boolean; instructions?: unknown[] } };

const flatten = (messages: Message[]): Message[] =>
  messages.flatMap((message) => (Array.isArray(message.params?.messages) ? flatten(message.params.messages) : [message]));

type Instance = HTMLElement & { __sdMorph?: MorphLayer };

type HeldAnimation = { effect: { target: Element; timing: { duration?: number } }; finish(): void };

const saved = { Animation: (globalThis as any).Animation, KeyframeEffect: (globalThis as any).KeyframeEffect };

function holdAnimations(outgoing: Element) {
  const g = globalThis as any;
  const held: HeldAnimation[] = [];
  g.KeyframeEffect = class {
    constructor(
      public target: Element,
      public keyframes: unknown,
      public timing: { delay?: number; duration?: number } = {},
    ) {}
    getComputedTiming() {
      return { endTime: (this.timing.delay ?? 0) + (this.timing.duration ?? 0) };
    }
    getTiming() {
      return this.timing;
    }
  };
  g.Animation = class {
    startTime: number | null = null;
    playbackRate = 1;
    finished: Promise<void>;
    finish = () => {};
    constructor(public effect: HeldAnimation["effect"]) {
      if (!outgoing.contains(effect.target)) {
        this.finished = Promise.resolve();
        return;
      }
      this.finished = new Promise<void>((resolve) => (this.finish = resolve));
      held.push(this);
    }
    play() {}
    cancel() {}
    pause() {}
    addEventListener() {}
    removeEventListener() {}
  };
  return {
    exits: () => [...held],
  };
}

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
  const g = globalThis as any;
  g.Animation = saved.Animation;
  g.KeyframeEffect = saved.KeyframeEffect;
  vi.restoreAllMocks();
});

async function exitingWhileBending(options: { hidden?: boolean } = {}) {
  const sent: Message[] = [];
  const h = createDOMHarness(SOURCE, 0, { files: FILES, autoOpenAll: false, reactive: true, afterEachMessage: (message) => sent.push(message) });
  const playback = MorphPlayback.for(h.overlay);
  unlayOut = layOutPictures(h.overlay.ownerDocument);
  const host = createMorphHost({
    service: new MorphBakeService(),
    channel: () => h.game.program.morphs,
    readSource: inlineMorphSource(() => h.game.program.context),
  });
  playback.configure({ host, seed: "test" });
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
  const tick = async (line: { onUpdate(clock: Clock): void }, steps: number, frame?: number) => {
    for (let i = 0; i < steps; i += 1) {
      line.onUpdate({ deltaMS: 50 } as Clock);
      if (frame !== undefined) playback.advance(frame);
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
  const oldPicture = instance(box)!;
  const animations = holdAnimations(oldPicture);
  if (options.hidden) box.style.setProperty("opacity", "0", "important");
  sent.length = 0;
  const line = new Coordinator(h.game, h.nextBeat()!);
  await tick(line, 20);
  await vi.waitFor(
    () => {
      expect(instance(box)).not.toBe(oldPicture);
      expect(instance(box)?.__sdMorph?.drawn).toBe(true);
      expect(pose(box)).toBe(40);
    },
    { timeout: 15_000 },
  );
  const exits = animations.exits();
  const released = () =>
    flatten(sent).some(({ method, params }) => method === "ui/write-text" && params?.target === "action" && !!params.instructions?.length && !params.held);
  return {
    exitDurations: () => exits.map((animation) => animation.effect.timing.duration),
    oldPictureShown: () => oldPicture.isConnected,
    frames: (steps: number, frame = FRAME) => tick(line, steps, frame),
    settle: (steps: number) => tick(line, steps),
    endExit: () => {
      for (const animation of exits) animation.finish();
    },
    reveal: () => box.style.removeProperty("opacity"),
    pose: () => pose(box),
    released,
  };
}

describe("a text box's line waits for both its old picture's exit and its bend, not one after the other (#3121)", () => {
  test("a bend that played during a longer exit releases the line as the exit ends", async () => {
    const bend = await exitingWhileBending();
    expect(bend.exitDurations()).toEqual([500]);
    await bend.frames(15);
    expect([bend.pose(), bend.oldPictureShown(), bend.released()]).toEqual([100, true, false]);
    bend.endExit();
    await bend.settle(3);
    expect([bend.oldPictureShown(), bend.released()]).toEqual([false, true]);
  });

  test("a bend held out of sight through the exit still releases the line only after it plays", async () => {
    const bend = await exitingWhileBending({ hidden: true });
    await bend.frames(15);
    bend.endExit();
    await bend.settle(3);
    expect([bend.pose(), bend.oldPictureShown(), bend.released()]).toEqual([40, false, false]);
    bend.reveal();
    await bend.frames(3);
    expect(bend.released()).toBe(false);
    await bend.frames(9);
    expect([bend.pose(), bend.released()]).toEqual([100, true]);
  });
});
