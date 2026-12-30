import type { PreviewSettings } from "@impower/spark-editor-protocol/src/protocols/preview/PreviewSettingsMessages";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PlayerBar from "../../../src/components/PlayerBar/PlayerBar";
import { initialPlayerBarState } from "../../../src/components/PlayerBar/playerBarState";

const DEFAULTS: PreviewSettings = {
  followsCursor: true,
  followsPlayed: true,
  autoPlayBeats: false,
  playAudio: false,
  playInspectorAudio: true,
  startingMode: "visualNovel",
  autoPlayHeldOff: false,
};

const SWITCHES = [
  ["Game preview follows cursor", "followsCursor"],
  ["Game preview follows played choices and values", "followsPlayed"],
  ["Auto-play beats", "autoPlayBeats"],
  ["Play beat audio", "playAudio"],
  ["Play inspector audio", "playInspectorAudio"],
] as const;

let container: HTMLElement;
const onChange = vi.fn();
const onOpenSettings = vi.fn();
const onOpenMenu = vi.fn();

const show = ({
  values,
  playing = false,
}: { values?: Partial<PreviewSettings>; playing?: boolean } = {}) =>
  act(() => {
    render(
      h(PlayerBar, {
        state: { ...initialPlayerBarState, playing },
        controls: {},
        previewSettings: {
          values: { ...DEFAULTS, ...values },
          onChange,
          onOpenSettings,
        },
        onOpenMenu,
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

const findGear = () =>
  container.querySelector<HTMLButtonElement>(
    'button[aria-label="Preview settings"]',
  );
const gear = () => {
  const button = findGear();
  expect(button, "the Preview settings gear").not.toBeNull();
  return button!;
};
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const rows = () => [
  ...menu()!.querySelectorAll<HTMLElement>('[role^="menuitem"]'),
];
const row = (name: string) => rows().find((r) => r.textContent === name)!;
const click = (element: HTMLElement) => act(() => element.click());
const open = () => {
  click(gear());
  expect(menu()).not.toBeNull();
};
const press = (target: HTMLElement, key: string) => {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
};

describe("the bar's Preview settings gear", () => {
  it.each([false, true])(
    "is on the bar in place of the Audio button, with a game running %s",
    (playing) => {
      show({ playing });
      expect(gear().title).toBe("Preview settings");
      expect(gear().previousElementSibling?.id).toBe("saves-button");
      expect(container.textContent).not.toContain("Audio");
      expect(container.querySelector("details")).toBeNull();
    },
  );

  it("is absent where the host configures no preview", () => {
    act(() => {
      render(
        h(PlayerBar, { state: initialPlayerBarState, controls: {} }),
        container,
      );
    });
    expect(container.querySelector("#toolbar")).not.toBeNull();
    expect(findGear()).toBeNull();
  });

  it("opens a menu of every setting in four sections", () => {
    show();
    expect(gear().getAttribute("aria-expanded")).toBe("false");
    open();
    expect(gear().getAttribute("aria-expanded")).toBe("true");
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    const parts = [
      ...menu()!.querySelectorAll(
        '[role^="menuitem"], [role="separator"], [role="group"]',
      ),
    ].map((part) => {
      const role = part.getAttribute("role");
      return role === "separator"
        ? "---"
        : role === "group"
          ? document.getElementById(part.getAttribute("aria-labelledby")!)!
              .textContent
          : part.textContent;
    });
    expect(parts).toEqual([
      "Game preview follows cursor",
      "Game preview follows played choices and values",
      "Auto-play beats",
      "---",
      "Play beat audio",
      "Play inspector audio",
      "---",
      "Play as",
      "Visual Novel",
      "Interactive Fiction",
      "---",
      "Open in Settings",
    ]);
  });
});

describe("the Preview settings menu's rows", () => {
  const states = () =>
    Object.fromEntries(
      rows().map((r) => [r.textContent, r.getAttribute("aria-checked")]),
    );

  it("show the host's values and follow its changes while open", () => {
    show();
    open();
    expect(states()).toEqual({
      "Game preview follows cursor": "true",
      "Game preview follows played choices and values": "true",
      "Auto-play beats": "false",
      "Play beat audio": "false",
      "Play inspector audio": "true",
      "Visual Novel": "true",
      "Interactive Fiction": "false",
      "Open in Settings": null,
    });
    show({
      values: {
        followsCursor: false,
        followsPlayed: false,
        autoPlayBeats: true,
        playAudio: true,
        playInspectorAudio: false,
        startingMode: "interactiveFiction",
      },
    });
    expect(states()).toEqual({
      "Game preview follows cursor": "false",
      "Game preview follows played choices and values": "false",
      "Auto-play beats": "true",
      "Play beat audio": "true",
      "Play inspector audio": "false",
      "Visual Novel": "false",
      "Interactive Fiction": "true",
      "Open in Settings": null,
    });
    expect(
      rows()
        .filter((r) => r.querySelector(".bar-menu-mark")!.firstChild)
        .map((r) => r.textContent),
    ).toEqual(["Auto-play beats", "Play beat audio", "Interactive Fiction"]);
  });

  it.each(SWITCHES)(
    "reports a press on %s alone and keeps the menu open",
    (name, setting) => {
      show();
      open();
      click(row(name));
      expect(onChange.mock.calls).toEqual([
        [{ setting, value: !DEFAULTS[setting] }],
      ]);
      expect(row(name).getAttribute("aria-checked")).toBe(
        String(DEFAULTS[setting]),
      );
    },
  );

  it("reports a pressed mode and keeps the menu open", () => {
    show();
    open();
    click(row("Interactive Fiction"));
    click(row("Visual Novel"));
    expect(onChange.mock.calls).toEqual([
      [{ setting: "startingMode", value: "interactiveFiction" }],
      [{ setting: "startingMode", value: "visualNovel" }],
    ]);
    expect(menu()).not.toBeNull();
  });

  it("reports Open in Settings and closes the menu", () => {
    show();
    open();
    click(row("Open in Settings"));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(menu()).toBeNull();
  });

  const disabled = () =>
    rows()
      .filter((r) => r.getAttribute("aria-disabled") === "true")
      .map((r) => r.textContent);

  it("show auto-play disabled and off while the host holds it off", () => {
    show({ values: { autoPlayBeats: true, autoPlayHeldOff: true } });
    open();
    expect(disabled()).toEqual(["Auto-play beats"]);
    expect(states()["Auto-play beats"]).toBe("false");
    click(row("Auto-play beats"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("lock the switches with their values and keep the modes live during a game", () => {
    show({ playing: true, values: { autoPlayBeats: true } });
    open();
    expect(disabled()).toEqual(SWITCHES.map(([name]) => name));
    expect(states()).toMatchObject({
      "Game preview follows cursor": "true",
      "Game preview follows played choices and values": "true",
      "Auto-play beats": "true",
      "Play beat audio": "false",
      "Play inspector audio": "true",
    });
    for (const [name] of SWITCHES) click(row(name));
    expect(onChange).not.toHaveBeenCalled();
    click(row("Interactive Fiction"));
    expect(onChange).toHaveBeenCalledWith({
      setting: "startingMode",
      value: "interactiveFiction",
    });
  });

  it("are all reached and changed from the keyboard", () => {
    show();
    open();
    const roles = rows().map((r) => r.getAttribute("role"));
    expect(roles).toEqual([
      ...Array(5).fill("menuitemcheckbox"),
      ...Array(2).fill("menuitemradio"),
      "menuitem",
    ]);
    for (const [index, expected] of rows().entries()) {
      expect(document.activeElement).toBe(expected);
      press(expected, "ArrowDown");
      expect(document.activeElement).toBe(rows()[(index + 1) % rows().length]);
    }
    press(rows()[0]!, "ArrowUp");
    expect(document.activeElement?.textContent).toBe("Open in Settings");
    press(document.activeElement as HTMLElement, "Home");
    press(document.activeElement as HTMLElement, "ArrowDown");
    const focused = document.activeElement as HTMLButtonElement;
    expect(focused.tagName).toBe("BUTTON");
    click(focused);
    expect(onChange).toHaveBeenCalledWith({
      setting: "followsPlayed",
      value: false,
    });
  });
});

describe("the Preview settings menu dismisses like a popover", () => {
  beforeEach(() => show());

  it("closes on Escape from inside and returns focus to the gear", () => {
    open();
    press(row("Play beat audio"), "Escape");
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(gear());
  });

  it("closes on Escape after focus has left the open menu", () => {
    open();
    const elsewhere = document.createElement("button");
    document.body.appendChild(elsewhere);
    try {
      elsewhere.focus();
      press(elsewhere, "Escape");
      expect(menu()).toBeNull();
      expect(document.activeElement).toBe(gear());
    } finally {
      elsewhere.remove();
    }
  });

  it("lets Escape through to later handlers while the menu is closed", () => {
    const reached = vi.fn();
    window.addEventListener("keydown", reached);
    try {
      gear().focus();
      const event = press(gear(), "Escape");
      expect(event.defaultPrevented).toBe(false);
      expect(reached).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", reached);
    }
  });

  it.each([" ", "Enter", "ArrowDown", "ArrowUp", "Home", "End"])(
    "keeps %j from the game behind the open menu",
    (key) => {
      const reached = vi.fn();
      const types = ["keydown", "keypress", "keyup"];
      types.forEach((type) => window.addEventListener(type, reached));
      try {
        open();
        for (const type of types) {
          row("Auto-play beats").dispatchEvent(
            new KeyboardEvent(type, { key, bubbles: true, cancelable: true }),
          );
        }
        expect(menu()).not.toBeNull();
        expect(reached).not.toHaveBeenCalled();
      } finally {
        types.forEach((type) => window.removeEventListener(type, reached));
      }
    },
  );

  it("closes on a pointer press outside the menu", () => {
    open();
    act(() => {
      document.body.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true }),
      );
    });
    expect(menu()).toBeNull();
  });

  it("closes on a second press of the gear", () => {
    open();
    act(() => {
      gear().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      gear().click();
    });
    expect(menu()).toBeNull();
  });

  it("stays open while rows are toggled", () => {
    open();
    const audio = row("Play inspector audio");
    act(() => {
      audio.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      audio.click();
    });
    expect(menu()).not.toBeNull();
    expect(onChange).toHaveBeenCalledWith({
      setting: "playInspectorAudio",
      value: false,
    });
  });
});
