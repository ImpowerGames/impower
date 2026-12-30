import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const REDUCED_MOTION = "prefers-reduced-motion";
let reducedMotion = false;
const reducedMotionListeners = new Set<(e: MediaQueryListEvent) => void>();

window.matchMedia = (query: string) =>
  ({
    get matches() {
      return query.includes(REDUCED_MOTION)
        ? reducedMotion
        : query.includes("min-width");
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: (e: MediaQueryListEvent) => void) => {
      if (query.includes(REDUCED_MOTION)) {
        reducedMotionListeners.add(listener);
      }
    },
    removeEventListener: (_type: string, listener: (e: MediaQueryListEvent) => void) =>
      reducedMotionListeners.delete(listener),
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }) as unknown as MediaQueryList;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const { default: workspace } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceStore"
);
const { default: workspaceSettings } = await import(
  "../../src/modules/spark-editor/workspace/settings/WorkspaceSettings"
);
const { PREFERENCES_SCHEMA } = await import(
  "../../src/modules/spark-editor/workspace/settings/settingsSchema"
);
const { default: PreviewTopBar } = await import(
  "../../src/modules/spark-editor/components/preview-top-bar/PreviewTopBar"
);
const { default: PreviewSection } = await import(
  "../../src/modules/spark-editor/components/settings/PreviewSection"
);
const { SETTINGS_SCOPES } = await import(
  "../../src/modules/spark-editor/components/settings/sections"
);
const { createPlayerPreferenceSync } = await import(
  "../../src/modules/spark-editor/components/preview-game/playerPreferences"
);

type PreferenceKey = keyof typeof PREFERENCES_SCHEMA;

const ALL_KEYS = Object.keys(PREFERENCES_SCHEMA) as PreferenceKey[];

const initial = structuredClone(workspace.current);
let host: HTMLDivElement | undefined;

const settle = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const setReducedMotion = (matches: boolean) =>
  act(async () => {
    reducedMotion = matches;
    reducedMotionListeners.forEach((listener) =>
      listener({ matches } as MediaQueryListEvent),
    );
  });

const openSettingsMenu = async () => {
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(PreviewTopBar, {}), host!));
  const trigger = host.querySelector<HTMLButtonElement>('[aria-label="Preview settings"]')!;
  trigger.focus();
  await act(async () => {
    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
    );
  });
  await settle(50);
  const menu = document.querySelector<HTMLElement>('[role="menu"]');
  expect(menu, "the open Preview settings menu").not.toBeNull();
  return menu!;
};

const menuItems = (menu: HTMLElement) =>
  Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]')).map(
    (item) => ({
      name: item.querySelector("strong")?.textContent ?? "",
      detail: item.querySelector("small")?.textContent ?? "",
      checked: item.getAttribute("aria-checked") === "true",
      disabled: item.hasAttribute("data-disabled"),
      element: item,
    }),
  );

const menuOutline = (menu: HTMLElement) =>
  Array.from(
    menu.querySelectorAll('[role="menuitemcheckbox"], [role="separator"], [role="group"]'),
  ).map((part) =>
    part.getAttribute("role") === "separator"
      ? DIVIDER
      : (part.getAttribute("aria-label") ?? part.querySelector("strong")?.textContent),
  );

const menuItem = (menu: HTMLElement, name: string) =>
  menuItems(menu).find((item) => item.name === name)!;

const setRunning = (running: boolean) => {
  workspace.current = {
    ...workspace.current,
    preview: {
      ...workspace.current.preview,
      modes: {
        ...workspace.current.preview.modes,
        game: { ...workspace.current.preview.modes.game, running },
      },
    },
  };
};

const mountPreviewSection = async () => {
  const section = SETTINGS_SCOPES.flatMap((scope) => [...scope.sections]).find(
    (candidate) => candidate.id === "preview-preferences",
  )!;
  host = document.body.appendChild(document.createElement("div"));
  await act(async () =>
    render(h("div", { class: "@container/page" }, h(PreviewSection, { section })), host!),
  );
};

const switchOf = (key: string) =>
  host!.querySelector<HTMLInputElement>(`#preview-${key}-control`)!;

const switchState = (key: string) => ({
  checked: switchOf(key).checked,
  disabled: switchOf(key).disabled,
});

beforeEach(async () => {
  localStorage.clear();
  workspace.current = structuredClone(initial);
  workspaceSettings.resetPreferences(ALL_KEYS);
  workspaceSettings.setPreference("previewMode", "game");
  await setReducedMotion(false);
});

afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = undefined;
  }
  document.body.innerHTML = "";
  workspaceSettings.resetPreferences(ALL_KEYS);
  await setReducedMotion(false);
});

const DETAIL = "Beats played in the preview play their sound, as Play From Here would.";

const AUDIO_ROWS = [
  ["previewPlayAudio", "Play beat audio"],
  ["previewPlayInspectorAudio", "Play inspector audio"],
] as const;

const DIVIDER = "divider";

const MENU_ROWS = {
  game: [
    "Game preview follows cursor",
    "Game preview follows played choices and values",
    "Auto-play beats",
    DIVIDER,
    "Play beat audio",
    "Play inspector audio",
    DIVIDER,
    "Show idle animations",
    "Color typing pauses",
    DIVIDER,
    "Device color scheme",
  ],
  textstream: [
    "Game preview follows cursor",
    "Game preview follows played choices and values",
    "Auto-play beats",
    DIVIDER,
    "Play beat audio",
    "Play inspector audio",
    DIVIDER,
    "Device color scheme",
  ],
  screenplay: [
    "Sync screenplay and editor scroll position",
    "Screenplay paper matches my theme",
    "Screenplay paper texture",
  ],
} as const;

const MODES = ["game", "textstream", "screenplay"] as const;

describe("the Play audio preference (#2258)", () => {
  it("is off by default, a per-user preference", () => {
    expect(PREFERENCES_SCHEMA.previewPlayAudio.default).toBe(false);
    expect(workspaceSettings.preferences.value.previewPlayAudio).toBe(false);
  });

  it.each(["game", "textstream"] as const)(
    "exposes independent beat and synth audition switches in the %s Preview settings menu, which stays open",
    async (mode) => {
      workspaceSettings.setPreference("previewMode", mode);
      const menu = await openSettingsMenu();
      const item = menuItem(menu, "Play beat audio");
      expect(item).toMatchObject({ checked: false, disabled: false });
      expect(menuItem(menu, "Play inspector audio")).toMatchObject({ checked: true, disabled: false });
      for (const [label, beat, inspector] of [
        ["Play beat audio", true, true],
        ["Play inspector audio", true, false],
        ["Play beat audio", false, false],
        ["Play inspector audio", false, true],
      ] as const) {
        await act(async () => menuItem(menu, label).element.click());
        expect(workspaceSettings.preferences.value.previewPlayAudio).toBe(beat);
        expect(workspaceSettings.preferences.value.previewPlayInspectorAudio).toBe(inspector);
        await settle(20);
        expect(document.querySelector('[role="menu"]')).toBe(menu);
        expect(menuItem(menu, "Play beat audio").checked).toBe(beat);
        expect(menuItem(menu, "Play inspector audio").checked).toBe(inspector);
      }
      expect(workspaceSettings.preferences.value.previewAutoPlayBeats).toBe(false);
    },
  );

  it.each(MODES.flatMap((mode) => [false, true].map((running) => ({ mode, running }))))(
    "lists the $mode Preview settings rows and dividers in order with running $running",
    async ({ mode, running }) => {
      workspaceSettings.setPreference("previewMode", mode);
      setRunning(running);
      const menu = await openSettingsMenu();
      expect(host!.querySelector(`[aria-label="${running ? "Stop" : "Play From Here"}"]`)).not.toBeNull();
      expect(menuOutline(menu)).toEqual(MENU_ROWS[mode]);
    },
  );

  it.each(MODES)("has no Audio button in the stopped %s bar", async (mode) => {
    workspaceSettings.setPreference("previewMode", mode);
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => render(h(PreviewTopBar, {}), host!));
    const names = Array.from(host.querySelectorAll("button")).map(
      (button) => button.getAttribute("aria-label") ?? button.textContent,
    );
    expect(names).toContain("Preview settings");
    expect(names).not.toContain("Audio");
  });

  it.each(AUDIO_ROWS)("shows %s as Settings, Preview does, and each follows the other", async (key, name) => {
    const menu = await openSettingsMenu();
    const bar = host!;
    await mountPreviewSection();
    try {
      const { detail } = menuItem(menu, name);
      expect(detail).not.toBe("");
      expect(host!.querySelector(`#preview-${key}-name`)?.textContent).toBe(name);
      expect(host!.querySelector(`#preview-${key}-detail`)?.textContent).toBe(detail);
      const before = switchState(key).checked;
      expect(menuItem(menu, name).checked).toBe(before);
      await act(async () => menuItem(menu, name).element.click());
      expect(switchState(key).checked).toBe(!before);
      await act(async () => switchOf(key).click());
      expect(menuItem(menu, name).checked).toBe(before);
    } finally {
      await act(async () => render(null, bar));
    }
  });

  it("stays enabled under reduced motion and while Auto-play beats is on", async () => {
    workspaceSettings.setPreference("previewAutoPlayBeats", true);
    const menu = await openSettingsMenu();
    const expectEnabled = () => {
      expect(menuItem(menu, "Play beat audio")).toMatchObject({ checked: false, disabled: false });
      expect(menuItem(menu, "Play inspector audio")).toMatchObject({ checked: true, disabled: false });
    };
    expectEnabled();
    await setReducedMotion(true);
    await settle(20);
    expectEnabled();
  });

  it("is the same row in the Settings page's Preview section, directly under Auto-play beats", async () => {
    await mountPreviewSection();
    const rows = Array.from(host!.querySelectorAll<HTMLInputElement>('input[id^="preview-preview"]')).map(
      (input) => input.id,
    );
    expect(rows.indexOf("preview-previewPlayAudio-control")).toBe(
      rows.indexOf("preview-previewAutoPlayBeats-control") + 1,
    );
    expect(host!.textContent).toContain("Play beat audio");
    expect(host!.textContent).toContain(DETAIL);
    expect(switchState("previewPlayAudio")).toEqual({ checked: false, disabled: false });
    await act(async () => switchOf("previewPlayAudio").click());
    expect(workspaceSettings.preferences.value.previewPlayAudio).toBe(true);
    expect(workspaceSettings.preferences.value.previewAutoPlayBeats).toBe(false);
    expect(switchState("previewPlayAudio")).toEqual({ checked: true, disabled: false });
  });

  it("reaches the player when the session starts and whenever it changes, whatever the other preview switches say", async () => {
    const posted: { method?: string; params?: { enabled?: boolean } }[] = [];
    const sync = createPlayerPreferenceSync((message) => posted.push(message as never));
    const heard = () =>
      posted
        .filter((message) => message.method === "preview/setPlayAudio")
        .map((message) => message.params?.enabled);
    sync.initialized();
    workspaceSettings.setPreference("previewPlayAudio", true);
    workspaceSettings.setPreference("previewFollowsCursor", false);
    workspaceSettings.setPreference("previewAutoPlayBeats", true);
    await setReducedMotion(true);
    workspaceSettings.setPreference("previewPlayAudio", false);
    sync.dispose();
    expect(heard()).toEqual([false, true, false]);
  });
});
