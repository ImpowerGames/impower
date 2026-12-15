import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { edgeTreatment } from "../../../packages/impower-ui/test/fadeEdge";

const actions = vi.hoisted(() => ({
  setAppMenuOpen: vi.fn(),
  navigateTo: vi.fn(),
}));
vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: { window: actions },
}));

const { setCoarsePointer, setPhoneLayout } = await import("../pointer");
const { useNaming, finishNaming } =
  await import("../../src/modules/spark-editor/components/desktop-shell/naming");
const { default: workspace } =
  await import("../../src/modules/spark-editor/workspace/WorkspaceStore");
const { default: AppMenu } =
  await import("../../src/modules/spark-editor/components/desktop-shell/AppMenu");

const WAIT = { timeout: 2000, interval: 10 };

const waitFor = async <T>(name: string, find: () => T | null | undefined) =>
  vi.waitFor(() => {
    const found = find();
    if (found == null) {
      throw new Error(`${name} did not appear`);
    }
    return found;
  }, WAIT);

const items = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));

const item = (label: string) =>
  items().find((el) => el.textContent?.trim() === label);

const menuItem = (label: string) =>
  waitFor(`menu item "${label}"`, () => item(label));

const select = async (label: string) => {
  const el = await menuItem(label);
  await act(async () => {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    el.click();
  });
};

let host: HTMLElement | undefined;

const mountOpen = async (readyItem: string) => {
  workspace.current = {
    ...workspace.current,
    project: { ...workspace.current.project, id: "local" },
    storage: { status: "cached" },
    screen: { ...workspace.current.screen, appMenuOpen: true },
  };
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(AppMenu, null), host!));
  await menuItem(readyItem);
};

beforeEach(() => {
  Object.values(actions).forEach((fn) => fn.mockReset());
});

afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = undefined;
  }
  await setPhoneLayout(false);
});

describe("the app menu's edge", () => {
  it("fades the save label at the edge of the rail and menu", async () => {
    await mountOpen("Help & guide");
    const lines = [
      host!.querySelector<HTMLElement>("button > span:nth-child(2)")!,
      document.querySelector<HTMLElement>('[aria-label="Close app menu"]')!.previousElementSibling!,
    ];
    expect(lines.every(Boolean)).toBe(true);
    expect(await edgeTreatment(lines)).toEqual(
      lines.map((line) => ({ text: line.textContent, masked: true, ellipsis: false })),
    );
  });
});

const ALLOWED_IN_MENU = new Set([
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "group",
  "separator",
  "none",
  "presentation",
]);

const IMPLICIT_ROLE: Record<string, string> = {
  BUTTON: "button",
  INPUT: "textbox",
  SELECT: "combobox",
  TEXTAREA: "textbox",
};

const roleOf = (el: Element) =>
  el.getAttribute("role") ??
  (el.tagName === "A" && el.hasAttribute("href") ? "link" : IMPLICIT_ROLE[el.tagName]);

const disallowedInMenu = (menu: Element) =>
  Array.from(menu.querySelectorAll("*"))
    .filter((el) => !el.closest('[role^="menuitem"]') || el.matches('[role^="menuitem"]'))
    .map((el) => ({ el, role: roleOf(el) }))
    .filter(({ role }) => role !== undefined && !ALLOWED_IN_MENU.has(role))
    .map(({ el, role }) => `${role}: ${el.getAttribute("aria-label") ?? el.textContent?.trim()}`);

const tapTrigger = async () => {
  const trigger = host!.querySelector("button")!;
  await act(async () => {
    for (const type of ["pointerdown", "pointerup"]) {
      trigger.dispatchEvent(
        new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", button: 0 }),
      );
    }
    trigger.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
  });
};

describe("the app menu's children", () => {
  it("offers the help and bug-report actions as menu items", async () => {
    await mountOpen("Help & guide");
    const menu = await waitFor("menu", () => document.querySelector('[role="menu"]'));
    expect(disallowedInMenu(menu)).toEqual([]);
    expect(items().map((el) => el.textContent?.trim()).filter(Boolean)).toEqual(["Help & guide", "Report a bug"]);
  });

  it("holds only menu items, groups and separators when opened as a sheet in the phone layout", async () => {
    await setPhoneLayout(true);
    actions.setAppMenuOpen.mockImplementation((open: boolean) => {
      workspace.current = {
        ...workspace.current,
        screen: { ...workspace.current.screen, appMenuOpen: open },
      };
    });
    workspace.current = {
      ...workspace.current,
      screen: { ...workspace.current.screen, appMenuOpen: false },
    };
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => render(h(AppMenu, null), host!));
    await tapTrigger();
    const menu = await waitFor("sheet menu", () =>
      document.querySelector('[role="dialog"] [role="menu"]'),
    );
    await menuItem("Help & guide");
    expect(disallowedInMenu(menu)).toEqual([]);
  });

  it("closes from its Close app menu item", async () => {
    await mountOpen("Help & guide");
    const close = await waitFor("close item", () =>
      document.querySelector<HTMLElement>('[role="menuitem"][aria-label="Close app menu"]'),
    );
    await act(async () => {
      close.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      close.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
      close.click();
    });
    await vi.waitFor(() => {
      expect(actions.setAppMenuOpen).toHaveBeenCalledWith(false);
    }, WAIT);
  });
});

describe("the app menu's Rename project item", () => {
  const Naming = () => h("span", { "data-naming": useNaming() ?? "" });
  const naming = () =>
    document.querySelector<HTMLElement>("[data-naming]")?.dataset.naming;
  let probe: HTMLElement | undefined;

  afterEach(async () => {
    await act(async () => finishNaming());
    if (probe) {
      await act(async () => render(null, probe!));
      probe.remove();
      probe = undefined;
    }
    await setCoarsePointer(false);
  });

  it("is not offered with a mouse", async () => {
    await mountOpen("Help & guide");
    expect(item("Rename project")).toBeUndefined();
  });

  it("is offered under a coarse pointer, and starts naming the project once the menu has closed", async () => {
    await setCoarsePointer(true);
    probe = document.body.appendChild(document.createElement("div"));
    await act(async () => render(h(Naming, null), probe!));
    await mountOpen("Rename project");
    const labels = items().map((el) => el.textContent?.trim());
    expect(labels.indexOf("Rename project")).toBe(labels.indexOf("Help & guide") - 1);
    await select("Rename project");
    await vi.waitFor(() => {
      expect(actions.setAppMenuOpen).toHaveBeenCalledWith(false);
    }, WAIT);
    expect(naming()).toBe("");
    await act(async () => {
      workspace.current = {
        ...workspace.current,
        screen: { ...workspace.current.screen, appMenuOpen: false },
      };
    });
    await vi.waitFor(() => {
      expect(naming()).toBe("project");
    }, WAIT);
  });
});
