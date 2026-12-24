import UIManager from "../../../src/app/managers/UIManager";
import type { SetThemeParams } from "../../../../spark-engine/src/game/modules/ui/classes/messages/SetThemeMessage";

let id = 0;
const request = (method: string, params: unknown) => ({ jsonrpc: "2.0", id: `scale-${++id}`, method, params }) as never;

const STAGE = `<style>
body { margin: 0; }
spark-web-player { display: block; }
spark-web-player #game { position: relative; width: 640px; height: 360px; overflow: clip; }
spark-web-player #game-ui { position: absolute; inset: 0; container-type: size; container-name: screen; display: flex; flex-direction: column; }
</style><spark-web-player><div id="game"><div id="game-ui"></div></div></spark-web-player>`;

async function measureScaling(options: {
  width: number;
  height: number;
  theme: SetThemeParams;
  resizeTo?: { width: number; height: number };
  nextTheme?: SetThemeParams;
}) {
  document.body.innerHTML = STAGE;
  const game = document.getElementById("game") as HTMLElement;
  const overlay = document.getElementById("game-ui") as HTMLElement;
  game.style.width = `${options.width}px`;
  game.style.height = `${options.height}px`;
  const createManager = () => new UIManager({
    overlay,
    answer() {},
    emit() {},
    audioClock: { reading: { outputLatency: 0 }, toDocumentTime: (time: number) => time },
  } as never);
  const ui = createManager();
  await ui.onReceiveRequest(request("ui/theme", options.theme));
  await ui.onReceiveRequest(
    request("ui/create", {
      parent: null,
      element: "styles",
      type: "style",
      name: "styles",
      breakpoints: options.theme.breakpoints,
      content: {
        styles: {
          panel: {
            color: "rgb(10, 20, 30)",
            "@screen_size(sm)": {
              color: "rgb(200, 30, 40)",
            },
          },
        },
      },
    }),
  );
  await ui.onReceiveRequest(
    request("ui/create", {
      parent: null,
      element: "panel",
      type: "div",
      name: "panel",
      breakpoints: options.theme.breakpoints,
    }),
  );

  const read = () => {
    const panel = ui.getElement("panel") as HTMLElement;
    const rect = overlay.getBoundingClientRect();
    return {
      width: overlay.style.width,
      height: overlay.style.height,
      transform: overlay.style.transform,
      transformOrigin: overlay.style.transformOrigin,
      rect: { width: rect.width, height: rect.height },
      panelColor: getComputedStyle(panel).color,
      rootFontSize: document.documentElement.style.fontSize,
    };
  };

  const initial = read();
  let resized: ReturnType<typeof read> | null = null;
  if (options.resizeTo) {
    game.style.width = `${options.resizeTo.width}px`;
    game.style.height = `${options.resizeTo.height}px`;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    resized = read();
  }
  const readScale = () => ({
    width: overlay.style.width,
    height: overlay.style.height,
    transform: overlay.style.transform,
    transformOrigin: overlay.style.transformOrigin,
  });
  const beforeDispose = readScale();
  ui.onDispose();
  const afterDispose = readScale();
  let afterNext: ReturnType<typeof readScale> | null = null;
  if (options.nextTheme) {
    const next = createManager();
    await next.onReceiveRequest(request("ui/theme", options.nextTheme));
    afterNext = readScale();
    next.onDispose();
  }
  return { initial, resized, beforeDispose, afterDispose, afterNext };
}

async function measureBatchThemeContainer(options: {
  width: number;
  height: number;
  theme: SetThemeParams;
}) {
  document.body.innerHTML = STAGE;
  const game = document.getElementById("game") as HTMLElement;
  const overlay = document.getElementById("game-ui") as HTMLElement;
  game.style.width = `${options.width}px`;
  game.style.height = `${options.height}px`;
  const ui = new UIManager({
    overlay,
    answer() {},
    emit() {},
    audioClock: { reading: { outputLatency: 0 }, toDocumentTime: (time: number) => time },
  } as never);
  const page = (ui as any).batchPage(true);
  const batchOps = [
    request("ui/theme", options.theme),
    request("ui/create", {
      parent: null,
      element: "styles",
      type: "style",
      name: "styles",
      breakpoints: options.theme.breakpoints,
      content: {
        styles: {
          panel: {
            color: "rgb(10, 20, 30)",
            "@screen_size(sm)": {
              color: "rgb(200, 30, 40)",
            },
          },
        },
      },
    }),
    request("ui/create", {
      parent: null,
      element: "panel",
      type: "div",
      name: "panel",
      breakpoints: options.theme.breakpoints,
    }),
  ];
  for (const op of batchOps) {
    page.apply(op);
  }
  const root = page.cloneRoot() as HTMLElement;
  const probe = document.createElement("div");
  probe.setAttribute("style", "position:absolute;inset:0;visibility:hidden;pointer-events:none;overflow:hidden;");
  probe.appendChild(root);
  game.appendChild(probe);
  try {
    const twin = page.byId("panel") as HTMLElement;
    const result = {
      rootWidth: root.style.width,
      rootTransform: root.style.transform,
      panelColor: getComputedStyle(twin).color,
    };
    ui.onDispose();
    return result;
  } finally {
    probe.remove();
  }
}

(window as unknown as { uiScalingProbe: unknown }).uiScalingProbe = {
  measureScaling,
  measureBatchThemeContainer,
};
