import { afterEach, describe, expect, test, vi } from "vitest";
import type { Clock } from "../../../spark-engine/src/game/core/classes/Clock";
import { Coordinator } from "../../../spark-engine/src/game/core/classes/Coordinator";
import { EventMessage } from "../../../spark-engine/src/game/core/classes/messages/EventMessage";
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

type Trim = "none" | "inside" | "beside";

const source = (trim: Trim, beatTimeout?: number, exit?: boolean) => `define HERO as character with
  name = "HERO"
end
${beatTimeout === undefined ? "" : `\ndefine assets as config with\n  beat_timeout = ${beatTimeout}\nend\n`}
${exit ? `\ndefine animation with\n  hide = { timing = { duration = 0.5 } }\nend\n` : ""}
define ui as config with
  layouts_initial = { "textbox" }
end

screen textbox {
  textbox {
    box {
      image
      ${trim === "inside" ? "trim { image }" : ""}
    }
    ${trim === "beside" ? "trim { image }" : ""}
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
  ${trim === "none" ? "" : "[[show trim ui_box:shape.dialogue]]"}
  HERO:
    Hello.
  ${trim === "none" ? "" : "[[show trim ui_box:shape.action]]\n  HERO:\n    Still here."}
  The door opens.
end
`;

type Message = { method?: string; params?: { messages?: Message[]; target?: string; held?: boolean; instructions?: unknown[] } };

const flatten = (messages: Message[]): Message[] =>
  messages.flatMap((message) => (Array.isArray(message.params?.messages) ? flatten(message.params.messages) : [message]));

type Instance = HTMLElement & { __sdMorph?: MorphLayer };

type HeldExit = { effect: { target: Element; timing: { duration?: number } }; finish(): void };

const stubs = { Animation: (globalThis as any).Animation, KeyframeEffect: (globalThis as any).KeyframeEffect };

function holdExits(outgoing: Element): HeldExit[] {
  const g = globalThis as any;
  const held: HeldExit[] = [];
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
    finished: Promise<void> = Promise.resolve();
    finish = () => {};
    constructor(public effect: HeldExit["effect"]) {
      if (!outgoing.contains(effect.target)) return;
      this.finished = new Promise<void>((resolve) => (this.finish = resolve));
      held.push(this);
    }
    play() {}
    cancel() {}
    pause() {}
    addEventListener() {}
    removeEventListener() {}
  };
  return held;
}

let unlayOut: (() => void) | undefined;

afterEach(() => {
  unlayOut?.();
  unlayOut = undefined;
  const g = globalThis as any;
  g.Animation = stubs.Animation;
  g.KeyframeEffect = stubs.KeyframeEffect;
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
        expect(pose(decoration!)).toBe(40);
      },
      { timeout: 10_000 },
    );
  }
  gated = !!options.slowArtwork;
  const exits = options.exit ? holdExits(firstBox!) : [];
  if (options.hidden) box.style.setProperty("opacity", "0", "important");
  sent.length = 0;
  const line = new Coordinator(h.game, h.nextBeat()!);
  await tick(line, 20);
  const drawn = () =>
    vi.waitFor(
      () => {
        expect(instance(box)).not.toBe(firstBox);
        expect(instance(box)?.__sdMorph?.drawn).toBe(true);
        expect(pose(box)).toBe(40);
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
  const released = () =>
    flatten(sent).some(({ method, params }) => method === "ui/write-text" && params?.target === "action" && !!params.instructions?.length && !params.held);
  return {
    frames: (steps: number, frame = FRAME) => tick(line, steps, frame),
    settle: (steps: number) => tick(line, steps),
    drawn,
    exitDurations: () => exits.map((exit) => exit.effect.timing.duration),
    exiting: () => firstBox!.isConnected,
    endExit: () => {
      for (const exit of exits) exit.finish();
    },
    reveal: () => box.style.removeProperty("opacity"),
    click: () => line.onMessage(EventMessage.type.notification({ type: "pointerdown", button: 0 } as never)),
    openGate,
    state: () => [pose(box), released()],
    trimPose: () => pose(decoration!),
    released,
  };
}

describe("a text-box bend releases its line only after the bend plays where it can be seen (#3109)", () => {
  test("held under a fully transparent ancestor, at 60 Hz the line waits through the bend's first frames after the reveal", async () => {
    const bend = await bending({ hidden: true });
    await bend.frames(12);
    expect(bend.state()).toEqual([40, false]);
    bend.reveal();
    await bend.frames(3);
    expect(bend.released()).toBe(false);
    await bend.frames(9);
    expect(bend.state()).toEqual([100, true]);
  });

  test("a reveal frame longer than the bend starts the bend on that frame and releases the line a bend later", async () => {
    const bend = await bending({ hidden: true });
    await bend.frames(12);
    expect(bend.state()).toEqual([40, false]);
    bend.reveal();
    await bend.frames(1, 0.12);
    expect(bend.state()).toEqual([40, false]);
    await bend.frames(1, 0.12);
    await bend.frames(2);
    expect(bend.state()).toEqual([100, true]);
  });

  test("a held change on another picture nested inside the bending element does not hold the line", async () => {
    const bend = await bending({ trim: "inside" });
    await bend.frames(15);
    expect([...bend.state(), bend.trimPose()]).toEqual([100, true, 40]);
  });

  test("a held change on a picture beside the bending element does not hold the line", async () => {
    const bend = await bending({ trim: "beside" });
    await bend.frames(15);
    expect([...bend.state(), bend.trimPose()]).toEqual([100, true, 40]);
  });

  test("artwork that is still loading when the beat's drawing timeout passes does not hold the line", async () => {
    const bend = await bending({ slowArtwork: true, beatTimeout: 0.2 });
    try {
      await bend.frames(24);
      expect(bend.released()).toBe(true);
    } finally {
      bend.openGate();
    }
  });

  test("a click settles the line while its bend is still held out of sight", async () => {
    const bend = await bending({ hidden: true });
    await bend.frames(12);
    expect(bend.released()).toBe(false);
    bend.click();
    await bend.frames(9);
    expect(bend.released()).toBe(true);
  });
});

describe("a text box's line waits for both its old picture's exit and its bend, not one after the other (#3121)", () => {
  test("a bend that played during a longer exit releases the line as the exit ends", async () => {
    const bend = await bending({ exit: true });
    expect(bend.exitDurations()).toEqual([500]);
    await bend.frames(15);
    expect([...bend.state(), bend.exiting()]).toEqual([100, false, true]);
    bend.endExit();
    await bend.settle(3);
    expect([bend.exiting(), bend.released()]).toEqual([false, true]);
  });

  test("a bend held out of sight through the exit still releases the line only after it plays", async () => {
    const bend = await bending({ exit: true, hidden: true });
    await bend.frames(15);
    bend.endExit();
    await bend.settle(3);
    expect([...bend.state(), bend.exiting()]).toEqual([40, false, false]);
    bend.reveal();
    await bend.frames(3);
    expect(bend.released()).toBe(false);
    await bend.frames(9);
    expect(bend.state()).toEqual([100, true]);
  });

  test("a bend whose artwork arrives late in the exit still releases the line only after it plays", async () => {
    const bend = await bending({ exit: true, slowArtwork: true, beatTimeout: 0.2 });
    try {
      await bend.frames(30);
      expect([bend.exiting(), bend.released()]).toEqual([true, false]);
      bend.openGate();
      await bend.drawn();
      bend.endExit();
      await bend.settle(3);
      expect([...bend.state(), bend.exiting()]).toEqual([40, false, false]);
      await bend.frames(9);
      expect(bend.state()).toEqual([100, true]);
    } finally {
      bend.openGate();
    }
  });
});
