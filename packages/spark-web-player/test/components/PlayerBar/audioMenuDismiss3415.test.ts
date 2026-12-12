import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PlayerBar from "../../../src/components/PlayerBar/PlayerBar";
import { initialPlayerBarState } from "../../../src/components/PlayerBar/playerBarState";

describe("the preview Audio menu dismisses like a popover", () => {
  let container: HTMLElement;
  let onPreviewAudio: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    onPreviewAudio = vi.fn();
    act(() => {
      render(
        h(PlayerBar, {
          state: initialPlayerBarState,
          controls: {},
          previewAudio: { beat: true, inspector: false },
          onPreviewAudio,
        }),
        container,
      );
    });
  });

  afterEach(() => {
    act(() => render(null, container));
    container.remove();
  });

  const menu = () =>
    container.querySelector<HTMLDetailsElement>(".preview-audio-menu")!;
  const summary = () => menu().querySelector<HTMLElement>("summary")!;

  const open = () => {
    act(() => {
      menu().open = true;
    });
    expect(menu().open).toBe(true);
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

  it("closes on Escape from inside and returns focus to the Audio summary", () => {
    open();
    const checkbox = menu().querySelector<HTMLInputElement>("input")!;
    checkbox.focus();
    press(checkbox, "Escape");
    expect(menu().open).toBe(false);
    expect(document.activeElement).toBe(summary());
  });

  it("closes on Escape after focus has left the open menu", () => {
    open();
    const elsewhere = document.createElement("button");
    document.body.appendChild(elsewhere);
    try {
      elsewhere.focus();
      press(elsewhere, "Escape");
      expect(menu().open).toBe(false);
      expect(document.activeElement).toBe(summary());
    } finally {
      elsewhere.remove();
    }
  });

  it("lets Escape through to later handlers while the menu is closed", () => {
    const reached = vi.fn();
    window.addEventListener("keydown", reached);
    try {
      summary().focus();
      const event = press(summary(), "Escape");
      expect(menu().open).toBe(false);
      expect(event.defaultPrevented).toBe(false);
      expect(reached).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", reached);
    }
  });

  it("closes on a pointer press outside the menu", () => {
    open();
    act(() => {
      document.body.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true }),
      );
    });
    expect(menu().open).toBe(false);
  });

  it("stays open and toggles checkboxes on presses inside the menu", () => {
    open();
    const checkbox = menu().querySelectorAll<HTMLInputElement>("input")[1]!;
    act(() => {
      checkbox.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      checkbox.click();
    });
    expect(menu().open).toBe(true);
    expect(onPreviewAudio).toHaveBeenCalledWith("inspector", true);
  });
});
