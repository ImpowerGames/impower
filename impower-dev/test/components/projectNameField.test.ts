import { h, render, type FunctionComponent } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ finished: [] as string[], started: 0 }));

vi.mock("../../src/modules/spark-editor/workspace/Workspace", async () => {
  const { default: workspace } =
    await import("../../src/modules/spark-editor/workspace/WorkspaceStore");
  return {
    Workspace: {
      window: {
        startEditingProjectName: () => {
          calls.started += 1;
        },
        finishEditingProjectName: async (name: string) => {
          calls.finished.push(name);
          const previous = workspace.current.project.name;
          workspace.current = {
            ...workspace.current,
            project: {
              ...workspace.current.project,
              name: name.trim() ? name : previous,
            },
          };
          return name.trim() !== "" && name !== previous;
        },
      },
    },
  };
});

const { setCoarsePointer } = await import("../pointer");
const { default: workspace } =
  await import("../../src/modules/spark-editor/workspace/WorkspaceStore");
const { renameProject, finishNaming } =
  await import("../../src/modules/spark-editor/components/desktop-shell/naming");
const { default: ProjectNameField } =
  await import("../../src/modules/spark-editor/components/desktop-shell/ProjectNameField");

let host: HTMLDivElement | undefined;

beforeEach(() => {
  calls.finished.length = 0;
  calls.started = 0;
  workspace.current = {
    ...workspace.current,
    project: { ...workspace.current.project, id: "local", name: "My story" },
    storage: { status: "cached" },
  };
});

afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = undefined;
  }
});

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

const mount = async (component: FunctionComponent) => {
  host = document.body.appendChild(document.createElement("div"));
  await act(async () => render(h(component, null), host!));
  return host.querySelector<HTMLInputElement>("input")!;
};

const type = async (input: HTMLInputElement, value: string) => {
  await act(async () => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const key = async (input: HTMLInputElement, name: string) => {
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await settle();
};

const focus = async (input: HTMLInputElement) => {
  await act(async () => input.focus());
  await settle();
};

describe("the desktop project name field", () => {
  it("draws the name's box around a hit area the shared inline-hit rule grows up, away from the status line below", async () => {
    const input = await mount(ProjectNameField);
    const target = input.parentElement!;
    expect(target.tagName).toBe("LABEL");
    expect(target.classList.contains("inline-hit-up")).toBe(true);
    expect(target.parentElement!.classList.contains("h-6")).toBe(true);
    expect(input.className).not.toMatch(
      /\babsolute\b|\btop-1\/2\b|-translate-y-1\/2/,
    );
  });

  it("selects the whole name on focus", async () => {
    const input = await mount(ProjectNameField);
    expect(input.getAttribute("aria-label")).toBe("Project name");
    await focus(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("My story".length);
    expect(calls.started).toBe(1);
  });

  it("commits the typed name on Enter", async () => {
    const input = await mount(ProjectNameField);
    await focus(input);
    await type(input, "Night shift");
    await key(input, "Enter");
    expect(calls.finished).toEqual(["Night shift"]);
    expect(workspace.current.project.name).toBe("Night shift");
    expect(input.value).toBe("Night shift");
  });

  it("commits the typed name on blur", async () => {
    const input = await mount(ProjectNameField);
    await focus(input);
    await type(input, "Night shift");
    await act(async () => input.blur());
    await settle();
    expect(calls.finished).toEqual(["Night shift"]);
    expect(input.value).toBe("Night shift");
  });

  it("keeps a words field with a Done key, no autocomplete and a 120-character cap", async () => {
    const input = await mount(ProjectNameField);
    expect(input.type).toBe("text");
    expect(input.maxLength).toBe(120);
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("enterkeyhint")).toBe("done");
    expect(input.getAttribute("autocapitalize")).toBeNull();
    expect(input.getAttribute("data-name-field")).toBe("project");
    expect(input.className.split(/\s+/)).toEqual(
      expect.arrayContaining(["h-full", "w-full", "border", "border-transparent", "bg-transparent", "px-1.5", "py-0.5", "text-[14px]/[18px]", "font-semibold", "outline-none", "not-focus:fade-edge"]),
    );
  });

  it("restores the name on Escape without renaming", async () => {
    const input = await mount(ProjectNameField);
    await focus(input);
    await type(input, "Something else");
    await key(input, "Escape");
    expect(calls.finished).toEqual(["My story"]);
    expect(workspace.current.project.name).toBe("My story");
    expect(input.value).toBe("My story");
  });

  it("shows the previous name again after an empty or blank commit", async () => {
    const input = await mount(ProjectNameField);
    for (const empty of ["", "   "]) {
      await focus(input);
      await type(input, empty);
      await key(input, "Enter");
      expect(workspace.current.project.name).toBe("My story");
      expect(input.value).toBe("My story");
    }
  });
});

describe("the project name under a coarse pointer", () => {
  beforeEach(() => setCoarsePointer(true));
  afterEach(() => setCoarsePointer(false));

  it("shows the name as text with no field and no tap target of its own", async () => {
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => render(h(ProjectNameField, null), host!));
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("label")).toBeNull();
    const text = host.querySelector<HTMLElement>("[data-project-name]")!;
    expect(text.textContent).toBe("My story");
    expect(text.className).toMatch(/\bfade-edge\b/);
    expect(text.parentElement!.className).not.toMatch(/\bcontrol-overlay\b/);
  });

  it("turns into the focused name field on Rename project, commits on Enter and goes back to text", async () => {
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => render(h(ProjectNameField, null), host!));
    await act(async () => renameProject());
    await settle();
    const input = host.querySelector<HTMLInputElement>("input")!;
    expect(input.getAttribute("aria-label")).toBe("Project name");
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("My story".length);
    expect(calls.started).toBe(1);
    await type(input, "Night shift");
    await key(input, "Enter");
    expect(calls.finished).toEqual(["Night shift"]);
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("[data-project-name]")!.textContent).toBe(
      "Night shift",
    );
  });

  it("goes back to text when Done finishes the naming", async () => {
    host = document.body.appendChild(document.createElement("div"));
    await act(async () => render(h(ProjectNameField, null), host!));
    await act(async () => renameProject());
    await act(async () => finishNaming());
    await settle();
    expect(host.querySelector("input")).toBeNull();
    expect(host.querySelector("[data-project-name]")).not.toBeNull();
  });
});

describe("the project name field's shared naming behaviour", () => {
  it("keeps typing in an input method editor: an Enter that confirms a composition commits nothing", async () => {
    const input = await mount(ProjectNameField);
    await focus(input);
    await type(input, "Night shift");
    await act(async () => {
      input.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await settle();
    expect(document.activeElement).toBe(input);
    expect(calls.finished).toEqual([]);
  });

  it("restores the name when the back gesture closes the naming", async () => {
    const watchers: { onclose: (() => void) | null; destroyed: boolean }[] = [];
    (globalThis as { CloseWatcher?: unknown }).CloseWatcher = class {
      onclose: (() => void) | null = null;
      destroyed = false;
      constructor() {
        watchers.push(this);
      }
      destroy() {
        this.destroyed = true;
      }
    };
    try {
      const input = await mount(ProjectNameField);
      await focus(input);
      await type(input, "Something else");
      expect(watchers).toHaveLength(1);
      await act(async () => watchers[0]!.onclose!());
      await settle();
      expect(calls.finished).toEqual(["My story"]);
      expect(input.value).toBe("My story");
      expect(document.activeElement).not.toBe(input);
      expect(watchers[0]!.destroyed).toBe(true);
    } finally {
      delete (globalThis as { CloseWatcher?: unknown }).CloseWatcher;
    }
  });

  it("discards the draft when Back leaves without CloseWatcher, and keeps the old name", async () => {
    const { discardOnBack } =
      await import("../../src/modules/spark-editor/workspace/nameFieldBack");
    const input = await mount(ProjectNameField);
    await focus(input);
    await type(input, "Something else");
    await act(async () => discardOnBack());
    await settle();
    expect(calls.finished).toEqual(["My story"]);
    expect(input.value).toBe("My story");
    expect(document.activeElement).not.toBe(input);
  });
});
