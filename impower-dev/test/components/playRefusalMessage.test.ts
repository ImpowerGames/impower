import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startSceneDiagnostics } from "@impower/sparkdown/src/compiler/validators";

const env = vi.hoisted(() => ({
  revealDocument: undefined as unknown as ReturnType<typeof import("vitest").vi.fn>,
  revealPlayRefusal: undefined as unknown as () => Promise<void>,
}));

vi.mock("../../src/modules/spark-editor/components/preview-game/PreviewGame", () => ({
  default: () => h("div", { "data-stage": "game" }),
}));
vi.mock(
  "../../src/modules/spark-editor/components/preview-screenplay/PreviewScreenplay",
  () => ({ default: () => h("div", { "data-stage": "screenplay" }) }),
);
vi.mock(
  "../../src/modules/spark-editor/components/preview-top-bar/PreviewTopBar",
  () => ({ default: () => h("div", { "data-top-bar": "" }) }),
);
vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: {
    window: {
      getActiveEditorForPane: () => ({ uri: MAIN }),
      revealDocument: (...args: unknown[]) => env.revealDocument(...args),
      revealPlayRefusal: () => env.revealPlayRefusal(),
    },
  },
}));

const MAIN = "file://local/main.sd";

let phone = false;

beforeAll(() => {
  window.matchMedia = (query: string) =>
    ({
      get matches() {
        return query.includes("min-width") && !phone;
      },
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  HTMLElement.prototype.setPointerCapture ??= () => {};
  HTMLElement.prototype.releasePointerCapture ??= () => {};
});

const { default: workspaceSettings } = await import(
  "../../src/modules/spark-editor/workspace/settings/WorkspaceSettings"
);
const { default: Preview } = await import(
  "../../src/modules/spark-editor/components/preview/Preview"
);
const { default: StoryPreview } = await import(
  "../../src/modules/spark-editor/components/preview-strip/StoryPreview"
);
const { default: workspace } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceStore"
);
const { default: problems } = await import(
  "../../src/modules/spark-editor/workspace/problems/ProblemsStore"
);
const { default: WorkspaceWindow } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceWindow"
);

const realWindow = {
  get store() {
    return workspace.current;
  },
  _workspace: {
    fs: {
      getFileUri: (projectId: string, filename: string) =>
        `file://${projectId}/${filename}`,
    },
  },
};

const NO_START_SCENE = startSceneDiagnostics["no-start-scene"].text.replaceAll("`", "");
const MESSAGE = `Can't play: ${NO_START_SCENE}`;

let host: HTMLDivElement | undefined;
let before: typeof workspace.current;

const setGame = (game: Record<string, unknown>) =>
  act(() => {
    workspace.current = {
      ...workspace.current,
      project: { ...workspace.current.project, id: "local" },
      preview: {
        ...workspace.current.preview,
        modes: { ...workspace.current.preview.modes, game: game as never },
      },
    };
  });

const reportProblemOn = (line: number) =>
  act(() => {
    problems.diagnostics.value = {
      [MAIN]: [
        {
          range: { start: { line, character: 0 }, end: { line, character: 5 } },
          message: { kind: "markdown", value: startSceneDiagnostics["no-start-scene"].text } as never,
          severity: 1,
        },
      ],
    };
  });

const mount = async (component: typeof Preview | typeof StoryPreview) => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(808);
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(component, {}), host!));
};

const paneMessage = () =>
  document.querySelector<HTMLButtonElement>('[data-preview-statuses] [data-status="refusal"]');

const stripMessage = () =>
  document.querySelector<HTMLButtonElement>(
    '[data-preview-strip] [data-preview-strip-status="refusal"]',
  );

const revealedAt = () =>
  env.revealDocument.mock.calls.map(([uri, range]) => [
    uri,
    (range as { start: { line: number } }).start.line,
  ]);

beforeEach(() => {
  before = workspace.current;
  env.revealDocument = vi.fn();
  env.revealPlayRefusal = () =>
    WorkspaceWindow.prototype.revealPlayRefusal.call(realWindow as never);
  workspaceSettings.setPreference("previewMode", "game");
  problems.diagnostics.value = {};
});

afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = undefined;
  }
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  workspace.current = before;
  problems.diagnostics.value = {};
  phone = false;
});

describe("Play refused because the story has no scene named start", () => {
  it("writes the reason in the preview, not only in a tooltip, and its press opens the entry script at the problem's line", async () => {
    await mount(Preview);
    await setGame({ playRefusal: NO_START_SCENE });
    await reportProblemOn(0);
    const message = paneMessage();
    expect(message).not.toBeNull();
    expect(message!.textContent).toBe(`${MESSAGE} Go to Main, line 1`);
    expect(message!.hasAttribute("title")).toBe(false);
    await act(async () => message!.click());
    await vi.waitFor(() => expect(revealedAt()).toEqual([[MAIN, 0]]));
  });

  it("writes the reason on the phone strip, and its press opens the entry script at the problem's line", async () => {
    phone = true;
    await mount(StoryPreview);
    await setGame({ playRefusal: NO_START_SCENE });
    await reportProblemOn(0);
    const status = stripMessage();
    expect(status).not.toBeNull();
    expect(status!.textContent).toBe(MESSAGE);
    expect(status!.getAttribute("aria-label")).toBe(`${MESSAGE} Go to Main, line 1`);
    await act(async () => status!.click());
    await vi.waitFor(() => expect(revealedAt()).toEqual([[MAIN, 0]]));
  });

  it("links to the line that carries the error, whose text marks its script as code", async () => {
    await mount(Preview);
    await setGame({ playRefusal: NO_START_SCENE });
    await reportProblemOn(2);
    const message = paneMessage();
    expect(message!.textContent).toBe(`${MESSAGE} Go to Main, line 3`);
    await act(async () => message!.click());
    await vi.waitFor(() => expect(revealedAt()).toEqual([[MAIN, 2]]));
  });

  it("opens the entry script's first line when the problem has not reached the Problems list yet", async () => {
    await mount(Preview);
    await setGame({ playRefusal: NO_START_SCENE });
    const message = paneMessage();
    expect(message!.textContent).toBe(`${MESSAGE} Go to Main, line 1`);
    await act(async () => message!.click());
    await vi.waitFor(() => expect(revealedAt()).toEqual([[MAIN, 0]]));
  });

  it("drops the message from the preview and the strip once a start scene compiles", async () => {
    await mount(Preview);
    await setGame({ playRefusal: NO_START_SCENE });
    expect(paneMessage()).not.toBeNull();
    await setGame({});
    expect(paneMessage()).toBeNull();
    await act(async () => render(null, host!));
    phone = true;
    await act(async () => render(h(StoryPreview, {}), host!));
    await setGame({ playRefusal: NO_START_SCENE });
    expect(stripMessage()).not.toBeNull();
    await setGame({});
    expect(stripMessage()).toBeNull();
  });
});
