import { Coordinator } from "@impower/spark-engine/src/game/core/classes/Coordinator";
import type { Clock } from "@impower/spark-engine/src/game/core/classes/Clock";
import { EventMessage } from "@impower/spark-engine/src/game/core/classes/messages/EventMessage";
import { describe, expect, test, vi } from "vitest";
import AssetManager from "../../src/app/managers/AssetManager";
import AudioManager from "../../src/app/managers/AudioManager";
import { getEventData } from "../../src/app/utils/getEventData";
import { createDOMHarness, flushMicrotasks } from "./domTestHarness";
import { fakeAudioContext, stubMedia } from "./mediaStubs";

vi.setConfig({ testTimeout: 60_000 });

const INTRO = "/file:/proj/intro.webm?v=1";

const SOURCE = `define video.intro {
  src = "${INTRO}"
}

define mixer.film {
  gain = 0.25
}

override channel.movie {
  mixer = "film"
}

define transition.spinning {
  on_hide = animation.spin
  on_show = animation.spin
}

scene start
  [[play intro]]
  After.
end

scene looped
  [[play intro loop]]
  After the loop.
end

scene faded
  [[play intro using fade]]
  After the fade.
end

scene spun
  [[play intro using spinning]]
  After the spin.
end
`;

const lineOf = (text: string) =>
  SOURCE.split("\n").findIndex((l) => l.includes(text));

const appOf = (h: { ui: any }) => h.ui.app as any;

const cutsceneOf = (overlay: HTMLElement) =>
  overlay.querySelector(".cutscene") as HTMLElement | null;

const videoOf = (overlay: HTMLElement) =>
  overlay.querySelector(".cutscene video") as HTMLVideoElement | null;

function recordCutscenes(h: ReturnType<typeof createDOMHarness>) {
  const requests: any[] = [];
  const answers: any[] = [];
  const router: any = h.router;
  const receive = router.receive.bind(router);
  router.receive = (message: any) => {
    if (message?.method === "ui/play-cutscene" && "id" in message) {
      requests.push(message);
    }
    receive(message);
  };
  const connection: any = h.game.connection;
  const back = connection.receive.bind(connection);
  connection.receive = (message: any) => {
    if (
      message &&
      !("params" in message) &&
      requests.some((r) => r.id === message.id)
    ) {
      answers.push(message);
    }
    return back(message);
  };
  return { requests, answers };
}

async function playing(flow: string, opts: { resident?: boolean; layout?: string; previewing?: boolean } = {}) {
  const h = createDOMHarness(`${opts.layout ?? ""}${SOURCE}`, 0, { compose: true });
  const media = stubMedia(h.overlay);
  await h.ready;
  h.game.module.ui.sweepReconcile();
  await flushMicrotasks(10);
  h.game.context.system.previewing = opts.previewing || undefined;
  if (opts.resident) {
    let n = 0;
    const cache = appOf(h).assetCache;
    cache._deps.fetchBytes = async () => ({
      bytes: new ArrayBuffer(100),
      type: "video/webm",
    });
    cache._deps.createObjectURL = () => `blob:page/${++n}`;
  }
  const recorded = recordCutscenes(h);
  const advanced = {
    auto: vi.spyOn(h.game, "autoAdvancedToContinue").mockImplementation(() => {}),
    clicked: vi.spyOn(h.game, "clickedToContinue").mockImplementation(() => {}),
  };
  h.jumpTo(flow);
  return { h, media, advanced, ...recorded };
}

function deliverEventsLater(h: ReturnType<typeof createDOMHarness>) {
  const app = appOf(h);
  const emit = app.emit.bind(app);
  app.emit = (message: any) => {
    if (EventMessage.type.isNotification(message)) {
      queueMicrotask(() => emit(message));
    } else {
      emit(message);
    }
  };
}

async function runBeat(h: ReturnType<typeof createDOMHarness>, replay?: { playId: number; played: () => void }) {
  const next = h.nextBeat();
  expect(next?.cutscene).toBeTruthy();
  const coordinator = new Coordinator(h.game, next!, replay);
  const send = (e: Event) =>
    coordinator.onMessage(EventMessage.type.notification(getEventData(e)));
  const gameEvents: string[] = [];
  const onOverlay = (e: Event) => {
    gameEvents.push(e.type);
    send(e);
  };
  h.overlay.addEventListener("pointerdown", onOverlay);
  const win = h.overlay.ownerDocument.defaultView!;
  win.addEventListener("keydown", onOverlay);
  const tick = async (rounds = 10) => {
    for (let i = 0; i < rounds; i += 1) {
      await flushMicrotasks();
      coordinator.onUpdate({ deltaMS: 100 } as any);
    }
    await flushMicrotasks(10);
  };
  await tick();
  return { coordinator, tick, gameEvents };
}

const pointerDown = (target: Element) => {
  const win = target.ownerDocument.defaultView as any;
  const e = new win.MouseEvent("pointerdown", {
    bubbles: true,
    cancelable: true,
    button: 0,
  });
  target.dispatchEvent(e);
  return e as Event;
};

const keyDown = (target: Element, key: string, init: object = {}) => {
  const win = target.ownerDocument.defaultView as any;
  const e = new win.KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    key,
    ...init,
  });
  target.dispatchEvent(e);
  return e as Event;
};

function holdAnimations() {
  const animations: {
    keyframes: unknown;
    cancelled: boolean;
    committed: boolean;
    finish: () => void;
  }[] = [];
  const g = globalThis as any;
  const previous = g.Animation;
  g.Animation = class {
    startTime: number | null = null;
    finished: Promise<unknown>;
    record: (typeof animations)[number];
    constructor(public effect?: any) {
      let resolve!: (v: unknown) => void;
      let reject!: (e: unknown) => void;
      this.finished = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      this.record = {
        keyframes: effect?.keyframes,
        cancelled: false,
        committed: false,
        finish: () => resolve(this),
      };
      (this as any).abort = () => reject(new Error("AbortError"));
      animations.push(this.record);
    }
    play() {}
    finish() {
      this.record.finish();
    }
    cancel() {
      this.record.cancelled = true;
      (this as any).abort();
    }
    commitStyles() {
      this.record.committed = true;
    }
  };
  return { animations, restore: () => (g.Animation = previous) };
}

const fire = (el: Element, type: string) => {
  const win = el.ownerDocument.defaultView as any;
  el.dispatchEvent(new win.Event(type));
};

describe("a cutscene on the page, in play", () => {
  test("covers every layout with the object URL of a resident file, and plays it", async () => {
    const { h, media, requests, answers } = await playing("start", {
      resident: true,
    });
    await runBeat(h);
    expect(requests).toHaveLength(1);
    const cutscene = cutsceneOf(h.overlay)!;
    expect(cutscene.parentElement).toBe(h.overlay.querySelector(".main")!.parentElement);
    expect(cutscene.style.visibility).toContain("--cutscene-shown");
    expect(h.overlay.style.getPropertyValue("--cutscene-shown")).toBe("visible");
    const video = videoOf(h.overlay)!;
    expect(video.parentElement!.parentElement).toBe(cutscene.querySelector(":scope > .image"));
    expect(video.classList.contains("object")).toBe(true);
    expect(video.getAttribute("src")).toMatch(/^blob:page\//);
    expect(video.getAttribute("data-src")).toBe(INTRO);
    expect(video.hasAttribute("playsinline")).toBe(true);
    expect(video.loop).toBe(false);
    expect(video.muted).toBe(false);
    expect(video.style.visibility).toBe("visible");
    expect(media.of(video, "play")).toBe(1);
    expect(answers).toHaveLength(0);
  });

  test("plays the file itself when it is not resident", async () => {
    const { h, media } = await playing("start");
    await runBeat(h);
    const video = videoOf(h.overlay)!;
    expect(video.getAttribute("src")).toBe(INTRO);
    expect(media.of(video, "play")).toBe(1);
  });

  test("answers once the video ends, then goes, and the story goes on by itself", async () => {
    const { h, answers, advanced } = await playing("start");
    const { tick } = await runBeat(h);
    const video = videoOf(h.overlay)!;
    expect(advanced.auto).not.toHaveBeenCalled();
    (video as any).__ended = true;
    fire(video, "ended");
    await tick();
    expect(answers).toHaveLength(1);
    expect(answers[0].error).toBeUndefined();
    expect(cutsceneOf(h.overlay)).toBeNull();
    expect(video.hasAttribute("src")).toBe(false);
    expect(h.overlay.style.getPropertyValue("--cutscene-shown")).toBe("");
    expect(advanced.auto).toHaveBeenCalled();
    expect(advanced.clicked).not.toHaveBeenCalled();
  });

  test("a `loop` cutscene does not answer when the video ends, and a click ends it", async () => {
    const { h, answers, advanced } = await playing("looped");
    const { tick } = await runBeat(h);
    const video = videoOf(h.overlay)!;
    expect(video.loop).toBe(true);
    fire(video, "ended");
    await tick();
    expect(answers).toHaveLength(0);
    expect(cutsceneOf(h.overlay)).not.toBeNull();
    expect(advanced.auto).not.toHaveBeenCalled();
    pointerDown(video);
    await tick();
    expect(answers).toHaveLength(1);
    expect(cutsceneOf(h.overlay)).toBeNull();
    expect(advanced.auto).toHaveBeenCalled();
  });

  test("a click answers it exactly once, and the game never sees the click", async () => {
    const { h, answers, advanced } = await playing("start");
    const { tick, gameEvents } = await runBeat(h);
    const video = videoOf(h.overlay)!;
    expect(pointerDown(video).defaultPrevented).toBe(true);
    pointerDown(video);
    await tick();
    pointerDown(h.overlay);
    await tick();
    expect(answers).toHaveLength(1);
    expect(gameEvents).toEqual(["pointerdown"]);
    expect(advanced.auto).toHaveBeenCalled();
    expect(advanced.clicked).not.toHaveBeenCalled();
  });

  test("an advance key ends it, and the game never sees the key", async () => {
    const { h, answers, advanced } = await playing("start");
    const { tick, gameEvents } = await runBeat(h);
    const body = h.overlay.ownerDocument.body;
    const left = [
      keyDown(body, "a"),
      keyDown(body, "Enter", { repeat: true }),
      keyDown(body, "Enter", { ctrlKey: true }),
    ];
    await tick();
    expect(answers).toHaveLength(0);
    expect(gameEvents).toEqual(["keydown", "keydown", "keydown"]);
    expect(left.map((e) => e.defaultPrevented)).toEqual([false, false, false]);
    const skip = keyDown(body, "Enter");
    expect(skip.defaultPrevented).toBe(true);
    await tick();
    expect(answers).toHaveLength(1);
    expect(gameEvents).toHaveLength(3);
    expect(cutsceneOf(h.overlay)).toBeNull();
    expect(advanced.auto).toHaveBeenCalled();
    expect(advanced.clicked).not.toHaveBeenCalled();
  });

  test("`ui/skip-cutscene` ends it as a click does", async () => {
    const { h, answers } = await playing("looped");
    const { tick } = await runBeat(h);
    expect(answers).toHaveLength(0);
    expect(cutsceneOf(h.overlay)).not.toBeNull();
    h.game.module.ui.skipCutscene();
    await tick();
    expect(answers).toHaveLength(1);
    expect(answers[0].error).toBeUndefined();
    expect(cutsceneOf(h.overlay)).toBeNull();
  });

  test("pauses with the game and resumes with it", async () => {
    const { h, media } = await playing("start");
    await runBeat(h);
    const video = videoOf(h.overlay)!;
    (video as any).__duration = 10;
    video.currentTime = 1;
    h.ui.onPause();
    expect(media.of(video, "pause")).toBe(1);
    expect(video.paused).toBe(true);
    h.ui.onUnpause();
    expect(media.of(video, "play")).toBe(2);
  });

  test("keeps its file resident while it is on the page", async () => {
    const { h } = await playing("start");
    const { tick } = await runBeat(h);
    const assets = new AssetManager(appOf(h));
    const pins = () => assets.derivedPins();
    expect(pins()).toContain(INTRO);
    const video = videoOf(h.overlay)!;
    (video as any).__ended = true;
    fire(video, "ended");
    await tick();
    expect(pins()).not.toContain(INTRO);
  });

  test("plays its sound through the mixer the `movie` channel names", async () => {
    const { h } = await playing("start");
    const { context, sources } = fakeAudioContext();
    const app = appOf(h);
    app.audioContext = context;
    const audio = new AudioManager(app);
    app.audio = audio;
    await runBeat(h);
    const video = videoOf(h.overlay)!;
    const mixerNode = (audio as any)._audioMixers.get("film")?.volumeNode;
    expect(mixerNode?.gain.value).toBe(0.25);
    const routed = sources.filter((s) => s.mediaElement === video);
    expect(routed).toHaveLength(1);
    expect(routed[0].outputs).toEqual([mixerNode]);
  });

  test("`using fade` fades it in before it plays, and out before it goes", async () => {
    const { h, media, answers } = await playing("faded");
    const win = h.overlay.ownerDocument.defaultView as any;
    const effects: { target: HTMLElement; keyframes: any; opacity: string }[] = [];
    const KeyframeEffect = win.KeyframeEffect;
    const restore = (globalThis as any).KeyframeEffect;
    (globalThis as any).KeyframeEffect = class extends KeyframeEffect {
      constructor(target: HTMLElement, keyframes: any, options: any) {
        super(target, keyframes, options);
        effects.push({ target, keyframes, opacity: target.style.opacity });
      }
    };
    try {
      const { tick } = await runBeat(h);
      const cutscene = cutsceneOf(h.overlay)!;
      const video = videoOf(h.overlay)!;
      expect(effects).toEqual([
        {
          target: cutscene,
          keyframes: [{ opacity: "0" }, { opacity: "1" }],
          opacity: "0",
        },
      ]);
      expect(cutscene.style.opacity).toBe("");
      expect(media.of(video, "play")).toBe(1);
      pointerDown(video);
      await tick();
      expect(effects[1]).toMatchObject({
        target: cutscene,
        keyframes: [{ opacity: "0" }],
      });
      expect(media.of(video, "pause")).toBeGreaterThan(0);
      expect(answers).toHaveLength(1);
      expect(cutsceneOf(h.overlay)).toBeNull();
    } finally {
      (globalThis as any).KeyframeEffect = restore;
    }
  });

  test("a skip during its enter transition stops it where it reached and plays the exit", async () => {
    const { h, media, answers } = await playing("faded");
    const held = holdAnimations();
    try {
      const { tick } = await runBeat(h);
      const [enter] = held.animations;
      expect(enter?.keyframes).toEqual([{ opacity: "0" }, { opacity: "1" }]);
      const video = videoOf(h.overlay)!;
      expect(media.of(video, "play")).toBe(0);
      pointerDown(video);
      await tick();
      expect(enter).toMatchObject({ cancelled: true, committed: true });
      expect(media.of(video, "play")).toBe(0);
      const exit = held.animations[1];
      expect(exit?.keyframes).toEqual([{ opacity: "0" }]);
      expect(answers).toHaveLength(0);
      exit!.finish();
      await tick();
      expect(answers).toHaveLength(1);
      expect(cutsceneOf(h.overlay)).toBeNull();
    } finally {
      held.restore();
    }
  });

  test("a transition that does not fade plays on it as it stands, and one that never ends is cut short by a click", async () => {
    const { h, answers } = await playing("spun");
    const held = holdAnimations();
    try {
      const { tick } = await runBeat(h);
      const cutscene = cutsceneOf(h.overlay)!;
      const [enter] = held.animations;
      expect(enter?.keyframes).toEqual([{ transform: "rotate(360deg)" }]);
      expect(cutscene.style.opacity).toBe("");
      const video = videoOf(h.overlay)!;
      pointerDown(video);
      await tick();
      const exit = held.animations[1];
      expect(exit?.keyframes).toEqual([{ transform: "rotate(360deg)" }]);
      expect(answers).toHaveLength(0);
      expect(pointerDown(video).defaultPrevented).toBe(true);
      await tick();
      expect(exit?.cancelled).toBe(true);
      expect(answers).toHaveLength(1);
      expect(cutsceneOf(h.overlay)).toBeNull();
    } finally {
      held.restore();
    }
  });

  test.each([
    ["its enter transition", false],
    ["its exit transition", true],
  ])(
    "a run that ends during %s takes it down and answers at once",
    async (_, exiting) => {
      const { h, answers } = await playing("faded");
      const held = holdAnimations();
      try {
        const { tick } = await runBeat(h);
        if (exiting) {
          pointerDown(videoOf(h.overlay)!);
          await tick();
        }
        const transition = held.animations[held.animations.length - 1]!;
        expect(transition.keyframes).toEqual(
          exiting
            ? [{ opacity: "0" }]
            : [{ opacity: "0" }, { opacity: "1" }],
        );
        h.ui.onDispose();
        expect(cutsceneOf(h.overlay)).toBeNull();
        await flushMicrotasks(50);
        expect(transition.cancelled).toBe(true);
        expect(answers).toHaveLength(1);
      } finally {
        held.restore();
      }
    },
  );

  test("a page built for the next run, or a second cutscene, takes one still entering down and answers it at once", async () => {
    const { h, answers } = await playing("faded");
    const held = holdAnimations();
    try {
      await runBeat(h);
      const first = videoOf(h.overlay);
      h.game.module.ui.runCutscene({ name: "intro", loop: true, mute: true });
      await flushMicrotasks(50);
      expect(first?.isConnected).toBe(false);
      expect(answers).toHaveLength(1);
      const second = videoOf(h.overlay);
      expect(second?.loop).toBe(true);
      const next = new (h.ui.constructor as any)(appOf(h));
      await next.onInit();
      expect(second?.isConnected).toBe(false);
      await flushMicrotasks(50);
      expect(answers).toHaveLength(2);
    } finally {
      held.restore();
    }
  });

  test("a run that ends while it plays takes it down and answers", async () => {
    const { h, answers } = await playing("looped");
    await runBeat(h);
    const video = videoOf(h.overlay)!;
    h.ui.onDispose();
    expect(cutsceneOf(h.overlay)).toBeNull();
    expect(video.hasAttribute("src")).toBe(false);
    await flushMicrotasks(10);
    expect(answers).toHaveLength(1);
  });
});

describe("a cutscene whose layout an author wrote", () => {
  const withHint = `store pressed = 0
replace layout cutscene {
  image
  hint { text "Pressed {pressed}" }
  button "More" @click={pressed += 1}
  switch "Mute" @change={pressed += 10}
  button "Keys" @keydown={pressed += 100}
  input #value="a" @input={pressed += 1000}
}
layout total {
  text "Total {pressed}"
}
`;

  test("shows what it holds beside the video, and a press on its own button does what the author wrote without skipping", async () => {
    const { h, answers } = await playing("start", { layout: withHint });
    const { tick, gameEvents } = await runBeat(h);
    const cutscene = cutsceneOf(h.overlay)!;
    const hint = () => cutscene.querySelector(".hint")?.textContent;
    expect(hint()).toContain("Pressed 0");
    const button = cutscene.querySelector(".button")!;
    pointerDown(button);
    (button as HTMLElement).click();
    await tick();
    expect(hint()).toContain("Pressed 1");
    expect(answers).toHaveLength(0);
    expect(gameEvents).toEqual([]);
    expect(cutsceneOf(h.overlay)).toBe(cutscene);
    pointerDown(cutscene.querySelector(".hint")!);
    await tick();
    expect(answers).toHaveLength(1);
    expect(cutsceneOf(h.overlay)).toBeNull();
  });

  test("a press on the label of its own switch leaves the press to the switch", async () => {
    const { h, answers } = await playing("start", { layout: withHint });
    const { tick } = await runBeat(h);
    const label = cutsceneOf(h.overlay)!.querySelector("label.switch") as HTMLElement;
    const words = Array.from(label.querySelectorAll("*")).find((el) => el.textContent === "Mute" && el.children.length === 0)!;
    expect(pointerDown(words).defaultPrevented).toBe(false);
    (words as HTMLElement).click();
    await tick();
    expect((label.querySelector("input") as HTMLInputElement).checked).toBe(true);
    expect(cutsceneOf(h.overlay)!.querySelector(".hint")?.textContent).toContain("Pressed 10");
    expect(answers).toHaveLength(0);
  });

  test.each([
    ["Enter", ".button", 1, true],
    [" ", ".button", 0, true],
    ["Enter", ".button:nth-of-type(2)", 100, true],
    [" ", "input[type=text]", 0, false],
  ])("the advance key %j on its own %s ends it, and gives the control what it gives it in any layout", async (key, control, pressed, prevented) => {
    const { h, answers } = await playing("start", { layout: withHint });
    await h.game.module.ui.applyLayoutInstructions([{ control: "open", name: "total" }], true);
    const { tick, gameEvents } = await runBeat(h);
    const el = cutsceneOf(h.overlay)!.querySelector(control) as HTMLElement;
    el.focus();
    expect(h.overlay.ownerDocument.activeElement).toBe(el);
    expect(keyDown(el, key).defaultPrevented).toBe(prevented);
    await tick();
    expect(h.overlay.querySelector(".total")?.textContent).toContain(`Total ${pressed}`);
    expect(gameEvents).toEqual([]);
    expect(answers).toHaveLength(1);
    expect(cutsceneOf(h.overlay)).toBeNull();
  });

  test("a key that cuts its exit short does not press the button again", async () => {
    const { h, answers } = await playing("faded", { layout: withHint });
    await h.game.module.ui.applyLayoutInstructions([{ control: "open", name: "total" }], true);
    const held = holdAnimations();
    try {
      const { tick } = await runBeat(h);
      held.animations[0]!.finish();
      await tick();
      const button = cutsceneOf(h.overlay)!.querySelector(".button") as HTMLElement;
      keyDown(button, "Enter");
      await tick();
      expect(answers).toHaveLength(0);
      expect(h.overlay.querySelector(".total")?.textContent).toContain("Total 1");
      expect(keyDown(button, "Enter").defaultPrevented).toBe(true);
      await tick();
      expect(answers).toHaveLength(1);
      expect(cutsceneOf(h.overlay)).toBeNull();
      expect(h.overlay.querySelector(".total")?.textContent).toMatch(/Total 1$/);
    } finally {
      held.restore();
    }
  });

  describe.each([
    ["in play", false],
    ["in a beat played in the stopped preview", true],
  ])("%s", (_, previewing) => {
    const held = async (controls: string, later: boolean) => {
      const { h, answers } = await playing("start", {
        previewing,
        layout: `store held = 0
store taps = 0
replace layout cutscene {
  image
  if held < 2 then
    ${controls}
  end
  hint { text "Held {held}" }
}
`,
      });
      if (later) {
        deliverEventsLater(h);
      }
      const played = vi.fn();
      const { tick, coordinator } = await runBeat(h, previewing ? { playId: 1, played } : undefined);
      Object.assign(h.game, { _coordinator: coordinator });
      const says = () => cutsceneOf(h.overlay)?.querySelector(".hint")?.textContent;
      const ended = () => answers.length + played.mock.calls.length > 0;
      const button = () => cutsceneOf(h.overlay)!.querySelector(".button")!;
      return { h, tick, says, ended, button };
    };
    const HOLD = 'button "Hold" @pointerdown={held += 1}';

    test.each([
      ["in the same call", false],
      ["later", true],
    ])("a press its own `@pointerdown` takes does not end it, even when the control goes, answered %s", async (_when, later) => {
      const { h, tick, says, ended, button } = await held(HOLD, later);
      for (const count of [1, 2]) {
        pointerDown(button());
        await tick();
        expect(says()).toContain(`Held ${count}`);
      }
      expect(ended()).toBe(false);
      pointerDown(cutsceneOf(h.overlay)!.querySelector(".hint")!);
      await tick();
      expect(ended()).toBe(true);
    });

    test("nor does a press that comes before the page has taken the control away", async () => {
      const { tick, says, ended, button } = await held(HOLD, true);
      const pressed = button();
      for (let i = 0; i < 3; i += 1) {
        pointerDown(pressed);
      }
      await tick();
      expect(says()).toContain("Held 2");
      expect(ended()).toBe(false);
    });

    test("nor does one press that two controls take, when the first takes both away", async () => {
      const { tick, says, ended, button } = await held(`box @pointerdown={taps += 1} {
      button "Close" @pointerdown={held = 2}
    }`, true);
      pointerDown(button());
      await tick();
      expect(says()).toContain("Held 2");
      expect(ended()).toBe(false);
    });
  });

  test("leaves nothing of its transitions on a layout that stays: neither what they changed nor the animations", async () => {
    const { h } = await playing("start");
    await h.game.module.ui.applyLayoutInstructions([{ control: "open", name: "cutscene" }], true);
    await flushMicrotasks(20);
    const cutscene = cutsceneOf(h.overlay)!;
    cutscene.style.setProperty("--glow", "0");
    const glow = { $type: "animation", $name: "glow", keyframes: [{ "--glow": "1" }], timing: { duration: 1, fill: "both" } } as never;
    const held = holdAnimations();
    try {
      void h.ui.cutscenes.play({
        element: (cutscene as any).__sdId,
        src: INTRO,
        loop: false,
        muted: false,
        mixer: "movie",
        mixerGain: 1,
        enter: glow,
        exit: glow,
      });
      for (const step of [0, 1]) {
        await flushMicrotasks(5);
        cutscene.style.setProperty("--glow", "1");
        held.animations[step]!.finish();
        await flushMicrotasks(10);
        expect(cutscene.style.getPropertyValue("--glow")).toBe("0");
        expect(held.animations[step]!.cancelled).toBe(true);
        pointerDown(cutscene);
      }
      expect(videoOf(h.overlay)).toBeNull();
      expect(cutscene.isConnected).toBe(true);
    } finally {
      held.restore();
    }
  });

  test("with no `image` plays the sound out of sight, and the story goes on after it", async () => {
    const { h, media, answers, advanced } = await playing("start", { layout: 'replace layout cutscene {\n  text "Listen"\n}\n' });
    const { tick } = await runBeat(h);
    const video = videoOf(h.overlay)!;
    expect(media.of(video, "play")).toBe(1);
    expect(video.parentElement!.style.display).toBe("none");
    fire(video, "ended");
    await tick();
    expect(answers).toHaveLength(1);
    expect(advanced.auto).toHaveBeenCalled();
    expect(cutsceneOf(h.overlay)).toBeNull();
  });

  test("puts the video beside a picture of the author's, in the `image` that has none", async () => {
    const { h } = await playing("start", {
      layout: 'define image.frame {\n  src = "frame.png"\n}\nreplace layout cutscene {\n  border { image "frame" }\n  clip { image }\n}\n',
    });
    await runBeat(h);
    expect(videoOf(h.overlay)!.closest(".clip")).not.toBeNull();
    expect((videoOf(h.overlay)!.closest(".clip") as HTMLElement).style.display).not.toBe("none");
  });

  const framed = (border: string) => `define image.frame {
  src = "/file:/proj/frame.png"
}
store framed = false
replace layout cutscene {
  if framed then
    ${border}
  end
  clip { image }
  button "More" @click={framed = true}
}
`;

  test.each([
    ["one that has a picture", 'border { image "frame" }'],
    ["one that has none", "border { image }"],
  ])("leaves the running video where it is when an `image` comes before it: %s", async (_, border) => {
    const { h, media } = await playing("start", { layout: framed(border) });
    const { tick } = await runBeat(h);
    const video = videoOf(h.overlay)!;
    expect(video.closest(".clip")).not.toBeNull();
    (cutsceneOf(h.overlay)!.querySelector(".button") as HTMLElement).click();
    await tick();
    expect(h.overlay.querySelectorAll(".cutscene .border .image")).toHaveLength(1);
    expect(video.closest(".clip")).not.toBeNull();
    expect(media.of(video, "play")).toBe(1);
  });

  test("puts the video beside a picture the story has shown in its layout", async () => {
    const { h } = await playing("start", {
      layout: 'define image.frame {\n  src = "/file:/proj/frame.png"\n}\nreplace layout cutscene {\n  border { image }\n  clip { image }\n}\n',
    });
    await h.game.module.ui.applyLayoutInstructions([{ control: "open", name: "cutscene" }], true);
    h.game.module.ui.image.write("border", [{ control: "show", assets: ["frame"] }] as never, true);
    await flushMicrotasks(20);
    expect(h.overlay.querySelector(".cutscene .border .instance")).not.toBeNull();
    await runBeat(h);
    expect(videoOf(h.overlay)!.closest(".clip")).not.toBeNull();
  });

  test("keeps the video playing over a picture written to the `image` it is in, and when that picture goes", async () => {
    const { h, media } = await playing("start", { layout: `define image.frame {
  src = "/file:/proj/frame.png"
}
define framing.close {
  x = "60%"
  zoom = 2
}
` });
    const { tick } = await runBeat(h);
    const video = videoOf(h.overlay)!;
    const write = async (events: object[]) => {
      h.game.module.ui.image.write("cutscene", events as never, true);
      await tick(3);
    };
    await write([{ control: "show", assets: ["frame"] }]);
    expect(h.overlay.querySelectorAll(".cutscene .image > .instance")).toHaveLength(2);
    expect(videoOf(h.overlay)).toBe(video);
    await write([{ control: "show", assets: ["frame"] }, { control: "animate", to: "close" }]);
    expect(h.overlay.querySelectorAll(".cutscene .image > .framed")).toHaveLength(1);
    expect(video.parentElement!.classList.contains("framed")).toBe(false);
    await write([{ control: "hide" }]);
    expect(video.isConnected).toBe(true);
    expect(video.hasAttribute("src")).toBe(true);
    await write([{ control: "show", assets: ["frame"] }]);
    await write([]);
    expect(video.isConnected).toBe(true);
    expect(video.hasAttribute("src")).toBe(true);
    expect(media.of(video, "play")).toBe(1);
  });

  test("keeps the video playing when the `image` that holds it goes and another comes", async () => {
    const { h, media } = await playing("start");
    const { tick } = await runBeat(h);
    const video = videoOf(h.overlay)!;
    const cutscene = cutsceneOf(h.overlay) as any;
    const image = cutscene.querySelector(".image") as any;
    const pauses = media.of(video, "pause");
    const send = (method: string, params: object) =>
      h.ui.onReceiveRequest({ jsonrpc: "2.0", id: `${method}-${Math.random()}`, method, params } as never);
    await send("ui/destroy", { element: image.__sdId });
    await tick(2);
    expect(video.isConnected).toBe(true);
    expect(video.parentElement!.style.display).toBe("none");
    await send("ui/create", { type: "div", name: "image", parent: cutscene.__sdId, element: "another-image" });
    await tick(2);
    expect((video.closest(".image") as any).__sdId).toBe("another-image");
    expect(video.parentElement!.style.display).toBe("");
    expect(video.hasAttribute("src")).toBe(true);
    expect(media.of(video, "pause")).toBe(pauses);
    expect(media.of(video, "play")).toBe(1);
  });
});

describe("a cutscene whose beat is played again in the stopped preview", () => {
  async function previewed() {
    const line = lineOf("[[play intro]]");
    const h = createDOMHarness(SOURCE, line, { compose: true });
    const media = stubMedia(h.overlay);
    await h.ready;
    appOf(h).audio = { confirmPreviewMovie() {} };
    const replay = async (playId: number) => {
      h.ui.cutscenes.beginReplay(playId);
      await h.game.preview("inmemory:///main.sd", line, undefined, undefined, { playId });
      await flushMicrotasks(30);
      h.game.update({ deltaMS: 100 } as Clock);
      await flushMicrotasks(30);
    };
    const router: any = h.router;
    const receive = router.receive.bind(router);
    const holdRequest = (from?: number) => {
      const waiting: unknown[] = [];
      router.receive = (message: any) => (message?.method === "ui/play-cutscene" && !(message.params.playId >= (from ?? Infinity)) ? void waiting.push(message) : receive(message));
      return async () => {
        router.receive = receive;
        expect(waiting).toHaveLength(1);
        waiting.forEach((message) => receive(message));
        await flushMicrotasks(30);
      };
    };
    return { h, media, replay, holdRequest };
  }

  async function replayed() {
    const { h, media, replay } = await previewed();
    await replay(1);
    h.ui.cutscenes.confirmDisplay(1, false);
    const first = videoOf(h.overlay)!;
    expect(media.of(first, "play")).toBe(1);
    await replay(2);
    expect(h.overlay.querySelectorAll(".cutscene video")).toHaveLength(2);
    return { h, media, first };
  }

  test("keeps the one that plays when the next is called off, and takes its layout down when it ends", async () => {
    const { h, media, first } = await replayed();
    h.ui.cutscenes.cancelReplay(2);
    await flushMicrotasks(50);
    expect(h.overlay.querySelectorAll(".cutscene video")).toHaveLength(1);
    expect(videoOf(h.overlay)).toBe(first);
    expect(first.hasAttribute("src")).toBe(true);
    expect(media.of(first, "play")).toBe(1);
    fire(first, "ended");
    await flushMicrotasks(50);
    expect(cutsceneOf(h.overlay)).toBeNull();
    expect(first.hasAttribute("src")).toBe(false);
  });

  test("keeps no ended video under the next, when the one that played ends before the next arrives", async () => {
    const { h, replay, holdRequest } = await previewed();
    await replay(1);
    h.ui.cutscenes.confirmDisplay(1, false);
    const first = videoOf(h.overlay)!;
    const arrive = holdRequest();
    await replay(2);
    fire(first, "ended");
    await flushMicrotasks(30);
    expect(cutsceneOf(h.overlay)).not.toBeNull();
    await arrive();
    expect(h.overlay.querySelectorAll(".cutscene video")).toHaveLength(1);
    expect(videoOf(h.overlay)).not.toBe(first);
    expect(first.hasAttribute("src")).toBe(false);
  });

  test("keeps no ended video over one that arrives after it", async () => {
    const { h, replay, holdRequest } = await previewed();
    const arrive = holdRequest();
    await replay(1);
    h.ui.cutscenes.confirmDisplay(1, false);
    const router: any = h.router;
    const holding = router.receive;
    router.receive = (message: any) => (message?.params?.playId === 2 ? Object.getPrototypeOf(router).receive.call(router, message) : holding(message));
    await replay(2);
    const ended = videoOf(h.overlay)!;
    fire(ended, "ended");
    await flushMicrotasks(30);
    await arrive();
    expect(h.overlay.querySelectorAll(".cutscene video")).toHaveLength(1);
    expect(videoOf(h.overlay)).not.toBe(ended);
    fire(videoOf(h.overlay)!, "ended");
    await flushMicrotasks(50);
    expect(cutsceneOf(h.overlay)).toBeNull();
  });

  test("goes back to the one that plays when the next ends before it is taken up", async () => {
    const { h, first } = await replayed();
    fire(Array.from(h.overlay.querySelectorAll(".cutscene video")).find((video) => video !== first)!, "ended");
    await flushMicrotasks(50);
    expect(h.overlay.querySelectorAll(".cutscene video")).toHaveLength(1);
    expect(videoOf(h.overlay)).toBe(first);
    keyDown(h.overlay, "Enter");
    await flushMicrotasks(50);
    expect(cutsceneOf(h.overlay)).toBeNull();
    expect(first.hasAttribute("src")).toBe(false);
  });

  test("drops the one that plays when that ends under the next", async () => {
    const { h, first } = await replayed();
    fire(first, "ended");
    await flushMicrotasks(50);
    expect(first.isConnected).toBe(false);
    expect(first.hasAttribute("src")).toBe(false);
    expect(h.overlay.querySelectorAll(".cutscene video")).toHaveLength(1);
    h.ui.cutscenes.cancelReplay(2);
    await flushMicrotasks(50);
    expect(cutsceneOf(h.overlay)).toBeNull();
  });

  test("leaves the next alone once it is on the screen, and takes the layout down when that ends", async () => {
    const { h, first } = await replayed();
    h.ui.cutscenes.confirmDisplay(2, false);
    await flushMicrotasks(50);
    expect(h.overlay.querySelectorAll(".cutscene video")).toHaveLength(1);
    expect(videoOf(h.overlay)).not.toBe(first);
    expect(first.hasAttribute("src")).toBe(false);
    fire(videoOf(h.overlay)!, "ended");
    await flushMicrotasks(50);
    expect(cutsceneOf(h.overlay)).toBeNull();
  });

  async function confirmedAhead(playsCutscene: boolean, from?: number) {
    const { h, media, replay, holdRequest } = await previewed();
    await replay(1);
    h.ui.cutscenes.confirmDisplay(1, false, true);
    const first = videoOf(h.overlay)!;
    const arrive = holdRequest(from);
    await replay(2);
    const pauses = media.of(first, "pause");
    h.ui.cutscenes.confirmDisplay(2, false, playsCutscene);
    return { h, media, first, arrive, replay, paused: media.of(first, "pause") - pauses };
  }

  const gone = (first: HTMLVideoElement) => !first.isConnected && !first.hasAttribute("src");

  test("stands as a stopped picture once the next is taken up, until that one's video comes", async () => {
    const { h, media, first, arrive, paused } = await confirmedAhead(true);
    expect(videoOf(h.overlay)).toBe(first);
    expect(paused).toBe(1);
    h.ui.onPause();
    h.ui.onUnpause();
    expect(media.of(first, "play")).toBe(1);
    expect(keyDown(h.overlay, "Enter").defaultPrevented).toBe(false);
    expect(videoOf(h.overlay)).toBe(first);
    await arrive();
    expect(gone(first)).toBe(true);
    expect(h.overlay.querySelectorAll(".cutscene video")).toHaveLength(1);
    expect(media.of(videoOf(h.overlay)!, "play")).toBe(1);
  });

  test.each([
    ["is called off", false],
    ["is taken up", true],
  ])("stands under a third that arrives first, and is there again only when that one %s", async (_what, taken) => {
    const { h, media, first, replay } = await confirmedAhead(true, 3);
    await replay(3);
    const third = Array.from(h.overlay.querySelectorAll<HTMLVideoElement>(".cutscene video")).find((video) => video !== first)!;
    expect(first.isConnected).toBe(true);
    const plays = media.of(first, "play");
    if (taken) {
      h.ui.cutscenes.confirmDisplay(3, false, true);
      expect(gone(first)).toBe(true);
      expect(videoOf(h.overlay)).toBe(third);
      return;
    }
    h.ui.cutscenes.cancelReplay(3);
    await flushMicrotasks(30);
    expect(gone(third)).toBe(true);
    expect(videoOf(h.overlay)).toBe(first);
    expect(h.overlay.style.getPropertyValue("--cutscene-shown")).toBe("visible");
    expect(media.of(first, "play")).toBe(plays);
    await replay(4);
    h.ui.cutscenes.confirmDisplay(4, false, true);
    expect(gone(first)).toBe(true);
    expect(h.overlay.querySelectorAll(".cutscene video")).toHaveLength(1);
  });

  test("goes at once when the next is taken up and has no video", async () => {
    const { first, paused } = await confirmedAhead(false);
    expect(paused).toBe(1);
    expect(gone(first)).toBe(true);
  });

  test.each<[string, (cutscenes: any) => void]>([
    ["another display is taken up", (cutscenes) => cutscenes.confirmDisplay(undefined, false)],
    ["a beat with no video is taken up after it", (cutscenes) => (cutscenes.beginReplay(3), cutscenes.confirmDisplay(3, false, false))],
    ["the preview lets go of the page", (cutscenes) => cutscenes.clearReplays()],
    ["the cutscene is ended", (cutscenes) => cutscenes.end()],
    ["the page is taken down", (cutscenes) => cutscenes.takeDown()],
  ])("goes at once from under a video that has not come, when %s", async (_when, happens) => {
    const { h, first } = await confirmedAhead(true);
    expect(gone(first)).toBe(false);
    happens(h.ui.cutscenes);
    expect(gone(first)).toBe(true);
    expect(h.overlay.style.getPropertyValue("--cutscene-shown")).toBe("");
  });

  test("leaves nothing of either behind when a page is built for the next run", async () => {
    const { h, first } = await replayed();
    const next = new (h.ui.constructor as any)(appOf(h));
    await next.onInit();
    expect(h.overlay.querySelectorAll("video")).toHaveLength(0);
    expect(first.hasAttribute("src")).toBe(false);
    expect(h.overlay.style.getPropertyValue("--cutscene-shown")).toBe("");
    expect(keyDown(h.overlay, "Enter").defaultPrevented).toBe(false);
  });
});

describe("a cutscene on the page, in a preview", () => {
  test("shows the first frame, never plays it, and answers at once; the next display takes it down", async () => {
    const line = lineOf("[[play intro]]");
    const h = createDOMHarness(SOURCE, line, { compose: true });
    const media = stubMedia(h.overlay);
    await h.ready;
    const { requests, answers } = recordCutscenes(h);
    await h.preview(line);
    await flushMicrotasks(10);
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(10);
    expect(requests).toHaveLength(1);
    expect(requests[0].params.preview).toBe(true);
    expect(answers).toHaveLength(1);
    const video = videoOf(h.overlay)!;
    expect(video).not.toBeNull();
    expect(video.getAttribute("preload")).toBe("metadata");
    expect(media.of(video, "play")).toBe(0);
    h.ui.onUnpause();
    expect(media.of(video, "play")).toBe(0);
    await h.edit(SOURCE, lineOf("After."));
    expect(cutsceneOf(h.overlay)).toBeNull();
    expect(video.hasAttribute("src")).toBe(false);
  });

  test("moving on, off and between lines that play a video shows each one's and removes it", async () => {
    const h = createDOMHarness(SOURCE, lineOf("After."), { compose: true });
    stubMedia(h.overlay);
    await h.ready;
    await h.edit(SOURCE, lineOf("After."));
    expect(cutsceneOf(h.overlay)).toBeNull();
    await h.edit(SOURCE, lineOf("[[play intro]]"));
    expect(videoOf(h.overlay)?.loop).toBe(false);
    await h.edit(SOURCE, lineOf("[[play intro loop]]"));
    expect(h.overlay.querySelectorAll("video")).toHaveLength(1);
    expect(videoOf(h.overlay)?.loop).toBe(true);
    await h.edit(SOURCE, lineOf("After the loop."));
    expect(cutsceneOf(h.overlay)).toBeNull();
    expect(h.overlay.querySelectorAll("video")).toHaveLength(0);
  });

  test("an edit that leaves the line alone keeps the same frame on the screen", async () => {
    const line = lineOf("[[play intro]]");
    const h = createDOMHarness(SOURCE, line, { compose: true });
    stubMedia(h.overlay);
    await h.ready;
    await h.edit(SOURCE, line);
    const video = videoOf(h.overlay);
    expect(video).not.toBeNull();
    await h.edit(SOURCE.replace("After the spin.", "After it spun."), line);
    expect(videoOf(h.overlay)).toBe(video);
    expect(video?.hasAttribute("src")).toBe(true);
  });

  test("a page built for the next display takes it down", async () => {
    const line = lineOf("[[play intro]]");
    const h = createDOMHarness(SOURCE, line, { compose: true });
    stubMedia(h.overlay);
    await h.ready;
    await h.preview(line);
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(10);
    expect(cutsceneOf(h.overlay)).not.toBeNull();
    await h.rerender(SOURCE, lineOf("After."));
    expect(cutsceneOf(h.overlay)).toBeNull();
  });
});
