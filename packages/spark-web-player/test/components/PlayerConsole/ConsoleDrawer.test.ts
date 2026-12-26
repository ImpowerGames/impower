import { h, render } from "preact";
import { act } from "preact/test-utils";
import { GameEncounteredRuntimeErrorMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameEncounteredRuntimeError";
import { GamePrintedMessage } from "@impower/spark-engine/src/game/core/classes/messages/GamePrintedMessage";
import { GameToggledConsoleMessage } from "@impower/spark-engine/src/game/core/classes/messages/GameToggledConsoleMessage";
import { ErrorType } from "@impower/spark-engine/src/game/core/enums/ErrorType";
import { sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { DidChangeGameStateMessage } from "@impower/spark-editor-protocol/src/protocols/preview/GameStateMessage";
import { RuntimeDiagnosticsMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/RuntimeDiagnosticsMessage";
import { afterEach, expect, it, vi } from "vitest";
import SparkWebPlayer, { type SparkWebPlayerProps } from "../../../src/SparkWebPlayer";

vi.mock("../../../src/GamePlayerController", () => ({
  GamePlayerController: class {
    subscribeBar() {
      return () => {};
    }
    setup() {}
    dispose() {}
  },
  setWorkspace() {},
}));

let player: HTMLElement | undefined;

afterEach(() => {
  if (player) {
    render(null, player);
    player.remove();
    player = undefined;
  }
});

const mount = (props: SparkWebPlayerProps = { consoleDrawer: true }) => {
  const host = document.createElement("spark-web-player");
  player = host;
  document.body.append(host);
  act(() => {
    render(h(SparkWebPlayer, props), host);
  });
  const send = (message: any) => act(() => void sendProtocolMessage(message, host));
  const drawer = () => host.querySelector<HTMLElement>("#console-drawer");
  return {
    drawer,
    shown: () => drawer()?.hidden === false && drawer()!.querySelector(".swp-console") != null,
    rows: () =>
      [...host.querySelectorAll(".swp-console-entry")].map((row) => [
        row.getAttribute("data-severity"),
        row.querySelector(".swp-console-message")!.textContent,
        row.querySelector(".swp-console-location")?.textContent,
      ]),
    button: (label: string) =>
      [...host.querySelectorAll<HTMLButtonElement>(".swp-console-actions button")].find(
        (button) => button.textContent === label,
      )!,
    run: (run: number) => send(DidChangeGameStateMessage.type.notification({ run } as any)),
    diagnose: (message: string, line: number) =>
      send(
        RuntimeDiagnosticsMessage.type.notification({
          program: { uri: "file:///local/main.sd", scripts: {} },
          diagnostics: {
            "file:///local/main.sd": [
              {
                message,
                severity: 2,
                source: "runtime",
                range: { start: { line, character: 0 }, end: { line, character: 4 } },
              },
            ],
          },
        }),
      ),
    raise: (type: ErrorType, message: string, line: number, state = "running") =>
      send(
        GameEncounteredRuntimeErrorMessage.type.notification({
          type,
          message,
          location: {
            uri: "file:///local/main.sd",
            range: { start: { line, character: 0 }, end: { line, character: 4 } },
          },
          state,
        } as any),
      ),
    print: (message: string, line: number) =>
      send(
        GamePrintedMessage.type.notification({
          message,
          location: {
            uri: "file:///local/main.sd",
            range: { start: { line, character: 0 }, end: { line, character: 4 } },
          },
        }),
      ),
    toggle: (open: boolean) => send(GameToggledConsoleMessage.type.notification({ open })),
  };
};

it("stays hidden through errors and warnings, and opens with the run's entries when the game asks", () => {
  const p = mount();
  p.run(1);
  p.raise(ErrorType.Warning, "Gold is low", 3);
  p.raise(ErrorType.Error, "x is nil", 7);
  expect(p.drawer()?.hidden).toBe(true);
  expect(p.rows()).toEqual([]);

  p.toggle(true);
  expect(p.shown()).toBe(true);
  expect(p.rows()).toEqual([
    ["warning", "Gold is low", "local/main.sd:4"],
    ["error", "x is nil", "local/main.sd:8"],
  ]);
  expect(player!.querySelector(".swp-console-jump")).toBeNull();

  p.raise(ErrorType.Warning, "Gold is gone", 9);
  expect(p.rows()).toHaveLength(3);
});

it("lists what the script prints as notes, with what the route raised before them", () => {
  const p = mount();
  p.run(1);
  p.print("declared", 0);
  p.diagnose("On the route", 2);
  p.print("score: 42", 5);
  p.toggle(true);
  p.print("still counting", 6);
  expect(p.rows()).toEqual([
    ["warning", "On the route", "local/main.sd:3"],
    ["info", "declared", "local/main.sd:1"],
    ["info", "score: 42", "local/main.sd:6"],
    ["info", "still counting", "local/main.sd:7"],
  ]);
  p.run(2);
  p.toggle(true);
  expect(p.rows()).toEqual([]);
});

it("closes when the game asks and from its close button, and keeps its entries", () => {
  const p = mount();
  p.run(1);
  p.raise(ErrorType.Warning, "Gold is low", 3);
  p.toggle(true);
  p.toggle(false);
  expect(p.drawer()?.hidden).toBe(true);
  p.toggle(true);
  expect(p.rows()).toHaveLength(1);
  act(() => p.button("Close").click());
  expect(p.drawer()?.hidden).toBe(true);
  p.toggle(true);
  expect(p.rows()).toHaveLength(1);
});

it("starts each run hidden and empty, and lists nothing a preview raises", () => {
  const p = mount();
  p.run(1);
  p.raise(ErrorType.Warning, "Gold is low", 3);
  p.toggle(true);
  p.run(1);
  expect(p.shown()).toBe(true);
  p.run(2);
  expect(p.drawer()?.hidden).toBe(true);
  p.raise(ErrorType.Warning, "Previewed", 3, "previewing");
  p.toggle(true);
  expect(p.rows()).toEqual([]);
  expect(player!.querySelector(".swp-console-empty")!.textContent).toBe("No messages");
});

it("lists what the route to the run's first line raised, once, before what the run raises", () => {
  const p = mount();
  p.diagnose("Previewed", 1);
  p.run(1);
  p.diagnose("On the route", 2);
  p.raise(ErrorType.Warning, "Gold is low", 3);
  p.diagnose("Reported again", 2);
  p.toggle(true);
  expect(p.rows().map((row) => row[1])).toEqual(["On the route", "Gold is low"]);
});

it("keeps a key pressed in the drawer from the game, which hears keys on the window", () => {
  const p = mount();
  p.toggle(true);
  expect(p.shown()).toBe(true);
  const heard = vi.fn();
  window.addEventListener("keydown", heard);
  try {
    p.button("Close").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(heard).not.toHaveBeenCalled();
    player!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(heard).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener("keydown", heard);
  }
});

it("is mounted only where the host asks for it and does not draw the console itself", () => {
  expect(mount({}).drawer()).toBeNull();
  render(null, player!);
  player!.remove();
  expect(mount({ consoleDrawer: true, hostDisplay: true }).drawer()).toBeNull();
  render(null, player!);
  player!.remove();
  expect(mount({ consoleDrawer: true, toolbar: true }).drawer()).not.toBeNull();
});
