import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const intents = vi.hoisted(() => ({
  keepProjectOnDevice: vi.fn(async () => {}),
  installApp: vi.fn(async () => {}),
}));
const exportZip = vi.hoisted(() => vi.fn(async () => true));

vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: { window: intents },
}));
vi.mock("../../src/modules/spark-editor/utils/downloadProjectZip", () => ({
  downloadProjectZip: exportZip,
}));

const { setCoarsePointer } = await import("../pointer");
const { default: workspace } =
  await import("../../src/modules/spark-editor/workspace/WorkspaceStore");
const { useNaming, finishNaming } =
  await import("../../src/modules/spark-editor/components/desktop-shell/naming");
const { default: SaveStatusLine } =
  await import("../../src/modules/spark-editor/components/local-storage/SaveStatusLine");

let host: HTMLElement | undefined;

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });

const setProject = (id: string) =>
  act(() => {
    workspace.current = {
      ...workspace.current,
      project: { ...workspace.current.project, id },
      storage: { status: "cached" },
    };
  });

const setDevice = (
  persisted: boolean,
  permission: "granted" | "prompt" | "denied" | "unsupported" = "prompt",
  install: "prompt" | "home-screen" | null = null,
) =>
  act(() => {
    workspace.deviceStorage.value = {
      persisted,
      permission,
      canPersist: true,
      install,
    };
  });

const trigger = () =>
  host?.querySelector<HTMLButtonElement>("[data-local-storage-status]") ??
  null;
const popover = () =>
  document.querySelector<HTMLElement>("[data-local-storage-popover]");
const rows = () =>
  Array.from(
    popover()?.querySelectorAll<HTMLElement>("[data-storage-action]") ?? [],
  ).map((row) => row.dataset.storageAction);
const row = (action: string) =>
  popover()?.querySelector<HTMLElement>(`[data-storage-action="${action}"]`);

const open = async () => {
  await act(async () => {
    trigger()!.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0 }),
    );
    trigger()!.click();
  });
  await settle();
};

beforeEach(async () => {
  await setProject("local");
  await setDevice(false);
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(SaveStatusLine, null), host!));
});

afterEach(async () => {
  await act(async () => render(null, host!));
  host?.remove();
  host = undefined;
  document.body.innerHTML = "";
  workspace.deviceStorage.value = null;
  vi.clearAllMocks();
});

describe("the local project's storage status", () => {
  it("says where the work lives, with a marker while the browser has not agreed to keep it", async () => {
    expect(trigger()?.textContent?.trim()).toBe("Draft saved");
    expect(trigger()?.getAttribute("title")).toBe("Saved in this browser.");
    expect(trigger()?.querySelector("[data-storage-marker]")).not.toBeNull();
  });

  it("drops the marker once storage is persistent", async () => {
    await setDevice(true, "granted");
    expect(trigger()?.textContent?.trim()).toBe("Draft saved");
    expect(trigger()?.querySelector("[data-storage-marker]")).toBeNull();
  });

  it("opens a popover that says where the work lives and lists only the ways that apply", async () => {
    await open();
    expect(popover()?.textContent).toContain("Stored in this browser only.");
    expect(rows()).toEqual(["keep", "export"]);
  });

  it("offers no Keep on this device once storage is persistent, or where the browser has said no", async () => {
    await setDevice(true, "granted");
    await open();
    expect(rows()).toEqual(["export"]);
    await act(async () => render(null, host!));
    document.body.innerHTML = "";
    host = document.body.appendChild(document.createElement("div"));
    await setDevice(false, "denied");
    await act(async () => render(h(SaveStatusLine, null), host!));
    await open();
    expect(rows()).toEqual(["export"]);
  });

  it("asks the browser to keep the project only from the press", async () => {
    await open();
    expect(intents.keepProjectOnDevice).not.toHaveBeenCalled();
    await act(async () => row("keep")!.querySelector("button")!.click());
    await settle();
    expect(intents.keepProjectOnDevice).toHaveBeenCalledTimes(1);
  });

  it("offers the browser's install prompt where there is one", async () => {
    await setDevice(false, "prompt", "prompt");
    await open();
    expect(rows()).toEqual(["keep", "install", "export"]);
    await act(async () => row("install")!.querySelector("button")!.click());
    await settle();
    expect(intents.installApp).toHaveBeenCalledTimes(1);
  });

  it("tells Safari on iOS to add the editor to the Home Screen, and why", async () => {
    await setDevice(false, "unsupported", "home-screen");
    await open();
    expect(rows()).toEqual(["keep", "home-screen", "export"]);
    const instruction = row("home-screen")!;
    expect(instruction.querySelector("button")).toBeNull();
    expect(instruction.textContent).toContain("Add to Home Screen");
    expect(instruction.textContent).toContain("Share");
    expect(instruction.textContent).toContain("Safari keeps your work");
  });

  it("exports a backup from the Export row", async () => {
    await open();
    await act(async () => row("export")!.querySelector("button")!.click());
    expect(exportZip).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape and returns focus to the status", async () => {
    await open();
    expect(popover()).not.toBeNull();
    await act(async () => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await settle();
    expect(popover()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });
});

describe("renaming the project from the storage status", () => {
  const Naming = () => h("span", { "data-naming": useNaming() ?? "" });
  const naming = () =>
    document.querySelector<HTMLElement>("[data-naming]")?.dataset.naming;

  afterEach(async () => {
    await act(async () => finishNaming());
    await setCoarsePointer(false);
  });

  it("offers no Rename project with a mouse", async () => {
    await open();
    expect(rows()).toEqual(["keep", "export"]);
  });

  it("offers Rename project last under a coarse pointer, and starts naming the project once the popover has closed", async () => {
    await setCoarsePointer(true);
    const probe = document.body.appendChild(document.createElement("div"));
    await act(async () => render(h(Naming, null), probe));
    await open();
    expect(rows()).toEqual(["keep", "export", "rename"]);
    expect(row("rename")?.textContent).toContain("Rename project");
    expect(naming()).toBe("");
    await act(async () => row("rename")!.querySelector("button")!.click());
    await settle();
    expect(popover()).toBeNull();
    expect(naming()).toBe("project");
    expect(document.activeElement).not.toBe(trigger());
    await act(async () => render(null, probe));
  });
});

describe("the popover's wording", () => {
  it("keeps every row's description to one short line, since a list row fades out the rest", async () => {
    const { DEVICE_STORAGE_COPY } =
      await import("../../src/modules/spark-editor/workspace/saveStatus");
    for (const detail of [
      DEVICE_STORAGE_COPY.keepDetail,
      DEVICE_STORAGE_COPY.installDetail,
      DEVICE_STORAGE_COPY.homeScreenDetail,
      DEVICE_STORAGE_COPY.exportDetail,
    ]) {
      expect(detail.length).toBeLessThanOrEqual(42);
    }
  });
});

describe("a formerly connected project", () => {
  it("offers the local draft's storage controls and backup", async () => {
    await setProject("drive-file");
    expect(trigger()?.textContent).toContain("Draft saved");
    await open();
    expect(rows()).toEqual(["keep", "export"]);
  });
});
