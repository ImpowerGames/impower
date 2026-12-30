import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

let phone = false;
let compact = false;
const mediaListeners = new Set<() => void>();

beforeAll(() => {
  window.matchMedia = (query: string) =>
    ({
      get matches() {
        if (!query.includes("min-width") || phone) {
          return false;
        }
        return !(compact && query.includes("1101px"));
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, listener: () => void) =>
        mediaListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        mediaListeners.delete(listener),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

const { default: workspace } = await import(
  "../../src/modules/spark-editor/workspace/WorkspaceStore"
);
const { default: workspaceSettings } = await import(
  "../../src/modules/spark-editor/workspace/settings/WorkspaceSettings"
);
const { default: PreviewTopBar } = await import(
  "../../src/modules/spark-editor/components/preview-top-bar/PreviewTopBar"
);

const initial = structuredClone(workspace.current);
let host: HTMLDivElement | undefined;

const setLayout = async (layout: "phone" | "compact" | "desktop") => {
  phone = layout === "phone";
  compact = layout === "compact";
  await act(async () => mediaListeners.forEach((listener) => listener()));
};

const { default: PreviewSection } = await import(
  "../../src/modules/spark-editor/components/settings/PreviewSection"
);
const { SETTINGS_SCOPES } = await import(
  "../../src/modules/spark-editor/components/settings/sections"
);
const { PREFERENCES_SCHEMA } = await import(
  "../../src/modules/spark-editor/workspace/settings/settingsSchema"
);

const settle = (ms = 0) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

const openSettings = async () => {
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(PreviewTopBar, {}), host!));
  const trigger = host.querySelector<HTMLButtonElement>(
    '[aria-label="Preview settings"]',
  )!;
  trigger.focus();
  if (phone) {
    await act(async () => {
      trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, pointerType: "touch", button: 0 }));
      trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    });
    await settle(300);
  } else {
    await act(async () => {
      trigger.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
    });
    await settle(50);
  }
  const menu = document.querySelector<HTMLElement>('[role="menu"]');
  expect(menu, "the open Preview settings menu").not.toBeNull();
  return menu!;
};

const toggles = (menu: HTMLElement) =>
  Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'));

const nameOf = (row: HTMLElement) => row.querySelector("strong")?.textContent;

const followsPlayed = () => workspaceSettings.preferences.value.previewFollowsPlayed;

const ratioGroup = (menu: HTMLElement) =>
  menu.querySelector<HTMLElement>('[role="group"][aria-label="Game aspect ratio"]');

const rows = (menu: HTMLElement) =>
  Array.from(
    ratioGroup(menu)?.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]') ?? [],
  );

const schemeGroup = (menu: HTMLElement) =>
  menu.querySelector<HTMLElement>('[role="group"][aria-label="Device color scheme"]');

const schemeRows = (menu: HTMLElement) =>
  Array.from(
    schemeGroup(menu)?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [],
  );

beforeEach(() => {
  localStorage.clear();
  workspace.current = structuredClone(initial);
  workspaceSettings.setProjectSetting("previewAspectRatio", "auto");
  workspaceSettings.setPreference("previewMode", "game");
  workspaceSettings.resetPreferences(["previewFollowsPlayed"]);
});

afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = undefined;
  }
  document.body.innerHTML = "";
  await setLayout("desktop");
});

describe("the Preview settings menu", () => {
  it("offers the game aspect ratio on a phone, the bar's six rows, and keeps the choice for the project", async () => {
    workspaceSettings.setProjectSetting("previewAspectRatio", "16:9");
    await setLayout("phone");
    const menu = await openSettings();
    expect(ratioGroup(menu)).not.toBeNull();
    expect(
      rows(menu).map((row) => [row.textContent, row.getAttribute("aria-checked"), row.disabled]),
    ).toEqual([
      ["Autofill pane", "false", false],
      ["16:9Landscape", "true", false],
      ["4:3Landscape", "false", false],
      ["1:1Square", "false", false],
      ["3:4Portrait", "false", false],
      ["9:16Portrait", "false", false],
    ]);
    await act(async () => rows(menu)[5]!.click());
    await settle(300);
    expect(workspaceSettings.projectSettings.value.previewAspectRatio).toBe("9:16");
  });

  it("shows the group disabled and reading Auto on a phone in Interactive Fiction, where the page fills the pane", async () => {
    workspaceSettings.setProjectSetting("previewAspectRatio", "9:16");
    workspaceSettings.setPreference("previewMode", "textstream");
    await setLayout("phone");
    const menu = await openSettings();
    expect(ratioGroup(menu)).not.toBeNull();
    expect(
      rows(menu).map((row) => [row.getAttribute("aria-checked"), row.disabled]),
    ).toEqual([
      ["true", true],
      ["false", true],
      ["false", true],
      ["false", true],
      ["false", true],
      ["false", true],
    ]);
    expect(menu.textContent).toContain("The page fills the pane in Interactive Fiction");
    await act(async () => rows(menu)[1]!.click());
    await settle(300);
    expect(workspaceSettings.projectSettings.value.previewAspectRatio).toBe("9:16");
  });

  it("has no aspect ratio on a phone in Screenplay mode, where the bar links to the paper size", async () => {
    workspaceSettings.setPreference("previewMode", "screenplay");
    await setLayout("phone");
    const menu = await openSettings();
    expect(ratioGroup(menu)).toBeNull();
    expect(rows(menu)).toHaveLength(0);
  });

  it.each(["game", "textstream"] as const)(
    "offers the device color scheme below the %s toggles, checked on the project's choice (#2062)",
    async (mode) => {
      workspaceSettings.setPreference("previewMode", mode);
      workspaceSettings.setProjectSetting("previewColorScheme", "dark");
      const menu = await openSettings();
      const group = schemeGroup(menu);
      expect(group).not.toBeNull();
      expect(menu.textContent).toContain("Device color scheme");
      expect(menu.textContent).toContain(
        "The light or dark setting the game sees on the reader's device. It changes only styles with a dark variant, and a game that sets ui.color_scheme to light or dark ignores it.",
      );
      expect(
        schemeRows(menu).map((row) => [row.textContent, row.getAttribute("aria-checked")]),
      ).toEqual([
        ["Match editor", "false"],
        ["Light", "false"],
        ["Dark", "true"],
      ]);
      const toggles = Array.from(menu.querySelectorAll('[role="menuitemcheckbox"]'));
      expect(toggles.length).toBeGreaterThan(0);
      expect(
        toggles.every((toggle) => toggle.compareDocumentPosition(group!) & Node.DOCUMENT_POSITION_FOLLOWING),
      ).toBe(true);
      await act(async () => schemeRows(menu)[1]!.click());
      await settle(300);
      expect(workspaceSettings.projectSettings.value.previewColorScheme).toBe("light");
    },
  );

  it("has no device color scheme in Screenplay mode (#2062)", async () => {
    workspaceSettings.setPreference("previewMode", "screenplay");
    const menu = await openSettings();
    expect(schemeGroup(menu)).toBeNull();
  });

  it.each(["compact", "desktop"] as const)(
    "leaves the aspect ratio in the bar on the %s layout",
    async (layout) => {
      await setLayout(layout);
      const menu = await openSettings();
      expect(ratioGroup(menu)).toBeNull();
      expect(rows(menu)).toHaveLength(0);
      expect(menu.textContent).toContain("Game preview follows cursor");
    },
  );
});

describe("the played-choices option", () => {
  const NAME = "Game preview follows played choices and values";
  const DETAIL =
    "The stopped preview takes the options you last chose while playing, and starts each scene with the values your last run brought into it.";

  it("is on by default, a per-user preference", () => {
    expect(PREFERENCES_SCHEMA.previewFollowsPlayed.default).toBe(true);
    expect(followsPlayed()).toBe(true);
  });

  it.each(["game", "textstream"] as const)(
    "sits in the %s menu directly below Game preview follows cursor, and a click, Space and Enter each switch it",
    async (mode) => {
      workspaceSettings.setPreference("previewMode", mode);
      const menu = await openSettings();
      const names = toggles(menu).map(nameOf);
      expect(names.indexOf(NAME)).toBe(names.indexOf("Game preview follows cursor") + 1);
      const row = () => toggles(menu).find((toggle) => nameOf(toggle) === NAME)!;
      expect(row().querySelector("small")!.textContent).toBe(DETAIL);
      expect(row().getAttribute("aria-checked")).toBe("true");
      const press = async (key: string) => {
        row().focus();
        await act(async () => {
          row().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        });
      };
      await act(async () => row().click());
      expect([followsPlayed(), row().getAttribute("aria-checked")]).toEqual([false, "false"]);
      await press(" ");
      expect([followsPlayed(), row().getAttribute("aria-checked")]).toEqual([true, "true"]);
      await press("Enter");
      expect([followsPlayed(), row().getAttribute("aria-checked")]).toEqual([false, "false"]);
      expect(document.querySelector('[role="menu"]')).toBe(menu);
    },
  );

  it("is the same row in the Settings page's Preview section", async () => {
    const section = SETTINGS_SCOPES.flatMap((scope) => [...scope.sections]).find(
      ({ id }) => id === "preview-preferences",
    )!;
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => render(h(PreviewSection, { section }), host!));
    const switches = Array.from(
      host.querySelectorAll<HTMLInputElement>('input[id^="preview-"][id$="-control"]'),
    );
    const at = switches.findIndex((input) => input.id === "preview-previewFollowsPlayed-control");
    expect(switches[at - 1]!.id).toBe("preview-previewFollowsCursor-control");
    const input = switches[at]!;
    expect(host.querySelector("#preview-previewFollowsPlayed-name")!.textContent).toBe(NAME);
    expect(host.querySelector("#preview-previewFollowsPlayed-detail")!.textContent).toBe(DETAIL);
    expect(input.checked).toBe(true);
    await act(async () => input.click());
    expect([followsPlayed(), input.checked]).toEqual([false, false]);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect([followsPlayed(), input.checked]).toEqual([true, true]);
  });
});
