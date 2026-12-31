import { DISCONNECTED } from "@impower/spark-engine/src/game/core/classes/Connection";
import { Coordinator } from "@impower/spark-engine/src/game/core/classes/Coordinator";
import { AnimateElementsMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/AnimateElementsMessage";
import { BatchElementsMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/BatchElementsMessage";
import { BeginReconcileMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/BeginReconcileMessage";
import { CreateElementMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/CreateElementMessage";
import { DestroyElementMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/DestroyElementMessage";
import { MoveElementMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/MoveElementMessage";
import { UpdateElementMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/UpdateElementMessage";
import { WriteImageMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteImageMessage";
import { WriteTextMessage } from "@impower/spark-engine/src/game/modules/ui/classes/messages/WriteTextMessage";
import breakpoints from "@impower/spark-engine/src/game/modules/ui/builtinBreakpoints.json";
import { afterEach, describe, expect, test, vi } from "vitest";
import AssetManager from "../../src/app/managers/AssetManager";
import {
  createDOMHarness,
  createStubApp,
  flushMicrotasks,
  untilShown,
} from "./domTestHarness";
import { setGlobal } from "@impower/sparkdown/test/vmReads";

let beatNumber = 0;

const SOURCE = `

scene start
  HERO: Do you understand?
end
`;

const LINE = SOURCE.split("\n").findIndex((l) => l.includes("Do you understand?"));

async function showing(src = SOURCE, line = LINE) {
  const h = createDOMHarness(src, line, { compose: true });
  await h.ready;
  await h.rerender(src, line);
  await flushMicrotasks(10);
  const dialogue = () =>
    h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content) > .text")?.textContent ?? "";
  return { h, dialogue };
}

const write = (
  target: string,
  instructions: unknown[],
  opts: { instant?: boolean; time?: number } = {},
) => [
  WriteTextMessage.type.request({ target, instructions: [], instant: true }),
  WriteTextMessage.type.request({
    target,
    instructions: instructions as any,
    instant: opts.instant ?? true,
    ...(opts.time != null ? { time: opts.time } : {}),
  }),
];

const batch = ({
  text = [],
  image = [],
  ...params
}: { text?: unknown[][]; image?: unknown[]; [key: string]: unknown }) =>
  BatchElementsMessage.type.notification({ beat: ++beatNumber,
    messages: [...text.flat(), ...image],
    ...params,
  } as any);

function controlTime(h: { overlay: HTMLElement }) {
  const g = globalThis as any;
  const played: { startTime: number | null; effect: any }[] = [];
  const saved = { Animation: g.Animation, KeyframeEffect: g.KeyframeEffect };
  g.KeyframeEffect = class {
    constructor(
      public target: HTMLElement,
      public keyframes: unknown,
      public timing: { delay?: number } = {},
    ) {}
    getComputedTiming() {
      return { endTime: this.timing.delay ?? 0 };
    }
  };
  g.Animation = class {
    startTime: number | null = null;
    finished = Promise.resolve();
    constructor(public effect: any) {
      played.push(this);
    }
    play() {}
    cancel() {}
    finish() {}
  };
  const timeline = h.overlay.ownerDocument.timeline as unknown as {
    currentTime: number;
  };
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  timeline.currentTime = 1_000;
  const win = h.overlay.ownerDocument.defaultView as any;
  let changedAt: number | undefined;
  const observer = new win.MutationObserver(() => {
    changedAt ??= timeline.currentTime;
  });
  observer.observe(h.overlay, { subtree: true, childList: true, characterData: true });
  return {
    played,
    changedAt: () => changedAt,
    async at(time: number) {
      const step = time - timeline.currentTime;
      timeline.currentTime = time;
      vi.advanceTimersByTime(step);
      await flushMicrotasks(10);
    },
    firstReveal() {
      const letters = played.filter((a) =>
        a.effect?.target?.classList?.contains("textletter"),
      );
      return Math.min(
        ...letters.map((a) => (a.startTime ?? NaN) + (a.effect.timing?.delay ?? 0)),
      );
    },
    restore() {
      observer.disconnect();
      g.Animation = saved.Animation;
      g.KeyframeEffect = saved.KeyframeEffect;
      timeline.currentTime = 0;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a composed beat on the page (#1820)", () => {
  test("a played beat commits at the instant its text starts revealing, the old beat whole until then", async () => {
    const { h, dialogue } = await showing();
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [
            write(
              "content",
              [
                { text: "D", after: 0.1 },
                { text: "o", after: 0.2 },
              ],
              { instant: false, time: 1_100 },
            ),
          ],
          time: 1_100,
        }),
      );
      await time.at(1_199);
      expect(dialogue()).toBe("Do you understand?");
      expect(time.changedAt()).toBeUndefined();

      await time.at(1_200);
      expect(dialogue()).toBe("Do");
      expect(time.firstReveal()).toBe(1_200);
      expect(time.changedAt()).toBe(1_200);
    } finally {
      time.restore();
    }
  });

  test("an unchanged name does not move the commit ahead of the new dialogue's first letter", async () => {
    const { h, dialogue } = await showing();
    const name = h.overlay.querySelector(".speakername") as any;
    const shownName = JSON.parse(name.__sdTxt);
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [
            write("speakername", shownName, { instant: false, time: 1_100 }),
            write("content", [{ text: "S", after: 0.1 }], { instant: false, time: 1_100 }),
          ],
          time: 1_100,
        }),
      );
      await time.at(1_150);
      expect(dialogue()).toBe("Do you understand?");

      await time.at(1_200);
      expect(dialogue()).toBe("S");
    } finally {
      time.restore();
    }
  });

  test("a batch that arrives while one waits for its commit puts the waiting one up first, and later batches still go up", async () => {
    const { h, dialogue } = await showing();
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [write("content", [{ text: "Waiting" }], { instant: false, time: 1_100 })],
          time: 1_100,
        }),
      );
      await time.at(1_010);
      expect(dialogue()).toBe("Do you understand?");

      h.ui.onReceiveNotification(batch({ text: [write("content", [{ text: "Next" }])] }));
      expect(dialogue()).toBe("Next");
      await time.at(1_300);
      h.ui.onReceiveNotification(batch({ text: [write("content", [{ text: "Later" }])] }));
      expect(dialogue()).toBe("Later");
    } finally {
      time.restore();
    }
  });

  test("a batch's failure once applied is reported", async () => {
    const { h } = await showing();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const apply = h.ui.onReceiveRequest.bind(h.ui);
    (h.ui as any).onReceiveRequest = (msg: any) =>
      msg.method === "ui/write-text"
        ? Promise.reject(new Error("failed to apply"))
        : apply(msg);

    h.ui.onReceiveNotification(batch({ text: [write("content", [{ text: "X" }])] }));
    await flushMicrotasks(10);

    expect(errors).toHaveBeenCalledWith(
      expect.stringContaining("ui/write-text failed in a batch"),
      expect.objectContaining({ message: "failed to apply" }),
    );
  });

  test("the pictures a batch waiting for its commit will paint stay resident", async () => {
    const { h } = await showing();
    const assets = new AssetManager(createStubApp(h.overlay, () => {}));
    const src = "https://example.com/waiting.png";
    const time = controlTime(h);
    try {
      expect(assets.derivedPins().has(src)).toBe(false);
      h.ui.onReceiveNotification(
        batch({
          image: [
            WriteImageMessage.type.request({
              target: "portrait",
              instructions: [{ control: "show", content: { srcs: [src] } } as any],
              instant: false,
              time: 1_100,
            }),
          ],
          time: 1_100,
        }),
      );
      expect(assets.derivedPins().has(src)).toBe(true);
    } finally {
      time.restore();
    }
  });

  test("a display still waiting has no time limit: the page shows the old screen whole", async () => {
    const { h, dialogue } = await showing();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await h.rerender(SOURCE, LINE, { connectOnly: true });
    vi.advanceTimersByTime(60_000);
    await flushMicrotasks(10);

    expect(dialogue()).toBe("Do you understand?");
  });
});

const LAYOUT = (dialogue: string, leaf: string) => `replace layout main {
  talkbox {
    ${dialogue} {
      ${leaf}
      stroke
    }
  }
}

${SOURCE}`;

const LAYOUT_LINE = LINE + 9;

describe("a composed beat's dedupe against the live DOM (#1820)", () => {
  test("a target whose leaf the display changes is rewritten, not left as it was", async () => {
    const { h } = await showing(LAYOUT("content #kind=dialogue", "text"), LAYOUT_LINE);
    const text = () => h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content) > .text")?.textContent;
    expect(text()).toBe("Do you understand?");

    await h.rerender(LAYOUT("content #kind=dialogue", 'text "placeholder"'), LAYOUT_LINE);

    expect(text()).toBe("Do you understand?");
  });

  test("a style-only change of a reused target leaves its identical text as it is", async () => {
    const { h } = await showing(LAYOUT("content #kind=dialogue", "text"), LAYOUT_LINE);
    const leaf = h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content) > .text")!;
    expect(leaf.textContent).toBe("Do you understand?");
    const win = h.overlay.ownerDocument.defaultView as any;
    const rebuilt: MutationRecord[] = [];
    const observer = new win.MutationObserver((records: MutationRecord[]) =>
      rebuilt.push(...records),
    );
    observer.observe(leaf, { childList: true, subtree: true, characterData: true });

    await h.rerender(LAYOUT("content #kind=dialogue #background_color=red", "text"), LAYOUT_LINE);
    rebuilt.push(...observer.takeRecords());
    observer.disconnect();

    expect(h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content) > .text")).toBe(leaf);
    expect(leaf.textContent).toBe("Do you understand?");
    expect(rebuilt).toEqual([]);
  });

  test.each([
    ["with no clear", false],
    ["after a clear", true],
  ])("an identical text write %s, after a style change of a classed line element below a target with no leaf, keeps its letters (I-3367)", async (_, cleared) => {
    const { h, inner, writes } = await nestedShowing();
    const letters = () => Array.from(h.overlay.querySelectorAll(".inner > .text .textletter"));
    const rewrite = () => batch({ text: [writes(cleared)] });
    h.ui.onReceiveNotification(rewrite());
    await flushMicrotasks(10);
    const before = letters();
    expect(before.length).toBeGreaterThan(0);

    apply(h, UpdateElementMessage.type.request({ element: inner.__sdId, style: { color: "red" } } as any));
    h.ui.onReceiveNotification(rewrite());
    await flushMicrotasks(10);

    expect(inner.querySelector(".text").textContent).toBe("Do you understand?");
    expect(letters().length).toBe(before.length);
    expect(letters().every((l, i) => l === before[i]), "the letters written before").toBe(true);
  });

  test("a reconcile pass's identical text write, after a style change of a classed line element below a target with no leaf, keeps its letters (I-3367)", async () => {
    const { h, inner, writes } = await nestedShowing();
    h.ui.onReceiveNotification(batch({ text: [writes(false)] }));
    await flushMicrotasks(10);
    const letters = () => Array.from(h.overlay.querySelectorAll(".inner > .text .textletter"));
    const before = letters();
    expect(before.length).toBeGreaterThan(0);

    h.ui.onReceiveNotification(BeginReconcileMessage.type.notification({ content: true } as any));
    apply(h, UpdateElementMessage.type.request({ element: inner.__sdId, style: { color: "red" } } as any));
    await h.ui.onReceiveRequest(writes(false)[0] as any);
    await flushMicrotasks(10);

    expect(inner.querySelector(".text").textContent).toBe("Do you understand?");
    expect(letters().every((l, i) => l === before[i]), "the letters written before").toBe(true);
  });

  test.each([
    ["a leaf the beat creates", "created", false],
    ["a leaf the beat creates, after a clear", "created", true],
    ["an element the beat renames into a leaf", "renamed", false],
    ["an element the beat renames into a leaf, after a clear", "renamed", true],
    ["an element whose class the beat changes into a leaf", "reclassed", false],
    ["an element whose class the beat changes into a leaf, after a clear", "reclassed", true],
    ["an element the beat renames in place into a leaf with content", "refilled", false],
    ["an element the beat renames in place into a leaf with content, after a clear", "refilled", true],
  ])("%s directly under a target with no leaf is written by an identical text write (I-3367)", async (_, change, cleared) => {
    const { h, outer, writes } = await nestedShowing();
    const leaf = `${outer.__sdId}-leaf`;
    const before = (h.overlay.querySelector(".line") as any).__sdId;
    if (change !== "created") {
      apply(h, CreateElementMessage.type.request({ parent: outer.__sdId, before, element: leaf, type: "div", name: "slot", breakpoints }));
    }
    h.ui.onReceiveNotification(batch({ text: [writes(false)] }));
    await flushMicrotasks(10);
    expect(h.overlay.querySelector(".outer > .text")).toBeNull();

    h.ui.onReceiveNotification(
      batch({
        text: [
          cleared ? writes(true).slice(0, 1) : [],
          [
            change === "reclassed"
              ? UpdateElementMessage.type.request({ element: leaf, attributes: { class: "text" } } as any)
              : change === "refilled"
                ? CreateElementMessage.type.request({ parent: outer.__sdId, before, element: leaf, type: "div", name: "text", content: "placeholder", breakpoints } as any)
                : CreateElementMessage.type.request({ parent: outer.__sdId, element: leaf, type: "div", name: "text", breakpoints }),
          ],
          writes(false),
        ],
      }),
    );
    await flushMicrotasks(10);

    expect(h.overlay.querySelector(".outer > .text")?.textContent).toBe("Do you understand?");
  });
});

async function nestedShowing() {
  const { h } = await showing(NESTED, LAYOUT_LINE);
  const outer = h.overlay.querySelector(".outer") as any;
  const inner = h.overlay.querySelector(".inner") as any;
  const instructions = JSON.parse(outer.__sdTxt);
  const writes = (cleared: boolean) => [
    ...(cleared ? [WriteTextMessage.type.request({ target: "content", instructions: [], instant: true })] : []),
    WriteTextMessage.type.request({ target: "content", instructions, instant: true }),
  ];
  return { h, outer, inner, writes };
}

const NESTED = `replace layout main {
  talkbox {
    content.outer #kind=dialogue {
      line {
        content.inner #kind=dialogue { text }
      }
    }
  }
}
${SOURCE}`;

describe("a composed beat on the page, round 1 of PR #1865", () => {
  test("a message for another of the page's managers leaves a waiting batch waiting", async () => {
    const { h, dialogue } = await showing();
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [write("content", [{ text: "N", after: 0.1 }], { instant: false, time: 1_100 })],
          time: 1_100,
        }),
      );
      await time.at(1_010);
      h.ui.onReceiveNotification({ jsonrpc: "2.0", method: "assets/prefetch", params: {} } as any);
      void h.ui.onReceiveRequest({ jsonrpc: "2.0", id: "1", method: "audio/batch", params: {} } as any);
      await flushMicrotasks(10);
      expect(dialogue()).toBe("Do you understand?");

      await time.at(1_200);
      expect(dialogue()).toBe("N");
    } finally {
      time.restore();
    }
  });

  test("a leading space does not commit the beat before its first visible letter", async () => {
    const { h, dialogue } = await showing();
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [
            write(
              "content",
              [
                { text: " ", after: 0 },
                { text: "H", after: 0.025 },
              ],
              { instant: false, time: 1_100 },
            ),
          ],
          time: 1_100,
        }),
      );
      await time.at(1_110);
      expect(dialogue()).toBe("Do you understand?");

      await time.at(1_125);
      expect(dialogue()).toBe(" H");
    } finally {
      time.restore();
    }
  });
});

const HUD = `replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
  }
}

layout hud {
  panel {
    content #kind=dialogue {
      text "HUD label"
    }
  }
}



scene start
  HERO:
    [[open hud]]
    Hello.
end
`;

describe("a composed beat's writes keep their place in its structure (#1820)", () => {
  test("a layout the beat opens after its write keeps its own content", async () => {
    const h = createDOMHarness(HUD, 0, { compose: true, autoOpenAll: false });
    await h.ready;
    h.game.module.ui.sweepReconcile();
    await flushMicrotasks(10);
    h.game.context.system.previewing = undefined;
    h.jumpTo("start");
    const next = h.nextBeat();
    expect(next).toBeTruthy();
    const coordinator = new Coordinator(h.game, next!);
    for (let i = 0; i < 10; i += 1) {
      await flushMicrotasks();
      coordinator.onUpdate({ deltaMS: 0 } as any);
    }
    await flushMicrotasks(10);
    await untilShown(h.overlay);

    expect(h.overlay.querySelector(".panel :is(.content[data-kind=dialogue], .dialogue > .content) > .text")?.textContent).toBe("HUD label");
    expect(h.overlay.querySelector(".talkbox :is(.content[data-kind=dialogue], .dialogue > .content) > .text")?.textContent).toBe("Hello.");
  });
});

async function playing(src: string, opts: { autoOpenAll?: boolean } = {}) {
  const h = createDOMHarness(src, 0, { compose: true, autoOpenAll: opts.autoOpenAll });
  await h.ready;
  h.game.module.ui.sweepReconcile();
  await flushMicrotasks(10);
  h.game.context.system.previewing = undefined;
  h.jumpTo("start");
  return h;
}

async function playNext(h: Awaited<ReturnType<typeof playing>>) {
  const next = h.nextBeat();
  expect(next).toBeTruthy();
  const coordinator = new Coordinator(h.game, next!);
  for (let i = 0; i < 10; i += 1) {
    await flushMicrotasks();
    coordinator.onUpdate({ deltaMS: 0 } as any);
  }
  await flushMicrotasks(10);
  await untilShown(h.overlay);
}

async function composeBeat(h: { game: any; overlay: HTMLElement }, ops: (ui: any) => void) {
  const ui: any = h.game.module.ui;
  expect(ui.beginCompose()).toBe(true);
  ops(ui);
  void ui.endCompose({});
  await flushMicrotasks(20);
}

const texts = (h: { overlay: HTMLElement }, selector: string) =>
  Array.from(h.overlay.querySelectorAll(selector)).map((el) => el.textContent);

describe("a composed beat applies its ops in order, round 2 of PR #1865", () => {
  test("a write keeps its place before the structure that follows it", async () => {
    const h = await playing(`store alternate = false

replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
      if alternate then
        text "NEW"
      end
    }
  }
}



scene start
  HERO: Second.
end
`);
    setGlobal(h.game.vm, "alternate", true);
    await playNext(h);

    expect(texts(h, ":is(.content[data-kind=dialogue], .dialogue > .content) > .text")).toEqual(["Second.", "NEW"]);
  });

  test("a clear under one selector removes a write under another that reached the same element", async () => {
    const h = await playing(SOURCE);
    await composeBeat(h, (ui) => {
      void ui.text.change("line replace", ["dialogue"]);
      void ui.text.change("line write", "dialogue#0", [{ text: "A" }], true);
      void ui.text.change("line replace", ["dialogue"]);
      void ui.text.change("line write", "dialogue", [{ text: "B" }], true);
    });

    expect(texts(h, ":is(.content[data-kind=dialogue], .dialogue > .content) > .text")).toEqual(["B"]);
  });

  test("a write to an indexed target reaches the element it named, though the beat moves it after", async () => {
    const h = await playing(`replace layout main {
  talkbox {
    content #kind=dialogue #clear {
      text
    }
    content #kind=dialogue #clear {
      text
    }
  }
}



scene start
  Nothing to say.
end
`);
    await composeBeat(h, (ui) => {
      const [first] = ui.findElements("dialogue");
      void ui.text.change("line write", "dialogue#0", [{ text: "A" }], true);
      ui.elements.moveElement(first, null);
    });

    expect(texts(h, ":is(.content[data-kind=dialogue], .dialogue > .content) > .text")).toEqual(["", "A"]);
  });

  test("a clear is kept when the target holds more than the write that follows it", async () => {
    const h = await playing(SOURCE);
    await playNext(h);
    await composeBeat(h, (ui) => {
      void ui.text.change("line write", "dialogue", [{ text: "B" }], true);
    });
    const before = texts(h, ":is(.content[data-kind=dialogue], .dialogue > .content) > .text")[0];
    expect(before?.endsWith("B")).toBe(true);
    expect(before).not.toBe("B");

    await composeBeat(h, (ui) => {
      void ui.text.change("line replace", ["dialogue"]);
      void ui.text.change("line write", "dialogue", [{ text: "B" }], true);
    });

    expect(texts(h, ":is(.content[data-kind=dialogue], .dialogue > .content) > .text")).toEqual(["B"]);
  });
});

const TRANSITIONS = `replace layout main {
  talkbox {
    speakerinfo {
      speakername #clear {
        text
      }
    }
    content #kind=dialogue #clear {
      text
    }
  }
}

layout hud {
  panel {
    stats {
      text "HUD"
    }
  }
}



scene start
  HERO:
    [[open hud]]
    First.

  HERO:
    [[close hud using fade over 0.5s]] [[open hud]]
    Second.

  HERO: Third.
end
`;

function holdAnimations() {
  const g = globalThis as any;
  const saved = g.Animation;
  const waiting: (() => void)[] = [];
  g.Animation = class {
    startTime: number | null = null;
    finished: Promise<void>;
    constructor(public effect?: unknown) {
      this.finished = new Promise((resolve) => waiting.push(resolve));
    }
    play() {}
    cancel() {}
    finish() {}
  };
  return {
    end() {
      for (const resolve of waiting.splice(0)) {
        resolve();
      }
    },
    restore() {
      this.end();
      g.Animation = saved;
    },
  };
}

describe("layout transitions in a composed beat: the maintainer's decision (#1820)", () => {
  test("a layout closed and reopened in one beat mounts a fresh element in the place of the old one", async () => {
    const h = await playing(TRANSITIONS, { autoOpenAll: false });
    await playNext(h);
    const panels = () => Array.from(h.overlay.querySelectorAll(".panel"));
    expect(panels()).toHaveLength(1);
    const [old] = panels();
    const animations = holdAnimations();
    try {
      await playNext(h);

      expect(texts(h, ":is(.content[data-kind=dialogue], .dialogue > .content) > .text")).toEqual(["Second."]);
      expect(panels()).toHaveLength(1);
      const [fresh] = panels() as any[];
      expect(fresh).not.toBe(old);
      expect(fresh.__sdId).not.toBe((old as any).__sdId);

      animations.end();
      await flushMicrotasks(30);
      expect(panels()).toEqual([fresh]);
    } finally {
      animations.restore();
    }
  });

  test("an exit still playing does not hold the next beat back", async () => {
    const h = await playing(TRANSITIONS.replace("over 0.5s]] [[open hud]]", "over 0.5s]]"), { autoOpenAll: false });
    await playNext(h);
    const animations = holdAnimations();
    try {
      await playNext(h);
      const panels = () => Array.from(h.overlay.querySelectorAll(".panel"));
      expect(panels()).toHaveLength(1);

      await playNext(h);

      expect(texts(h, ":is(.content[data-kind=dialogue], .dialogue > .content) > .text")).toEqual(["Third."]);
      expect(panels()).toHaveLength(1);
      animations.end();
      await flushMicrotasks(30);
      expect(panels()).toEqual([]);
    } finally {
      animations.restore();
    }
  });
});

const apply = (h: { ui: any }, ...ops: any[]) => {
  for (const op of ops) {
    void h.ui.onReceiveRequest(op);
  }
};

const rewrite = (h: { overlay: HTMLElement }) => {
  const target = h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content)") as any;
  return batch({ text: [write("content", JSON.parse(target.__sdTxt))] });
};

const letters = (h: { overlay: HTMLElement }) =>
  Array.from(h.overlay.querySelectorAll(":is(.content[data-kind=dialogue], .dialogue > .content) > .text .textletter"));

type Ids = { dialogue: string; leaf: string; tag: string };

const MUTATIONS: [string, { setup?: (ids: Ids) => any[]; mutate: (ids: Ids) => any[] }][] = [
  [
    "a node created in it",
    { mutate: ({ dialogue }) => [CreateElementMessage.type.request({ parent: dialogue, element: `${dialogue}-extra`, type: "span", name: "extra", breakpoints })] },
  ],
  [
    "a node destroyed in it",
    {
      setup: ({ dialogue }) => [CreateElementMessage.type.request({ parent: dialogue, element: `${dialogue}-extra`, type: "span", name: "extra", breakpoints })],
      mutate: ({ dialogue }) => [DestroyElementMessage.type.request({ element: `${dialogue}-extra` })],
    },
  ],
  [
    "a node moved in it",
    {
      setup: ({ dialogue }) => [CreateElementMessage.type.request({ parent: dialogue, element: `${dialogue}-extra`, type: "span", name: "extra", breakpoints })],
      mutate: ({ leaf }) => [MoveElementMessage.type.request({ element: leaf, before: null } as any)],
    },
  ],
  [
    "a node's style changed in it",
    { mutate: ({ leaf }) => [UpdateElementMessage.type.request({ element: leaf, style: { color: "red" } } as any)] },
  ],
  [
    "a node's attributes changed in it",
    { mutate: ({ leaf }) => [UpdateElementMessage.type.request({ element: leaf, attributes: { title: "changed" } } as any)] },
  ],
  [
    "a node's content replaced in it",
    { mutate: ({ leaf }) => [UpdateElementMessage.type.request({ element: leaf, content: { text: "" } } as any)] },
  ],
  [
    "a leaf replaced in it",
    {
      mutate: ({ dialogue, leaf, tag }) => [
        CreateElementMessage.type.request({ parent: dialogue, element: leaf, type: tag === "div" ? "span" : "div", name: "text", breakpoints }),
      ],
    },
  ],
];

describe("a composed beat's dedupe after a structural change, round 3 of PR #1865", () => {
  test.each(MUTATIONS)(
    "%s: the next clear is kept, and the no-op holds again once the target is rewritten",
    async (_, { setup, mutate }) => {
      const { h, dialogue } = await showing();
      const line = dialogue();
      const leafEl = h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content) > .text") as any;
      const ids: Ids = {
        dialogue: (h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content)") as any).__sdId,
        leaf: leafEl.__sdId,
        tag: leafEl.tagName.toLowerCase(),
      };
      if (setup) {
        apply(h, ...setup(ids));
        h.ui.onReceiveNotification(rewrite(h));
        await flushMicrotasks(10);
      }
      const before = letters(h);
      expect(before.length).toBeGreaterThan(0);

      apply(h, ...mutate(ids));
      h.ui.onReceiveNotification(rewrite(h));
      await flushMicrotasks(10);

      expect(texts(h, ":is(.content[data-kind=dialogue], .dialogue > .content) > .text")).toEqual([line]);
      expect(letters(h).some((l) => before.includes(l))).toBe(false);

      const rebuilt = letters(h);
      h.ui.onReceiveNotification(rewrite(h));
      await flushMicrotasks(10);
      expect(letters(h)).toEqual(rebuilt);
      expect(letters(h).every((l, i) => l === rebuilt[i])).toBe(true);
    },
  );

  test("a picture whose target gains a mask is painted in it", async () => {
    const { h } = await showing();
    apply(
      h,
      CreateElementMessage.type.request({ parent: null, element: "probe-portrait", type: "div", name: "probe_portrait", breakpoints }),
      CreateElementMessage.type.request({ parent: "probe-portrait", element: "probe-portrait-image", type: "span", name: "image", breakpoints }),
    );
    const show = () =>
      batch({
        image: [
          WriteImageMessage.type.request({ target: "probe_portrait", instructions: [], instant: true } as any),
          WriteImageMessage.type.request({
            target: "probe_portrait",
            instructions: [
              {
                control: "show",
                content: { background: 'url("a.png")', imageNames: "a", src: "a.png", srcs: ["a.png"] },
              },
            ],
            instant: true,
          } as any),
        ],
      });
    h.ui.onReceiveNotification(show());
    await flushMicrotasks(10);
    expect(h.overlay.querySelector(".probe_portrait > .image")?.children.length).toBe(1);

    apply(h, CreateElementMessage.type.request({ parent: "probe-portrait", element: "probe-portrait-mask", type: "span", name: "mask", breakpoints }));
    h.ui.onReceiveNotification(show());
    await flushMicrotasks(10);

    expect(h.overlay.querySelector(".probe_portrait > .mask")?.children.length).toBe(1);
  });
});

const outcome = (answered: Promise<unknown>) =>
  Promise.race([
    answered.then(
      (result) => ({ result }),
      (error) => ({ error }),
    ),
    flushMicrotasks(20).then(() => "pending" as const),
  ]);

describe("the retirement path on the page, round 3 of PR #1865", () => {
  test("a layout going once it has retired leaves a batch waiting for its commit waiting", async () => {
    const { h, dialogue } = await showing();
    apply(h, CreateElementMessage.type.request({ parent: null, element: "probe-retiring", type: "div", name: "probe_retiring", breakpoints }));
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [write("content", [{ text: "N", after: 0.1 }], { instant: false, time: 1_100 })],
          time: 1_100,
        }),
      );
      await time.at(1_010);
      h.ui.onReceiveNotification(
        BatchElementsMessage.type.notification({
          messages: [DestroyElementMessage.type.request({ element: "probe-retiring", retired: true } as any)],
        }),
      );
      await flushMicrotasks(10);
      expect(h.overlay.querySelector(".probe_retiring")).toBeNull();
      expect(dialogue()).toBe("Do you understand?");

      await time.at(1_200);
      expect(dialogue()).toBe("N");
    } finally {
      time.restore();
    }
  });

  const animation = (h: { overlay: HTMLElement }) =>
    AnimateElementsMessage.type.request({
      effects: [{ element: (h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content)") as any).__sdId, animations: [] }],
    });

  test("an animation a batch carries is answered with the effects it played", async () => {
    const { h } = await showing();
    const animate = animation(h);
    const answered = h.game.connection.expect(animate);
    h.ui.onReceiveNotification(batch({ image: [animate] }));

    expect(await outcome(answered)).toEqual({ result: [0] });
  });

  test("an animation a batch carries is answered with an error when it fails, or when the page goes first", async () => {
    const { h } = await showing();
    const handle = h.ui.onReceiveRequest.bind(h.ui);
    let fail = true;
    (h.ui as any).onReceiveRequest = (msg: any) =>
      msg.method === "ui/animate"
        ? fail
          ? Promise.reject(new Error("failed to animate"))
          : new Promise(() => {})
        : handle(msg);

    const failing = animation(h);
    const failed = h.game.connection.expect(failing);
    h.ui.onReceiveNotification(batch({ image: [failing] }));
    expect(await outcome(failed)).toMatchObject({ error: { message: "failed to animate" } });

    fail = false;
    const playing = animation(h);
    const unfinished = h.game.connection.expect(playing);
    h.ui.onReceiveNotification(batch({ image: [playing] }));
    expect(await outcome(unfinished)).toBe("pending");
    h.router.disconnect();
    expect(await outcome(unfinished)).toMatchObject({ error: { code: DISCONNECTED } });
  });
});

describe("one decision per beat, round 4 of PR #1865", () => {
  const ids = (h: { overlay: HTMLElement }) => ({
    leaf: (h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content) > .text") as any).__sdId as string,
    shown: JSON.parse((h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content)") as any).__sdTxt),
    name: JSON.parse((h.overlay.querySelector(".speakername") as any).__sdTxt),
  });

  const played = (instructions: { text?: string }[]) =>
    instructions.map((e, i) => ({ ...e, after: 0.1 + i * 0.01 }));

  test("the commit instant and the apply take the same decision for every write", async () => {
    const { h, dialogue } = await showing();
    const { leaf, shown, name } = ids(h);
    const nameLeaf = h.overlay.querySelector(".speakername > .text")!;
    const nameLetters = Array.from(nameLeaf.childNodes);
    const line = dialogue();
    h.ui.onReceiveNotification(batch({ text: [write("content", played(shown))] }));
    await flushMicrotasks(10);
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [
            write("speakername", name, { instant: false, time: 1_100 }),
            [UpdateElementMessage.type.request({ element: leaf, style: { color: "red" } } as any)],
            write("content", played(shown), { instant: false, time: 1_100 }),
          ],
          time: 1_100,
        }),
      );
      await time.at(1_199);
      expect(time.changedAt()).toBeUndefined();
      expect(dialogue()).toBe(line);

      await time.at(1_200);
      expect(time.changedAt()).toBe(1_200);
      expect(time.firstReveal()).toBe(1_200);
      expect(dialogue()).toBe(line);
      expect(Array.from(nameLeaf.childNodes)).toEqual(nameLetters);
    } finally {
      time.restore();
    }
  });

  test("an identical text write with no clear, after a structural change in its target, is written again and commits at its first letter", async () => {
    const { h, dialogue } = await showing();
    const { leaf, shown } = ids(h);
    const line = dialogue();
    h.ui.onReceiveNotification(batch({ text: [write("content", played(shown))] }));
    await flushMicrotasks(10);
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [
            [UpdateElementMessage.type.request({ element: leaf, content: { text: "" } } as any)],
            [
              WriteTextMessage.type.request({
                target: "content",
                instructions: played(shown) as any,
                instant: false,
                time: 1_100,
              }),
            ],
          ],
          time: 1_100,
        }),
      );
      await time.at(1_199);
      expect(time.changedAt()).toBeUndefined();

      await time.at(1_200);
      expect(time.changedAt()).toBe(1_200);
      expect(time.firstReveal()).toBe(1_200);
      expect(dialogue()).toBe(line);
    } finally {
      time.restore();
    }
  });

  test("an identical picture with no clear, after its target gains a mask, is painted in it", async () => {
    const { h } = await showing();
    apply(
      h,
      CreateElementMessage.type.request({ parent: null, element: "probe-portrait", type: "div", name: "probe_portrait", breakpoints }),
      CreateElementMessage.type.request({ parent: "probe-portrait", element: "probe-portrait-image", type: "span", name: "image", breakpoints }),
    );
    const picture = () =>
      WriteImageMessage.type.request({
        target: "probe_portrait",
        instructions: [
          {
            control: "show",
            content: { background: 'url("a.png")', imageNames: "a", src: "a.png", srcs: ["a.png"] },
          },
        ],
        instant: true,
      } as any);
    h.ui.onReceiveNotification(batch({ image: [picture()] }));
    await flushMicrotasks(10);
    expect(h.overlay.querySelector(".probe_portrait > .image")?.children.length).toBe(1);

    apply(h, CreateElementMessage.type.request({ parent: "probe-portrait", element: "probe-portrait-mask", type: "span", name: "mask", breakpoints }));
    h.ui.onReceiveNotification(batch({ image: [picture()] }));
    await flushMicrotasks(10);

    expect(h.overlay.querySelector(".probe_portrait > .mask")?.children.length).toBeGreaterThan(0);
  });
});

describe("round 5 of PR #1865", () => {
  test("a target the beat makes is followed through its writes: an identical write is a no-op there too", async () => {
    const { h } = await showing();
    const text = (instructions: { text: string }[]) =>
      WriteTextMessage.type.request({
        target: "probe_made",
        instructions: instructions as any,
        instant: true,
        elements: ["probe-made"],
      } as any);
    h.ui.onReceiveNotification(
      batch({
        text: [
          [
            CreateElementMessage.type.request({ parent: null, element: "probe-made", type: "div", name: "probe_made", breakpoints }),
            CreateElementMessage.type.request({ parent: "probe-made", element: "probe-made-text", type: "span", name: "text", breakpoints }),
          ],
          [text([{ text: "A" }]), text([{ text: "A" }])],
        ],
      }),
    );
    await flushMicrotasks(10);

    expect(texts(h, ".probe_made > .text")).toEqual(["A"]);
  });

  test("a played beat's batch waiting for its commit never goes up once its application is torn down", async () => {
    const { h, dialogue } = await showing();
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [write("content", [{ text: "N", after: 0.1 }], { instant: false, time: 1_100 })],
          time: 1_100,
        }),
      );
      await time.at(1_010);
      h.ui.onDispose();

      await time.at(1_300);
      expect(dialogue()).toBe("Do you understand?");
      expect(time.changedAt()).toBeUndefined();
      expect((h.overlay as any).__sdBatch).toBeUndefined();
    } finally {
      time.restore();
    }
  });

  test("an animation a batch waiting for its commit carries is answered with the disconnect error when STOP calls the batch off (#1219)", async () => {
    const { h } = await showing();
    const exit = AnimateElementsMessage.type.request({
      effects: [{ element: (h.overlay.querySelector(":is(.content[data-kind=dialogue], .dialogue > .content)") as any).__sdId, animations: [] }],
    });
    const answered = h.game.connection.expect(exit);
    const time = controlTime(h);
    try {
      h.ui.onReceiveNotification(
        batch({
          text: [write("content", [{ text: "N", after: 0.1 }], { instant: false, time: 1_100 })],
          image: [exit],
          time: 1_100,
        }),
      );
      await time.at(1_010);
      expect((h.overlay as any).__sdBatch).toBeDefined();
      h.router.disconnect();
      h.ui.onDispose();

      await time.at(1_300);
      expect(await outcome(answered)).toMatchObject({ error: { code: DISCONNECTED } });
    } finally {
      time.restore();
    }
  });
});

const NAMED = `replace layout main {
  talkbox {
    speakername {
      text "Name:"
    }
    content #kind=dialogue #clear {
      text
    }
  }
}

${SOURCE}`;

const NAMED_LINE = NAMED.split("\n").findIndex((l) => l.includes("Do you understand?"));

describe("a layout's own text in a written target is a placeholder a write replaces (#1813)", () => {
  const nameText = (h: { overlay: HTMLElement }) =>
    h.overlay.querySelector(".speakername > .text")?.textContent;

  for (const connect of [false, true]) {
    test(`a standing name the first write replaced is the same on the next played beat, which commits at its dialogue's first letter${connect ? ", after PLAY's connect" : ""}`, async () => {
      const { h, dialogue } = await showing(NAMED, NAMED_LINE);
      const name = h.overlay.querySelector(".speakername") as any;
      const shownName = JSON.parse(name.__sdTxt);
      if (connect) {
        h.ui.onReceiveNotification(BeginReconcileMessage.type.notification({}) as any);
      }
      const time = controlTime(h);
      try {
        h.ui.onReceiveNotification(
          batch({
            text: [
              [
                WriteTextMessage.type.request({
                  target: "speakername",
                  instructions: shownName,
                  instant: false,
                  time: 1_100,
                }),
              ],
              write("content", [{ text: "S", after: 0.1 }], { instant: false, time: 1_100 }),
            ],
            time: 1_100,
          }),
        );
        await time.at(1_150);
        expect(dialogue()).toBe("Do you understand?");
        expect(time.changedAt()).toBeUndefined();

        await time.at(1_200);
        expect(dialogue()).toBe("S");
        expect(nameText(h)).toBe("HERO");
      } finally {
        time.restore();
      }
    });
  }

  test("a clear after the first write leaves the target empty, not the placeholder back", async () => {
    const { h } = await showing(NAMED, NAMED_LINE);
    expect(nameText(h)).toBe("HERO");
    h.ui.onReceiveNotification(
      batch({
        text: [
          [WriteTextMessage.type.request({ target: "speakername", instructions: [], instant: true })],
        ],
      }),
    );
    await flushMicrotasks(10);
    expect(nameText(h)).toBe("");
  });
});
