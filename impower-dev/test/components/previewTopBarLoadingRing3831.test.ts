import { MessageProtocol, sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { RestartGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/RestartGameMessage";
import { StartGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/StartGameMessage";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ window: undefined as unknown }));
vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: {
    fs: {
      getFileUri: (projectId: string, filename: string) =>
        `file://${projectId}/${filename}`,
      getFilename: (uri: string) => uri.split("/").slice(-1).join(""),
    },
    get window() {
      return current.window;
    },
  },
}));

window.matchMedia = (query: string) =>
  ({
    matches: query.includes("min-width"),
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

const { Workspace } = await import("../../src/modules/spark-editor/workspace/Workspace");
const { default: workspace } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceStore"
);
const { default: WorkspaceWindow, LAUNCH_LIMIT_MS } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceWindow"
);
const { default: PreviewTopBar } = await import(
  "../../src/modules/spark-editor/components/preview-top-bar/PreviewTopBar"
);
const { announcement } = await import(
  "../../../packages/impower-ui/src/hooks/useAnnouncer"
);

const initial = structuredClone(workspace.current);
let win: InstanceType<typeof WorkspaceWindow>;
let host: HTMLDivElement;
let start: StartGameMessage.Request | undefined;
let restarts = 0;

const hear = (e: Event) => {
  const message = (e as CustomEvent).detail;
  if (StartGameMessage.type.isRequest(message)) {
    start = message;
  }
  if (RestartGameMessage.type.isRequest(message)) {
    restarts += 1;
  }
};

beforeEach(async () => {
  vi.useFakeTimers();
  workspace.current = structuredClone(initial);
  announcement.value = "";
  start = undefined;
  restarts = 0;
  window.addEventListener(MessageProtocol.event, hear);
  win = new WorkspaceWindow(Workspace);
  current.window = win;
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(PreviewTopBar, {}), host));
});

afterEach(() => {
  render(null, host);
  host.remove();
  win.dispose();
  window.removeEventListener(MessageProtocol.event, hear);
  vi.useRealTimers();
});

const button = () =>
  host.querySelector<HTMLButtonElement>(
    '[aria-label="Play From Here"], [aria-label="Stop"]',
  )!;
const playAgain = () =>
  host.querySelector<HTMLButtonElement>('[aria-label="Play Again"]');
const ring = () => host.querySelector<SVGElement>("[data-loading-ring]");
const read = () => ({
  name: button().getAttribute("aria-label"),
  disabled: button().getAttribute("aria-disabled"),
  ring: ring() !== null,
});
const spoken = () => announcement.value.trim();
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const reply = (success: boolean) =>
  act(() =>
    void sendProtocolMessage(
      success
        ? StartGameMessage.type.response(start!.id, { success })
        : StartGameMessage.type.error(start!.id, { code: 1, message: "no" }),
    ),
  );
const player = (picture: "play" | "preview" | null) =>
  act(() => win.syncAwaitedPicture(picture));
const connect = () => act(() => win.connectPlayer());
const press = () => act(() => win.toggleGameRunning());

const STOPPABLE = { name: "Stop", disabled: null, ring: true };
const RUNNING = { name: "Stop", disabled: null, ring: false };
const RETURNING = { name: "Play From Here", disabled: null, ring: true };
const IDLE = { name: "Play From Here", disabled: null, ring: false };

describe("the ring around the preview's Play button", () => {
  it("delays and fades by CSS alone, hidden from screen readers, and turns only where motion is allowed", async () => {
    await connect();
    expect(read()).toEqual(IDLE);
    await press();
    expect(ring()!.getAttribute("aria-hidden")).toBe("true");
    const animations = [...ring()!.classList].filter((name) => name.includes("animate-"));
    expect(animations).toEqual([
      "motion-safe:animate-[fade-in_150ms_300ms_linear_both,loading-turn_1s_linear_infinite]",
      "motion-reduce:animate-[fade-in_150ms_300ms_linear_both]",
    ]);
    expect(ring()!.classList).toContain("pointer-events-none");
    expect(ring()!.classList).toContain("absolute");
  });

  it("goes with a quick start, which says nothing", async () => {
    await connect();
    await press();
    await player("play");
    await wait(200);
    await reply(true);
    await player(null);
    expect(read()).toEqual(RUNNING);
    await wait(1000);
    expect(spoken()).toBe("");
  });

  it("stays one element from the press until the game's first line, past the answered start", async () => {
    await connect();
    await press();
    expect(read()).toEqual(STOPPABLE);
    const drawn = ring();
    await player("play");
    await wait(299);
    expect(spoken()).toBe("");
    await wait(1);
    expect(spoken()).toBe("Starting the game…");
    await reply(true);
    expect(spoken()).toBe("The game has started.");
    expect(read()).toEqual(STOPPABLE);
    expect(ring()).toBe(drawn);
    await player(null);
    expect(read()).toEqual(RUNNING);
  });

  it("keeps turning when a slow start is cancelled, until the preview is back", async () => {
    await connect();
    await press();
    const drawn = ring();
    await player("play");
    await wait(300);
    await press();
    expect(read()).toEqual(RETURNING);
    await player("preview");
    expect(ring()).toBe(drawn);
    await player(null);
    expect(read()).toEqual(IDLE);
    await wait(1000);
    expect(spoken()).toBe("Starting the game…");
  });

  it("goes when the start is refused", async () => {
    await connect();
    await press();
    await player("play");
    await wait(300);
    await player(null);
    await reply(false);
    expect(read()).toEqual(IDLE);
    expect(spoken()).toBe("Starting the game…");
  });

  it("turns through Stop, which says nothing", async () => {
    await connect();
    await press();
    await reply(true);
    await press();
    await player("preview");
    expect(read()).toEqual(RETURNING);
    await wait(1000);
    expect(spoken()).toBe("");
    await player(null);
    expect(read()).toEqual(IDLE);
  });

  it("turns through Play Again, with the button in full colour and pressable", async () => {
    await connect();
    await press();
    await reply(true);
    await act(() => win.syncGameEnded(true));
    expect(read()).toEqual(RUNNING);
    await act(() => win.replayGame());
    expect(restarts).toBe(1);
    expect(read()).toEqual(STOPPABLE);
    const drawn = ring();
    expect(playAgain()!.disabled).toBe(true);
    await player("play");
    await act(() => win.syncGameEnded(true));
    expect(playAgain()!.disabled).toBe(true);
    await act(() => win.replayGame());
    expect(restarts).toBe(1);
    await act(() => win.syncGameEnded(false));
    expect(read()).toEqual(STOPPABLE);
    expect(ring()).toBe(drawn);
    await player(null);
    expect(read()).toEqual(RUNNING);
  });

  it("goes when the player has not answered Play Again by the launch limit, and Play Again can be pressed", async () => {
    await connect();
    await press();
    await reply(true);
    await act(() => win.syncGameEnded(true));
    await wait(1000);
    const timers = vi.getTimerCount();
    await act(() => win.replayGame());
    await wait(LAUNCH_LIMIT_MS - 1);
    expect(read()).toEqual(STOPPABLE);
    await wait(1);
    expect(read()).toEqual(RUNNING);
    expect(playAgain()!.disabled).toBe(false);
    await act(() => win.replayGame());
    expect(restarts).toBe(2);
    await act(() => win.syncGameEnded(false));
    await wait(1000);
    expect(vi.getTimerCount()).toBe(timers);
  });

  it("goes when the player is lost while the preview is on its way", async () => {
    await connect();
    await press();
    await reply(true);
    await press();
    await player("preview");
    await act(() => win.disconnectPlayer());
    expect(read()).toEqual(IDLE);
  });

  it("goes when the player has not answered by the launch limit", async () => {
    await connect();
    await press();
    await player("play");
    await wait(LAUNCH_LIMIT_MS - 1);
    expect(read()).toEqual(STOPPABLE);
    await wait(1);
    expect(read()).toEqual(IDLE);
  });
});
