import type { PreviewSettings } from "@impower/spark-editor-protocol/src/protocols/preview/PreviewSettingsMessages";
import type { GameResizedParams } from "@impower/spark-engine/src/game/core/classes/messages/GameResizedMessage";
import type { GameAspectRatio } from "@impower/spark-engine/src/game/core/classes/messages/ResizeGameMessage";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PlayerBar from "../../../src/components/PlayerBar/PlayerBar";
import { initialPlayerBarState } from "../../../src/components/PlayerBar/playerBarState";

const SETTINGS: PreviewSettings = {
  followsCursor: true,
  followsPlayed: true,
  autoPlayBeats: false,
  playAudio: false,
  playInspectorAudio: true,
  startingMode: "visualNovel",
  autoPlayHeldOff: false,
};

const FILLED: GameResizedParams = {
  width: 521,
  height: 771,
  aspectRatio: null,
  fit: "auto",
};
const LOCKED: GameResizedParams = {
  width: 521,
  height: 293.06,
  aspectRatio: "16:9",
  fit: "ratio",
};
const DRAGGED: GameResizedParams = { ...LOCKED, height: 293, fit: "height" };

let container: HTMLElement;
const onOpenMenu = vi.fn();
const onChooseAspectRatio = vi.fn();

const show = ({
  size = FILLED,
  lock = null,
  startingMode = "visualNovel",
  playing = false,
}: {
  size?: GameResizedParams;
  lock?: GameAspectRatio | null;
  startingMode?: PreviewSettings["startingMode"];
  playing?: boolean;
} = {}) =>
  act(() => {
    render(
      h(PlayerBar, {
        state: { ...initialPlayerBarState, size, playing },
        controls: { resize: true },
        previewSettings: { values: { ...SETTINGS, startingMode } },
        aspectRatioLock: lock,
        onOpenMenu,
        onChooseAspectRatio,
      }),
      container,
    );
  });

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  vi.clearAllMocks();
});

afterEach(() => {
  act(() => render(null, container));
  container.remove();
});

const button = () =>
  container.querySelector<HTMLButtonElement>(
    'button[aria-label^="Game aspect ratio:"]',
  )!;
const gear = () =>
  container.querySelector<HTMLButtonElement>(
    'button[aria-label="Preview settings"]',
  )!;
const menus = () =>
  [...container.querySelectorAll('[role="menu"]')].map((menu) =>
    menu.getAttribute("aria-label"),
  );
const rows = () => [
  ...container.querySelectorAll<HTMLElement>(
    '[role="group"][aria-label="Game aspect ratio"] [role="menuitemradio"]',
  ),
];
const marked = () =>
  rows()
    .filter((row) => row.getAttribute("aria-checked") === "true")
    .map((row) => row.textContent);
const click = (element: HTMLElement) => act(() => element.click());
const press = (key: string) =>
  act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
    );
  });

describe("the bar's aspect ratio button", () => {
  it.each([
    ["filling the pane", FILLED, null, "521 × 771", "Auto, 521×771", ["Autofill pane"]],
    ["locked", LOCKED, "16:9", "16:9521 × 293", "16:9, 521×293", ["16:9Landscape"]],
    ["dragged to a common ratio", DRAGGED, null, "(16:9)521 × 293", "Free height, 521×293", []],
    [
      "dragged to no common ratio",
      { ...DRAGGED, height: 300, aspectRatio: null },
      null,
      "521 × 300",
      "Free height, 521×300",
      [],
    ],
  ] as const)(
    "names and marks the fit of a game %s",
    (_, size, lock, text, name, checked) => {
      show({ size, lock });
      expect(button().textContent).toBe(text);
      expect(button().getAttribute("aria-label")).toBe(
        `Game aspect ratio: ${name} pixels`,
      );
      expect(button().title).toBe(button().getAttribute("aria-label"));
      click(button());
      expect(marked()).toEqual(checked);
    },
  );

  it("names the lock while the game's size matches another ratio", () => {
    show({ size: { ...LOCKED, height: 521, aspectRatio: "1:1" }, lock: "9:16" });
    expect(button().textContent).toBe("9:16521 × 521");
    click(button());
    expect(marked()).toEqual(["9:16Portrait"]);
  });

  it("is off with the reason as its tooltip in Interactive Fiction", () => {
    show();
    click(button());
    expect(menus()).toEqual(["Game aspect ratio"]);
    show({ startingMode: "interactiveFiction" });
    expect(menus()).toEqual([]);
    expect(button().getAttribute("aria-disabled")).toBe("true");
    expect(button().title).toBe(
      "The page fills the pane in Interactive Fiction",
    );
    click(button());
    expect(menus()).toEqual([]);
    show();
    expect(menus()).toEqual([]);
    expect(button().getAttribute("aria-disabled")).toBeNull();
  });
});

describe("the aspect ratio menu", () => {
  it.each([false, true])(
    "offers the six choices and reports the pressed one, with a game running %s",
    (playing) => {
      show({ playing });
      click(button());
      expect(rows().map((row) => row.textContent)).toEqual([
        "Autofill pane",
        "16:9Landscape",
        "4:3Landscape",
        "1:1Square",
        "3:4Portrait",
        "9:16Portrait",
      ]);
      click(rows()[5]!);
      expect(onChooseAspectRatio.mock.calls).toEqual([["9:16"]]);
      expect(menus()).toEqual([]);
      expect(document.activeElement).toBe(button());
    },
  );

  it("moves through its rows with the arrow keys and closes on Escape", () => {
    show();
    click(button());
    expect(document.activeElement).toBe(rows()[0]);
    press("ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    press("ArrowUp");
    press("ArrowUp");
    expect(document.activeElement).toBe(rows()[5]);
    press("Escape");
    expect(menus()).toEqual([]);
    expect(document.activeElement).toBe(button());
  });

  it("is open alone among the bar's menus", () => {
    show();
    click(gear());
    expect(menus()).toEqual(["Preview settings"]);
    click(button());
    expect(menus()).toEqual(["Game aspect ratio"]);
    expect(onOpenMenu).toHaveBeenCalledTimes(2);
    click(gear());
    expect(menus()).toEqual(["Preview settings"]);
    click(button());
    click(container.querySelector<HTMLElement>("#saves-button")!);
    expect(menus()).toEqual([]);
  });

  it("keeps a press on the button or a row from starting the bar's drag", () => {
    show();
    const dragged = vi.fn();
    container
      .querySelector("#toolbar")!
      .addEventListener("pointerdown", dragged);
    const down = (element: HTMLElement) =>
      act(() => {
        element.dispatchEvent(
          new (window.PointerEvent ?? MouseEvent)("pointerdown", {
            bubbles: true,
          }),
        );
      });
    down(button());
    click(button());
    down(rows()[1]!);
    expect(dragged).not.toHaveBeenCalled();
    expect(menus()).toEqual(["Game aspect ratio"]);
  });
});
