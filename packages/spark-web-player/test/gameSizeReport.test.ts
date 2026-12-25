import { afterEach, expect, it, vi } from "vitest";
import { GamePlayerController, setWorkspace } from "../src/GamePlayerController";
import { MessageProtocol, sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { GameResizedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameResizedMessage";
import { GameAspectRatioLockedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameAspectRatioLockedMessage";
import { ResizeGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/ResizeGameMessage";

const observers: { targets: Set<Element>; notify: () => void }[] = [];

afterEach(() => {
  observers.length = 0;
  vi.unstubAllGlobals();
  setWorkspace(undefined as any);
});

const sized = (element: HTMLElement, size: () => { width: number; height: number }) => {
  element.getBoundingClientRect = () => {
    const { width, height } = size();
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height, toJSON() {} } as DOMRect;
  };
  Object.defineProperty(element, "clientWidth", { get: () => size().width });
  Object.defineProperty(element, "clientHeight", { get: () => size().height });
  Object.defineProperty(element, "offsetWidth", { get: () => size().width });
  Object.defineProperty(element, "offsetHeight", { get: () => size().height });
};

const mount = (options?: { resizable?: boolean }) => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      targets = new Set<Element>();
      constructor(callback: () => void) {
        observers.push({ targets: this.targets, notify: callback });
      }
      observe(target: Element) {
        this.targets.add(target);
      }
      disconnect() {
        this.targets.clear();
      }
    },
  );
  setWorkspace({ gameLink: { detach() {} }, programHeld: async () => {} } as any);
  const host = document.createElement("div");
  const viewport = document.createElement("div");
  const game = document.createElement("div");
  const toolbar = document.createElement("div");
  viewport.append(game, toolbar);
  host.append(viewport);
  document.body.append(host);
  const pane = { width: 800, height: 628 };
  sized(viewport, () => pane);
  sized(toolbar, () => ({ width: pane.width, height: 28 }));
  sized(game, () => {
    const scale = Number(/scale\(([^)]+)\)/.exec(game.style.transform)?.[1] ?? 1);
    return {
      width: (parseFloat(game.style.width) || pane.width) * scale,
      height: (parseFloat(game.style.height) || pane.height - 28) * scale,
    };
  });
  const reports: GameResizedMessage.Notification["params"][] = [];
  host.addEventListener(MessageProtocol.event, (event) => {
    const message = (event as CustomEvent).detail;
    if (GameResizedMessage.type.isNotification(message)) {
      reports.push(message.params);
    }
  });
  const controller = new GamePlayerController(host, { viewport, game, toolbar } as any, options);
  controller.setup();
  const resize = (...changed: Element[]) =>
    observers
      .filter(({ targets }) => changed.some((element) => targets.has(element)))
      .forEach(({ notify }) => notify());
  toolbar.setPointerCapture = () => {};
  toolbar.releasePointerCapture = () => {};
  return { host, viewport, game, toolbar, pane, reports, controller, resize };
};

it("reports the rendered size and the ratio in effect after every resize", () => {
  const { host, viewport, game, pane, reports, controller, resize } = mount();
  try {
    reports.length = 0;
    pane.width = 960;
    pane.height = 568;
    resize(viewport, game);
    expect(reports.at(-1)).toEqual({ width: 960, height: 540, aspectRatio: "16:9", fit: "auto" });
    pane.width = 700;
    resize(viewport, game);
    expect(reports.at(-1)).toEqual({ width: 700, height: 540, aspectRatio: null, fit: "auto" });
  } finally {
    controller.dispose();
    host.remove();
  }
});

it("fits the game to a requested aspect ratio and reports the fitted size", async () => {
  const { host, viewport, game, pane, reports, controller, resize } = mount();
  try {
    const request = ResizeGameMessage.type.request({ aspectRatio: "9:16" });
    const answered = new Promise<void>((resolve) => {
      host.addEventListener(MessageProtocol.event, (event) => {
        if (ResizeGameMessage.type.isResponse((event as CustomEvent).detail, request.id)) {
          resolve();
        }
      });
    });
    sendProtocolMessage(request);
    await answered;
    const report = reports.at(-1)!;
    expect(report).toMatchObject({ aspectRatio: "9:16", fit: "ratio" });
    expect(report.height).toBe(600);
    expect(report.width).toBeCloseTo((600 * 9) / 16, 5);
    expect(game.getBoundingClientRect().height).toBe(600);

    pane.width = 600;
    pane.height = 428;
    resize(viewport);
    expect(reports.at(-1)).toEqual({ width: 225, height: 400, aspectRatio: "9:16", fit: "ratio" });
    expect(game.getBoundingClientRect()).toMatchObject({ width: 225, height: 400 });
    pane.width = 800;
    pane.height = 628;
    resize(viewport);
    expect(reports.at(-1)).toMatchObject({ width: 337.5, height: 600, fit: "ratio" });

    const auto = ResizeGameMessage.type.request({ aspectRatio: "auto" });
    sendProtocolMessage(auto);
    await new Promise((resolve) => setTimeout(resolve));
    expect(reports.at(-1)).toEqual({ width: 800, height: 600, aspectRatio: "4:3", fit: "auto" });
  } finally {
    controller.dispose();
    host.remove();
  }
});

it("sizes a short letterbox directly without scaling #game and reports the letterbox", async () => {
  const { host, viewport, game, pane, reports, controller, resize } = mount();
  try {
    pane.width = 600;
    pane.height = 232;
    const request = ResizeGameMessage.type.request({ aspectRatio: "16:9" });
    const answered = new Promise<void>((resolve) => {
      host.addEventListener(MessageProtocol.event, (event) => {
        if (ResizeGameMessage.type.isResponse((event as CustomEvent).detail, request.id)) {
          resolve();
        }
      });
    });
    sendProtocolMessage(request);
    await answered;
    expect(parseFloat(game.style.width)).toBeCloseTo((204 * 16) / 9, 5);
    expect(game.style.height).toBe("204px");
    expect(game.style.transform).toBe("");
    expect(game.style.transformOrigin).toBe("");
    expect(game.style.marginRight).toBe("");
    expect(game.style.marginBottom).toBe("");
    const short = reports.at(-1)!;
    expect(short).toMatchObject({ aspectRatio: "16:9", fit: "ratio" });
    expect(short.width).toBeCloseTo((204 * 16) / 9, 5);
    expect(short.height).toBeCloseTo(204, 5);

    pane.width = 1400;
    pane.height = 928;
    resize(viewport);
    expect(game.style.transform).toBe("");
    expect(game.style.marginRight).toBe("");
    expect(game.style.marginBottom).toBe("");
    expect(game.style.height).toBe(`${(1400 * 9) / 16}px`);
    expect(reports.at(-1)).toEqual({ width: 1400, height: 787.5, aspectRatio: "16:9", fit: "ratio" });

    const auto = ResizeGameMessage.type.request({ aspectRatio: "auto" });
    sendProtocolMessage(auto);
    await new Promise((resolve) => setTimeout(resolve));
    expect(game.style.transform).toBe("");
    expect(game.style.width).toBe("");
  } finally {
    controller.dispose();
    host.remove();
  }
});

it("snaps a drag that starts from a ratio fit against the width the game takes once it leaves the fit", async () => {
  const { host, toolbar, reports, controller } = mount();
  try {
    const request = ResizeGameMessage.type.request({ aspectRatio: "9:16" });
    const answered = new Promise<void>((resolve) => {
      host.addEventListener(MessageProtocol.event, (event) => {
        if (ResizeGameMessage.type.isResponse((event as CustomEvent).detail, request.id)) {
          resolve();
        }
      });
    });
    sendProtocolMessage(request);
    await answered;
    expect(reports.at(-1)).toMatchObject({ width: 337.5, height: 600, fit: "ratio" });
    vi.stubGlobal(
      "AudioContext",
      class {
        state = "running";
        resume() {
          return Promise.resolve();
        }
      },
    );
    const drag = (type: string, clientY: number) =>
      toolbar.dispatchEvent(new MouseEvent(type, { clientY, bubbles: true }));
    drag("pointerdown", 600);
    drag("pointermove", 340);
    drag("pointerup", 340);
    expect(reports.at(-1)).toEqual({ width: 800, height: 343, aspectRatio: "21:9", fit: "height" });
  } finally {
    controller.dispose();
    host.remove();
  }
});

it("leaves the game's size alone when the toolbar is dragged in a host that owns the display", async () => {
  const { host, toolbar, reports, controller } = mount({ resizable: false });
  try {
    const request = ResizeGameMessage.type.request({ aspectRatio: "9:16" });
    const answered = new Promise<void>((resolve) => {
      host.addEventListener(MessageProtocol.event, (event) => {
        if (ResizeGameMessage.type.isResponse((event as CustomEvent).detail, request.id)) {
          resolve();
        }
      });
    });
    sendProtocolMessage(request);
    await answered;
    const fitted = reports.at(-1);
    expect(fitted).toMatchObject({ width: 337.5, height: 600, fit: "ratio" });
    vi.stubGlobal(
      "AudioContext",
      class {
        state = "running";
        resume() {
          return Promise.resolve();
        }
      },
    );
    const drag = (type: string, clientY: number) =>
      toolbar.dispatchEvent(new MouseEvent(type, { clientY, bubbles: true }));
    drag("pointerdown", 600);
    drag("pointermove", 340);
    drag("pointerup", 340);
    expect(reports.at(-1)).toEqual(fitted);
  } finally {
    controller.dispose();
    host.remove();
  }
});

const stubAudio = () =>
  vi.stubGlobal(
    "AudioContext",
    class {
      state = "running";
      resume() {
        return Promise.resolve();
      }
    },
  );

const lock = async (host: HTMLElement, aspectRatio: "auto" | "16:9" | "9:16") => {
  const request = ResizeGameMessage.type.request({ aspectRatio });
  const answered = new Promise<void>((resolve) => {
    host.addEventListener(MessageProtocol.event, (event) => {
      if (ResizeGameMessage.type.isResponse((event as CustomEvent).detail, request.id)) {
        resolve();
      }
    });
  });
  sendProtocolMessage(request);
  await answered;
};

const presser =
  (toolbar: HTMLElement) => (type: string, clientX: number, clientY: number) =>
    toolbar.dispatchEvent(new MouseEvent(type, { clientX, clientY, bubbles: true }));

it.each(["16:9", "9:16"] as const)(
  "keeps a %s lock through a press on the bar that only moves sideways",
  async (aspectRatio) => {
    const { host, viewport, toolbar, pane, reports, controller, resize } = mount();
    try {
      stubAudio();
      await lock(host, aspectRatio);
      const locked = reports.at(-1);
      const press = presser(toolbar);
      press("pointerdown", 100, 460);
      press("pointermove", 103, 460);
      press("pointerup", 103, 460);
      expect(reports.at(-1)).toEqual(locked);
      pane.width = 1000;
      resize(viewport);
      expect(reports.at(-1)).toMatchObject({ aspectRatio, fit: "ratio" });
    } finally {
      controller.dispose();
      host.remove();
    }
  },
);

const lockChanges = (host: HTMLElement) => {
  const changes: (string | null)[] = [];
  host.addEventListener(MessageProtocol.event, (event) => {
    const message = (event as CustomEvent).detail;
    if (GameAspectRatioLockedMessage.type.isNotification(message)) {
      changes.push(message.params.aspectRatio);
    }
  });
  return changes;
};

it("releases a lock once for a vertical drag and tells the host", async () => {
  const { host, toolbar, reports, controller } = mount();
  try {
    stubAudio();
    await lock(host, "16:9");
    const changes = lockChanges(host);
    const press = presser(toolbar);
    press("pointerdown", 100, 460);
    press("pointermove", 100, 460);
    expect(changes).toEqual([]);
    press("pointermove", 100, 400);
    press("pointermove", 100, 360);
    press("pointerup", 100, 360);
    expect(changes).toEqual([null]);
    expect(reports.at(-1)).toMatchObject({ width: 800, height: 343, fit: "height" });
    press("pointerdown", 100, 360);
    press("pointerup", 100, 360);
    expect(changes).toEqual([null]);
  } finally {
    controller.dispose();
    host.remove();
  }
});

it("tells the host of no lock change for a drag while the host holds the lock off", async () => {
  const { host, toolbar, reports, controller } = mount();
  try {
    stubAudio();
    await lock(host, "16:9");
    await lock(host, "auto");
    const changes = lockChanges(host);
    const press = presser(toolbar);
    press("pointerdown", 100, 600);
    press("pointermove", 100, 343);
    press("pointerup", 100, 343);
    expect(reports.at(-1)).toMatchObject({ height: 343, fit: "height" });
    expect(changes).toEqual([]);
  } finally {
    controller.dispose();
    host.remove();
  }
});

it("locks the game to a ratio chosen on the bar and tells the host and the bar", () => {
  const { host, viewport, pane, reports, controller, resize } = mount();
  try {
    const changes = lockChanges(host);
    let shown: string | null | undefined;
    controller.subscribeBar((_, view) => (shown = view.aspectRatioLock));
    controller.chooseAspectRatio("16:9");
    expect(reports.at(-1)).toMatchObject({ width: 800, height: 450, fit: "ratio" });
    expect(shown).toBe("16:9");
    pane.width = 640;
    resize(viewport);
    expect(reports.at(-1)).toMatchObject({ width: 640, height: 360, fit: "ratio" });
    controller.chooseAspectRatio("auto");
    expect(reports.at(-1)).toMatchObject({ width: 640, height: 600, fit: "auto" });
    expect(shown).toBeNull();
    expect(changes).toEqual(["16:9", null]);
  } finally {
    controller.dispose();
    host.remove();
  }
});

it("shows a host's ratio on the bar without reporting it back as a choice", async () => {
  const { host, controller } = mount();
  try {
    const changes = lockChanges(host);
    let shown: string | null | undefined;
    controller.subscribeBar((_, view) => (shown = view.aspectRatioLock));
    await lock(host, "9:16");
    expect(shown).toBe("9:16");
    expect(changes).toEqual([]);
  } finally {
    controller.dispose();
    host.remove();
  }
});
