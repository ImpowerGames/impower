import {
  MessageProtocol,
  sendProtocolMessage,
} from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { DidLoadEditorMessage } from "@impower/spark-editor-protocol/src/protocols/editor/DidLoadEditorMessage";
import { ExecuteEditorCommandMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ExecuteEditorCommandMessage";
import { ChangedEditorBreakpointsMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ChangedEditorBreakpointsMessage";
import { ToggleEditorBreakpointMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ToggleEditorBreakpointMessage";
import { ChangedEditorRoutePinsMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ChangedEditorRoutePinsMessage";
import { ScrolledEditorMessage } from "@impower/spark-editor-protocol/src/protocols/editor/ScrolledEditorMessage";
import { SelectedEditorMessage } from "@impower/spark-editor-protocol/src/protocols/editor/SelectedEditorMessage";
import { DidOpenPaneMessage } from "@impower/spark-editor-protocol/src/protocols/window/DidOpenPaneMessage";
import { ShowDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/window/ShowDocumentMessage";
import { DidChangeGameStateMessage } from "@impower/spark-editor-protocol/src/protocols/preview/GameStateMessage";
import { SkipBeatMessage } from "@impower/spark-editor-protocol/src/protocols/preview/SkipBeatMessage";
import { DidChangeConfigurationMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeConfigurationMessage";
import { SetAnimatePortraitsMessage } from "@impower/spark-engine/src/game/core/classes/messages/SetAnimatePortraitsMessage";
import { EnableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/EnableGameDebugMessage";
import { DisableGameDebugMessage } from "@impower/spark-engine/src/game/core/classes/messages/DisableGameDebugMessage";
import { DidSelectTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidSelectTextDocumentMessage";
import { StartGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/StartGameMessage";
import { CompiledProgramMessage } from "@impower/sparkdown/src/compiler/messages";
import { startSceneDiagnostics } from "@impower/sparkdown/src/compiler/validators";
import { OUTSIDE_EVERY_SCENE_REFUSAL } from "@impower/spark-web-player/src/main/workers/messages/PlayMessage";
import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { programSummary } from "@impower/sparkdown/src/compiler/workspace";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ window: undefined as unknown }));
const downloads = vi.hoisted(() => vi.fn());
vi.mock("../../src/modules/spark-editor/utils/downloadFile", () => ({
  downloadFile: downloads,
}));
vi.mock("../../src/modules/spark-editor/workspace/Workspace", () => ({
  Workspace: {
    fs: {
      writeProjectMetadata: vi.fn(),
      getFiles: async () => ({}),
      getFileUri: (projectId: string, filename: string) =>
        `file://${projectId}/${filename}`,
      getFilename: (uri: string) => uri.split("/").slice(-1).join(""),
      getRelativePath: (projectId: string, uri: string) => {
        const prefix = `file://${projectId}/`;
        return uri.startsWith(prefix)
          ? uri.slice(prefix.length)
          : uri.split("/").slice(-1).join("");
      },
    },
    get window() {
      return current.window;
    },
  },
}));

const layoutMock = vi.hoisted(() => ({
  value: "desktop" as "phone" | "compact" | "desktop",
}));
vi.mock("@impower/impower-ui/layout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@impower/impower-ui/layout")>()),
  useLayout: () => layoutMock.value,
}));

const screenplayProps = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock(
  "@impower/sparkdown-document-views/src/modules/screenplay-preview/SparkdownScreenplayPreview",
  async () => {
    const { h } = await import("preact");
    return {
      default: (props: Record<string, unknown>) => {
        screenplayProps.push(props);
        return h("div", { "data-screenplay-page": "" });
      },
    };
  },
);

vi.mock("../../src/modules/spark-editor/components/preview-bar/PreviewBar", () => ({
  default: () => null,
}));

vi.mock("../../src/modules/spark-editor/components/problems", () => ({
  ProblemsPanel: () => null,
}));

vi.mock("../../src/modules/spark-editor/components/settings", () => ({
  settingsSectionHref: (id: string) => `#settings?section=${id}`,
}));

vi.mock("@impower/impower-ui/components", async () => {
  const { h, createContext } = await import("preact");
  const { useContext } = await import("preact/hooks");
  const { cn } = await import("../../../packages/impower-ui/src/utils/cn");
  const element =
    (tag: string) =>
    ({ asChild: _asChild, variant: _v, size: _s, align: _a, ...props }: Record<string, unknown>) =>
      h(tag, props);
  const Radio = createContext<{ value?: string; onValueChange?: (value: string) => void }>({});
  const icons = [
    "BookmarkIcon",
    "BreakpointIcon",
    "CheckIcon",
    "ChevronDownIcon",
    "CogIcon",
    "ContinueIcon",
    "NextIcon",
    "PauseIcon",
    "PlayIcon",
    "PreviousIcon",
    "ReplayBeatIcon",
    "RestartIcon",
    "ResumeIcon",
    "ScreenplayIcon",
    "SettingsIcon",
    "StepIntoIcon",
    "StepOutIcon",
    "StepOverIcon",
    "StopIcon",
    "TextLinesIcon",
    "VisualIcon",
  ];
  return {
    cn,
    Button: element("button"),
    announce: () => {},
    usePreviewStripFull: () => false,
    SplitPane: ({ start, end }: { start: unknown; end: unknown }) =>
      h("div", {}, start as never, end as never),
    Popover: ({ children }: { children?: unknown }) => h("div", {}, children as never),
    PopoverTrigger: element("div"),
    PopoverContent: element("div"),
    DropdownRoot: element("div"),
    DropdownTrigger: element("div"),
    DropdownContent: element("div"),
    DropdownSeparator: element("hr"),
    DropdownLabel: element("div"),
    DropdownItem: ({ disabled, onSelect, children, ...props }: any) =>
      h(
        "button",
        { ...props, role: "menuitem", disabled, onClick: () => onSelect?.(new Event("select")) },
        children,
      ),
    DropdownCheckboxItem: ({ checked, onCheckedChange, onSelect: _s, children, ...props }: any) =>
      h(
        "button",
        {
          ...props,
          role: "menuitemcheckbox",
          "aria-checked": String(!!checked),
          onClick: () => onCheckedChange?.(!checked),
        },
        children,
      ),
    DropdownRadioGroup: ({ value, onValueChange, label, children }: any) =>
      h(
        Radio.Provider,
        { value: { value, onValueChange } },
        h("div", { role: "group", "aria-label": label }, children),
      ),
    DropdownRadioItem: function RadioItem({ value, children, ...props }: any) {
      const group = useContext(Radio);
      return h(
        "button",
        {
          ...props,
          role: "menuitemradio",
          "aria-checked": String(group.value === value),
          onClick: () => group.onValueChange?.(value),
        },
        children,
      );
    },
    useHoldRepeat: (action: () => void, refused = false) => ({
      pressed: false,
      onPointerDown: () => {},
      onPointerUp: () => {},
      onPointerCancel: () => {},
      onPointerLeave: () => {},
      onClick: () => {
        if (!refused) {
          action();
        }
      },
    }),
    ...Object.fromEntries(icons.map((name) => [name, element("svg")])),
  };
});

const channels = vi.hoisted(() => ({
  all: [] as {
    posted: unknown[];
    sent: [unknown, unknown][];
    responses: [unknown, unknown][];
    listeners: ((e: { data: unknown }) => void)[];
    receive: (message: unknown) => void;
  }[],
}));
vi.mock("@impower/jsonrpc/src/browser/classes/IFrameMessageConnection", () => ({
  IFrameMessageConnection: class {},
}));
vi.mock("@impower/jsonrpc/src/browser/classes/Port1MessageConnection", () => ({
  Port1MessageConnection: class {
    posted: unknown[] = [];
    responses: [unknown, unknown][] = [];
    listeners: ((e: { data: unknown }) => void)[] = [];
    constructor() {
      channels.all.push(this);
    }
    receive(message: unknown) {
      this.listeners.forEach((listener) => listener({ data: message }));
    }
    async connect() {}
    addEventListener(_type: string, listener: (e: { data: unknown }) => void) {
      this.listeners.push(listener);
    }
    removeEventListener() {}
    postMessage(message: unknown) {
      this.posted.push(message);
    }
    sent: [unknown, unknown][] = [];
    async sendRequest(type: unknown, params: unknown) {
      this.sent.push([type, params]);
      return {};
    }
    sendResponse(message: unknown, result: unknown) {
      this.responses.push([message, result]);
    }
  },
}));

import { h, render } from "preact";
import PreviewGame from "../../src/modules/spark-editor/components/preview-game/PreviewGame";
import { Workspace } from "../../src/modules/spark-editor/workspace/Workspace";
import { effect, signal } from "@preact/signals";
import {
  createPlayerPreferenceSync,
  playerUrl,
} from "../../src/modules/spark-editor/components/preview-game/playerPreferences";
import PreviewTopBar from "../../src/modules/spark-editor/components/preview-top-bar/PreviewTopBar";
import PreviewDebugToolbar from "../../src/modules/spark-editor/components/preview-debug-toolbar/PreviewDebugToolbar";
import Preview from "../../src/modules/spark-editor/components/preview/Preview";
import PreviewScreenplay from "../../src/modules/spark-editor/components/preview-screenplay/PreviewScreenplay";
import WorkspacePrint from "../../src/modules/spark-editor/workspace/WorkspacePrint";
import { SCREENPLAY_SETTING_KEYS } from "../../src/modules/spark-editor/workspace/settings/screenplaySettings";
import workspaceSettings, {
  WorkspaceSettings,
} from "../../src/modules/spark-editor/workspace/settings/WorkspaceSettings";
import { WorkspaceConstants } from "../../src/modules/spark-editor/workspace/WorkspaceConstants";
import workspace, {
  savedWorkspaceState,
} from "../../src/modules/spark-editor/workspace/WorkspaceStore";
import WorkspaceWindow, {
  LAUNCH_LIMIT_MS,
  LAUNCH_LIMIT_MESSAGE,
} from "../../src/modules/spark-editor/workspace/WorkspaceWindow";
import { snackbar } from "../../src/modules/spark-editor/utils/snackbar";
import { STEP_REASONS } from "../../src/modules/spark-editor/workspace/stepStates";
import {
  LAUNCH_EVENTS,
  launchPhaseOf,
  type LaunchEvent,
  type LaunchPhase,
} from "../../src/modules/spark-editor/workspace/launchMachine";
import statuses, {
  NO_GAME_STATUSES,
} from "../../src/modules/spark-editor/workspace/statuses/StatusesStore";
import { StopGameMessage } from "@impower/spark-engine/src/game/core/classes/messages/StopGameMessage";
import { ProjectImportError } from "../../src/modules/spark-editor/workspace/projectImport";
import { barPosition } from "../../src/modules/spark-editor/components/preview-bar/barState";
import { downloadProjectZip } from "../../src/modules/spark-editor/utils/downloadProjectZip";

beforeEach(() => {
  window.history.replaceState(null, "", window.location.pathname);
});

const runGame = (win: WorkspaceWindow) => {
  win.connectPlayer();
  win.toggleGameRunning();
  win.syncGameStarted();
};

describe("WorkspaceWindow store transitions", () => {
  let win: WorkspaceWindow;

  beforeEach(() => {
    localStorage.clear();
    win = new WorkspaceWindow(Workspace);
  });

  afterEach(() => {
    win.dispose();
  });

  const selectText = () => {
    const text = document.body.appendChild(document.createElement("p"));
    text.textContent = "Untitled story";
    const range = document.createRange();
    range.selectNodeContents(text);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    return text;
  };

  it("drops the page's text selection when a route change opens the script editor", async () => {
    await win.navigateTo("scripts");
    const text = selectText();
    try {
      expect(document.getSelection()!.type).toBe("Range");
      win.openScript("main.sd");
      expect(window.location.hash).toBe("#story");
      expect(document.getSelection()!.type).toBe("None");
    } finally {
      text.remove();
    }
  });

  it("keeps the text selection when navigating to the route already open", async () => {
    await win.navigateTo("story");
    const text = selectText();
    try {
      await win.navigateTo("story");
      expect(document.getSelection()!.type).toBe("Range");
    } finally {
      document.getSelection()!.removeAllRanges();
      text.remove();
    }
  });

  it("openPane sets the active pane", () => {
    win.openPane("assets");
    expect(workspace.current.pane).toBe("assets");
  });

  it("openPanel sets the active panel for a pane", () => {
    win.openPanel("assets", "urls");
    expect(workspace.current.panes.assets.panel).toBe("urls");
  });

  it("openView sets the view for a pane", () => {
    win.openView("logic", "list");
    expect(workspace.current.panes.logic.view).toBe("list");
  });

  it("openFileEditor opens the editor in the pane/panel derived from the filename", () => {
    win.openFileEditor("dialogue.sd");
    const editor = workspace.current.panes.logic.panels.scripts!.activeEditor;
    expect(editor?.open).toBe(true);
    expect(editor?.filename).toBe("dialogue.sd");
  });

  it("openFileEditor routes main.sd to the logic/main panel", () => {
    win.openFileEditor("main.sd");
    expect(workspace.current.panes.logic.panels.main!.activeEditor?.filename).toBe(
      "main.sd",
    );
  });

  it("getPaneType and getPanelType route a .sdm file to the logic/scripts panel", () => {
    expect(win.getPaneType("scripts/util.sdm")).toBe("logic");
    expect(win.getPanelType("scripts/util.sdm")).toBe("scripts");
    expect(win.getPaneType("main.sdm")).toBe("logic");
    expect(win.getPanelType("main.sdm")).toBe("scripts");
  });

  it("getPaneType and getPanelType keep .sd routing and give other files no pane", () => {
    expect(win.getPaneType("main.sd")).toBe("logic");
    expect(win.getPanelType("main.sd")).toBe("main");
    expect(win.getPaneType("scripts/intro.sd")).toBe("logic");
    expect(win.getPanelType("scripts/intro.sd")).toBe("scripts");
    expect(win.getPaneType("assets/hero.png")).toBeNull();
    expect(win.getPanelType("assets/hero.png")).toBeNull();
    expect(win.getPaneType("assets/sdm")).toBeNull();
    expect(win.getPanelType("assets/sdm")).toBeNull();
  });

  it("openFileEditor opens a .sdm file in the logic/scripts editor", () => {
    win.openFileEditor("scripts/util.sdm");
    const editor = workspace.current.panes.logic.panels.scripts!.activeEditor;
    expect(editor?.open).toBe(true);
    expect(editor?.filename).toBe("scripts/util.sdm");
    expect(win.getActiveEditorForFile("scripts/util.sdm")?.filename).toBe(
      "scripts/util.sdm",
    );
  });

  it("openFileEditor stores the full project-relative path for a nested script", () => {
    win.openFileEditor("chapters/intro.sd");
    const editor = workspace.current.panes.logic.panels.scripts!.activeEditor;
    expect(editor?.open).toBe(true);
    expect(editor?.filename).toBe("chapters/intro.sd");
  });

  it("getActiveEditorForFile distinguishes same-basename scripts in different folders", () => {
    win.openFileEditor("chapters/intro.sd");
    const active = win.getActiveEditorForFile("chapters/intro.sd");
    expect(active?.filename).toBe("chapters/intro.sd");
    expect(active?.uri.endsWith("/chapters/intro.sd")).toBe(true);
    expect(win.getActiveEditorForFile("acts/intro.sd")).toBeUndefined();
  });

  it("showDocument stores the project-relative path of a nested script", () => {
    const projectId = workspace.current.project.id;
    void win.showDocument(`file://${projectId}/scripts/intro.sd`);
    const editor = workspace.current.panes.logic.panels.scripts!.activeEditor;
    expect(editor?.filename).toBe("scripts/intro.sd");
  });

  it("showDocument opens the script it shows, so going to a definition in an unopened script renders it", () => {
    const projectId = workspace.current.project.id;
    win.openRoute("story");
    win.closeFileEditor("Scripts/never-opened.sd");
    expect(workspace.current.panes.logic.panels.scripts?.activeEditor?.open).toBe(false);
    void win.showDocument(`file://${projectId}/Scripts/never-opened.sd`);
    const logic = workspace.current.panes.logic;
    expect(logic.view).toBe("logic-editor");
    expect(logic.panels.scripts?.activeEditor).toMatchObject({
      open: true,
      filename: "Scripts/never-opened.sd",
    });
  });

  it("treats only the project-root main.sd as Main, by path or uri", () => {
    const projectId = workspace.current.project.id;
    expect(win.getPanelType("main.sd")).toBe("main");
    expect(win.getPanelType(`file://${projectId}/main.sd`)).toBe("main");
    expect(win.getPanelType("Scripts/main.sd")).toBe("scripts");
    expect(win.getPanelType(`file://${projectId}/Scripts/main.sd`)).toBe("scripts");
  });

  it("showDocument keeps main.sd in the logic/main panel", () => {
    const projectId = workspace.current.project.id;
    void win.showDocument(`file://${projectId}/main.sd`);
    expect(workspace.current.panes.logic.panels.main!.activeEditor?.filename).toBe(
      "main.sd",
    );
  });

  it("showDocument resolves with success for a script and failure for a file with no editor", async () => {
    const projectId = workspace.current.project.id;
    await expect(
      win.showDocument(`file://${projectId}/scripts/intro.sd`, {
        start: { line: 1, character: 0 },
        end: { line: 1, character: 0 },
      }),
    ).resolves.toEqual({ success: true });
    await expect(
      win.showDocument(`file://${projectId}/assets/hero.png`),
    ).resolves.toEqual({ success: false });
  });

  it("showDocument refuses a uri outside the project and leaves the caret the editor reported", async () => {
    const projectId = workspace.current.project.id;
    const caret = { start: { line: 7, character: 13 }, end: { line: 7, character: 13 } };
    await win.showDocument(`file://${projectId}/main.sd`, caret);
    const selects: unknown[] = [];
    const hear = (e: Event) => {
      const message = (e as CustomEvent).detail;
      if (message?.method === "editor/select") selects.push(message.params);
    };
    window.addEventListener(MessageProtocol.event, hear);
    await expect(
      win.showDocument("file://main.sd", {
        start: { line: 1, character: 0 },
        end: { line: 1, character: 0 },
      }),
    ).resolves.toEqual({ success: false });
    window.removeEventListener(MessageProtocol.event, hear);
    expect(selects).toEqual([]);
    expect(
      workspace.current.panes.logic.panels.main!.activeEditor?.selectedRange,
    ).toEqual(caret);
  });

  it("answers a window/showDocument request with its response", async () => {
    const projectId = workspace.current.project.id;
    const responses: unknown[] = [];
    const listener = (e: Event) => {
      if (
        e instanceof CustomEvent &&
        ShowDocumentMessage.type.isResponse(e.detail)
      ) {
        responses.push(e.detail);
      }
    };
    window.addEventListener(MessageProtocol.event, listener);
    try {
      const request = ShowDocumentMessage.type.request({
        uri: `file://${projectId}/scripts/intro.sd`,
      });
      sendProtocolMessage(request);
      await vi.waitFor(() =>
        expect(responses).toEqual([
          expect.objectContaining({
            id: request.id,
            result: { success: true },
          }),
        ]),
      );
    } finally {
      window.removeEventListener(MessageProtocol.event, listener);
    }
  });

  it("brings the script on screen for a window/showDocument request made from another route", async () => {
    const projectId = workspace.current.project.id;
    win.navigateTo("assets");
    expect(workspace.current.pane).toBe("assets");
    const at = { line: 4, character: 0 };
    const request = ShowDocumentMessage.type.request({
      uri: `file://${projectId}/scripts/chapter.sd`,
      selection: { start: at, end: at },
    });
    sendProtocolMessage(request);
    await vi.waitFor(() => expect(window.location.hash).toBe("#story"));
    expect(workspace.current.pane).toBe("logic");
    expect(win.getActiveEditorForPane("logic")?.filename).toBe(
      "scripts/chapter.sd",
    );
    expect(
      workspace.current.panes.logic.panels.scripts!.activeEditor?.selectedRange,
    ).toEqual({ start: at, end: at });
  });

  it("closeFileEditor by nested path closes that editor", () => {
    win.openFileEditor("chapters/intro.sd");
    win.closeFileEditor("chapters/intro.sd");
    expect(
      workspace.current.panes.logic.panels.scripts!.activeEditor?.open,
    ).toBe(false);
  });

  it("closeFileEditor marks the editor closed", () => {
    win.openFileEditor("dialogue.sd");
    win.closeFileEditor("dialogue.sd");
    expect(
      workspace.current.panes.logic.panels.scripts!.activeEditor?.open,
    ).toBe(false);
  });

  it("expandPreviewPane / collapsePreviewPane toggle preview.revealed", () => {
    win.expandPreviewPane();
    expect(workspace.current.preview.revealed).toBe(true);
    win.collapsePreviewPane();
    expect(workspace.current.preview.revealed).toBe(false);
  });

  it("openPane updates the store without broadcasting a (dead) protocol event", () => {
    const received: unknown[] = [];
    const listener = (e: Event) => {
      if (e instanceof CustomEvent && DidOpenPaneMessage.type.is(e.detail)) {
        received.push(e.detail);
      }
    };
    window.addEventListener(MessageProtocol.event, listener);
    win.openPane("share");
    window.removeEventListener(MessageProtocol.event, listener);
    expect(workspace.current.pane).toBe("share");
    expect(received).toHaveLength(0);
  });

  it("folds an inbound ScrolledEditor protocol event into the store", () => {
    const visibleRange = {
      start: { line: 3, character: 0 },
      end: { line: 9, character: 0 },
    };
    window.dispatchEvent(
      new CustomEvent(MessageProtocol.event, {
        detail: ScrolledEditorMessage.type.notification({
          textDocument: { uri: "file:///project/dialogue.sd" },
          visibleRange,
        }),
      }),
    );
    expect(
      workspace.current.panes.logic.panels.scripts!.activeEditor?.visibleRange,
    ).toEqual(visibleRange);
  });

  describe("finishing script editing", () => {
    it("returns an editing script to reading", () => {
      workspace.scriptMode.value = "editing";
      win.finishEditing();
      expect(workspace.scriptMode.value).toBe("reading");
    });

    it("gives up the script's focus before the script returns to reading", () => {
      const root = document.body.appendChild(document.createElement("div"));
      root.className = "sparkdown-script-editor-root";
      const content = root.appendChild(document.createElement("div"));
      content.className = "cm-content";
      content.contentEditable = "true";
      content.tabIndex = 0;
      content.focus();
      workspace.scriptMode.value = "editing";
      const modeAtBlur: string[] = [];
      content.addEventListener("focusout", () =>
        modeAtBlur.push(workspace.scriptMode.peek()),
      );

      win.finishEditing();

      expect(modeAtBlur).toEqual(["editing"]);
      expect(document.activeElement).toBe(document.body);
      expect(workspace.scriptMode.value).toBe("reading");
      root.remove();
    });

    it("leaves focus outside the script where it is", () => {
      const field = document.body.appendChild(document.createElement("input"));
      field.focus();
      workspace.scriptMode.value = "editing";

      win.finishEditing();

      expect(document.activeElement).toBe(field);
      expect(workspace.scriptMode.value).toBe("reading");
      field.remove();
    });

    it("changes nothing and notifies nothing while reading", () => {
      workspace.scriptMode.value = "reading";
      const before = workspace.current;
      let notified = 0;
      const stop = effect(() => {
        void workspace.scriptMode.value;
        void workspace.state.value;
        notified += 1;
      });
      win.finishEditing();
      win.finishEditing();
      stop();
      expect(notified).toBe(1);
      expect(workspace.scriptMode.value).toBe("reading");
      expect(workspace.current).toBe(before);
    });
  });

  describe("project name editing", () => {
    it("startEditingProjectName flags the screen", () => {
      win.startEditingProjectName();
      expect(workspace.current.screen.editingName).toBe(true);
    });

    it("finishEditingProjectName with an unchanged name clears the flag without persisting", async () => {
      const id = workspace.current.project.id;
      workspace.current = {
        ...workspace.current,
        project: { ...workspace.current.project, id, name: "Same" },
      };
      const changed = await win.finishEditingProjectName("Same");
      expect(changed).toBe(false);
      expect(workspace.current.screen.editingName).toBe(false);
    });

    it("finishEditingProjectName persists a changed name (regression: previousName captured before update)", async () => {
      const id = workspace.current.project.id;
      const write = vi.mocked(Workspace.fs.writeProjectMetadata);
      write.mockClear();
      workspace.current = {
        ...workspace.current,
        project: { ...workspace.current.project, id, name: "Old" },
      };
      const changed = await win.finishEditingProjectName("New");
      expect(changed).toBe(true);
      expect(workspace.current.project.name).toBe("New");
      expect(write).toHaveBeenCalledWith(id, "name", "New");
    });

    it("an empty or blank commit restores the previous name without persisting", async () => {
      const write = vi.mocked(Workspace.fs.writeProjectMetadata);
      write.mockClear();
      workspace.current = {
        ...workspace.current,
        project: { ...workspace.current.project, name: "My story" },
      };
      win.startEditingProjectName();
      expect(await win.finishEditingProjectName("")).toBe(false);
      expect(workspace.current.project.name).toBe("My story");
      expect(await win.finishEditingProjectName("   ")).toBe(false);
      expect(workspace.current.project.name).toBe("My story");
      expect(workspace.current.screen.editingName).toBe(false);
      expect(write).not.toHaveBeenCalled();
    });

    it("an empty commit on a project with no name yet takes the default name", async () => {
      workspace.current = {
        ...workspace.current,
        project: { ...workspace.current.project, name: undefined },
      };
      await win.finishEditingProjectName("");
      expect(workspace.current.project.name).toBe("Untitled story");
      expect(WorkspaceConstants.DEFAULT_PROJECT_NAME).toBe("Untitled story");
    });

    it("a committed name is what Export Project downloads the zip as", async () => {
      const zip = new Uint8Array([1, 2, 3]);
      vi.spyOn(win, "exportLocalProject").mockResolvedValue(zip as never);
      current.window = win;
      downloads.mockClear();
      try {
        await win.finishEditingProjectName("My story");
        expect(await downloadProjectZip()).toBe(true);
        expect(downloads).toHaveBeenCalledTimes(1);
        expect(downloads.mock.calls[0]![0]).toBe("My story.zip");
        expect(downloads.mock.calls[0]![2]).toBe(zip);
        await win.finishEditingProjectName("");
        await downloadProjectZip();
        expect(downloads.mock.calls[1]![0]).toBe("My story.zip");
      } finally {
        current.window = undefined;
      }
    });
  });

  describe("the desktop shell", () => {
    it("keeps the rail width for the project and resets it to the default", async () => {
      win.setRailWidth(300);
      expect(workspace.current.shell?.railWidth).toBe(300);
      await new Promise((resolve) => setTimeout(resolve, 350));
      const id = workspace.current.project.id;
      const cached = JSON.parse(
        localStorage.getItem(
          WorkspaceConstants.WORKSPACE_STATE_STORAGE_KEY_PREFIX + id,
        )!,
      );
      expect(cached.shell.railWidth).toBe(300);
      win.setRailWidth(undefined);
      expect(workspace.current.shell?.railWidth).toBeUndefined();
    });

    it("keeps each script's collapsed outline scenes across a reload", async () => {
      const uri = "file://outline/main.sd";
      win.setOutlineSceneCollapsed(uri, "harbor#0", true);
      win.setOutlineSceneCollapsed(uri, "harbor#0", true);
      win.setOutlineSceneCollapsed("file://outline/other.sd", "dock#0", true);
      expect(workspace.current.outline?.collapsed?.[uri]).toEqual(["harbor#0"]);
      await new Promise((resolve) => setTimeout(resolve, 350));
      localStorage.setItem(
        WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY,
        workspace.current.project.id ?? "",
      );
      const reloaded = savedWorkspaceState();
      expect(reloaded.outline?.collapsed).toEqual({
        [uri]: ["harbor#0"],
        "file://outline/other.sd": ["dock#0"],
      });
      win.setOutlineSceneCollapsed(uri, "harbor#0", false);
      expect(workspace.current.outline?.collapsed).toEqual({
        "file://outline/other.sd": ["dock#0"],
      });
    });

    it("keeps the compact rail for the project and resets it", async () => {
      win.setRailCompactWidth(76);
      expect(workspace.current.shell?.railCompactWidth).toBe(76);
      await new Promise((resolve) => setTimeout(resolve, 350));
      const id = workspace.current.project.id;
      const cached = JSON.parse(
        localStorage.getItem(
          WorkspaceConstants.WORKSPACE_STATE_STORAGE_KEY_PREFIX + id,
        )!,
      );
      expect(cached.shell.railCompactWidth).toBe(76);
      win.setRailCompactWidth(undefined);
      expect(workspace.current.shell?.railCompactWidth).toBeUndefined();
    });

    it("switches the page in the same call, through no view transition, for a link and for a hash change", () => {
      const doc = document as { startViewTransition?: unknown };
      const had = { matchMedia: window.matchMedia, startViewTransition: doc.startViewTransition };
      const start = vi.fn((update: () => unknown) => {
        void update();
        const done = Promise.resolve();
        return { ready: done, updateCallbackDone: done, finished: done };
      });
      window.matchMedia = ((query: string) => ({ matches: false, media: query })) as unknown as typeof window.matchMedia;
      doc.startViewTransition = start;
      try {
        win.navigateTo("story");
        win.navigateTo("assets");
        expect(window.location.hash).toBe("#assets");
        expect(workspace.current.pane).toBe("assets");
        window.history.pushState(window.history.state, "", "#share");
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        expect(workspace.current.pane).toBe("share");
        expect(start).not.toHaveBeenCalled();
      } finally {
        window.matchMedia = had.matchMedia;
        doc.startViewTransition = had.startViewTransition;
      }
    });

    it("writes the current route into the location hash", () => {
      win.openView("logic", "list");
      win.openPanel("logic", "main");
      win.openPane("logic");
      expect(window.location.hash).toBe("#story");
      win.openPane("assets");
      expect(window.location.hash).toBe("#assets");
      win.openPane("share");
      expect(window.location.hash).toBe("#share");
      win.openView("logic", "scripts");
      win.openPane("logic");
      expect(window.location.hash).toBe("#scripts");
    });

    it("opens a script from the Scripts page on write, and Main as the main editor", () => {
      win.navigateTo("scripts");
      win.openScript("Scripts/intro.sd");
      expect(window.location.hash).toBe("#story");
      const logic = workspace.current.panes.logic;
      expect(logic.view).toBe("logic-editor");
      expect(logic.panel).toBe("scripts");
      expect(logic.panels.scripts?.activeEditor).toMatchObject({
        open: true,
        filename: "Scripts/intro.sd",
      });
      win.navigateTo("scripts");
      win.openScript("main.sd");
      expect(window.location.hash).toBe("#story");
      expect(workspace.current.panes.logic.view).toBe("list");
      expect(workspace.current.panes.logic.panel).toBe("main");
    });

    it("opens a new script on write in Edit mode and focuses its editor once the editor has loaded it", async () => {
      const projectId = workspace.current.project.id;
      const uri = `file://${projectId}/Scripts/Untitled script.sd`;
      const commands: unknown[] = [];
      const hear = (e: Event) => {
        const message = (e as CustomEvent).detail;
        if (ExecuteEditorCommandMessage.type.isRequest(message)) commands.push(message.params);
      };
      window.addEventListener(MessageProtocol.event, hear);
      try {
        workspace.scriptMode.value = "reading";
        win.navigateTo("scripts");
        const writing = win.writeScript("Scripts/Untitled script.sd");
        expect(window.location.hash).toBe("#story");
        expect(workspace.current.panes.logic.panels.scripts?.activeEditor).toMatchObject({
          open: true,
          filename: "Scripts/Untitled script.sd",
        });
        expect(commands).toEqual([]);
        sendProtocolMessage(
          DidLoadEditorMessage.type.notification({ textDocument: { uri, version: 1 } }),
        );
        await writing;
        expect(workspace.scriptMode.value).toBe("editing");
        expect(commands).toEqual([{ textDocument: { uri }, command: "focusOnScreen" }]);
      } finally {
        window.removeEventListener(MessageProtocol.event, hear);
        workspace.scriptMode.value = "reading";
      }
    });

    it("browses the scripts from either editor; a script's Back returns to the Scripts page and Back to story to that script", () => {
      win.navigateTo("story");
      win.browseScripts();
      expect(window.location.hash).toBe("#scripts");
      expect(workspace.current.panes.logic.view).toBe("scripts");
      win.openScript("Scripts/intro.sd");
      expect(window.location.hash).toBe("#story");
      win.browseScripts();
      expect(window.location.hash).toBe("#scripts");
      expect(workspace.current.panes.logic.view).toBe("scripts");
      win.navigateTo("story");
      expect(workspace.current.panes.logic.view).toBe("logic-editor");
      expect(workspace.current.panes.logic.panel).toBe("scripts");
      expect(workspace.current.panes.logic.panels.scripts?.activeEditor).toMatchObject({
        open: true,
        filename: "Scripts/intro.sd",
      });
    });

    it("opens a nested script named main.sd as a script, not as the entry script", () => {
      win.navigateTo("scripts");
      win.openScript("Scripts/main.sd");
      expect(workspace.current.panes.logic.view).toBe("logic-editor");
      expect(workspace.current.panes.logic.panel).toBe("scripts");
      expect(workspace.current.panes.logic.panels.scripts?.activeEditor?.filename).toBe(
        "Scripts/main.sd",
      );
    });

    it("keeps the Scripts page's sort and folder in the project's state", () => {
      win.setListState({ scriptsSort: "modified-desc" });
      win.setListState({ scriptsFolder: "Scripts/Drafts" });
      expect(workspace.current.lists).toEqual({
        scriptsSort: "modified-desc",
        scriptsFolder: "Scripts/Drafts",
      });
    });

    it("navigates by pushing a history entry, and follows the hash back", async () => {
      const length = window.history.length;
      win.navigateTo("assets");
      expect(window.location.hash).toBe("#assets");
      expect(window.history.length).toBe(length + 1);
      expect(workspace.current.pane).toBe("assets");
      window.history.replaceState(null, "", "#share");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
      expect(workspace.current.pane).toBe("share");
    });

    it("opens settings on #settings over the current pane and returns on close", () => {
      win.openPane("assets");
      win.navigateTo("settings");
      expect(workspace.current.screen.settingsOpen).toBe(true);
      expect(workspace.current.pane).toBe("assets");
      expect(window.location.hash).toBe("#settings");
      win.closeSettings();
      expect(workspace.current.screen.settingsOpen).toBe(false);
      expect(window.location.hash).toBe("#assets");
    });

    it("leaves the hash alone for a change that does not move the route", () => {
      window.history.pushState(null, "", "#settings");
      win.setAppMenuOpen(true);
      win.setAppMenuOpen(false);
      expect(window.location.hash).toBe("#settings");
    });

    it("opens the writing tools, moves between their views and closes them", () => {
      win.setAppMenuOpen(true);
      win.openWritingTools();
      expect(workspace.current.screen.appMenuOpen).toBe(false);
      expect(workspace.current.screen.writingTools).toEqual({ view: "menu", fromMenu: false });
      win.showWritingToolsView("shortcuts");
      expect(workspace.current.screen.writingTools).toEqual({ view: "shortcuts", fromMenu: true });
      win.showWritingToolsView("menu");
      expect(workspace.current.screen.writingTools).toEqual({ view: "menu", fromMenu: false });
      win.closeWritingTools();
      expect(workspace.current.screen.writingTools).toBeUndefined();
      win.showWritingToolsView("guide");
      expect(workspace.current.screen.writingTools).toBeUndefined();
    });

    it("reads by default, edits from Edit and reads again from Done", () => {
      const commands = vi.spyOn(win, "executeEditorCommand");
      expect(workspace.scriptMode.value).toBe("reading");

      win.startEditing("main.sd");
      expect(workspace.scriptMode.value).toBe("editing");
      expect(commands).toHaveBeenCalledWith("main.sd", "focusOnScreen");

      win.finishEditing();
      expect(workspace.scriptMode.value).toBe("reading");
    });

    it("counts each panel standing in the keyboard's place while it is registered", () => {
      const removeTools = workspace.addKeyboardPanel({ heading: true });
      const removeSearch = workspace.addKeyboardPanel({ heading: false });
      expect(workspace.keyboardPanels.value).toHaveLength(2);
      expect(workspace.keyboardPanels.value.some((p) => p.heading)).toBe(true);

      removeTools();
      expect(workspace.keyboardPanels.value).toEqual([{ heading: false }]);
      removeSearch();
      expect(workspace.keyboardPanels.value).toEqual([]);
    });

    it("opens the Sparkdown guide on its own from another route, and closes it on leaving Write", () => {
      win.navigateTo("assets");
      win.openSparkdownGuide();
      expect(window.location.hash).toBe("#story");
      expect(workspace.current.pane).toBe("logic");
      expect(workspace.current.screen.writingTools).toEqual({ view: "guide", fromMenu: false });
      win.navigateTo("share");
      expect(workspace.current.screen.writingTools).toBeUndefined();
    });

    it("opens the route a deep link names, and maps a legacy name onto its route", () => {
      win.dispose();
      window.history.replaceState(null, "", "#assets");
      win = new WorkspaceWindow(Workspace);
      expect(workspace.current.pane).toBe("assets");
      expect(window.location.hash).toBe("#assets");
    });

    const withStoreRestored = async (run: () => void | Promise<void>) => {
      const before = workspace.current;
      try {
        await run();
      } finally {
        await new Promise((resolve) => setTimeout(resolve, 350));
        workspace.current = before;
        localStorage.clear();
      }
    };

    it.each([
      ["#write", "#story"],
      ["#logic", "#story"],
      ["#main", "#story"],
      ["#collection", "#assets"],
      ["#project", "#settings"],
      ["#project?section=save-settings", "#settings?section=save-settings"],
    ])("opens the old name %s on load and rewrites the address bar to %s", (old, current) =>
      withStoreRestored(() => {
        win.dispose();
        window.history.replaceState(null, "", old);
        win = new WorkspaceWindow(Workspace);
        expect(window.location.hash).toBe(current);
        expect(workspace.current.screen.settingsOpen).toBe(current.startsWith("#settings"));
      }),
    );

    it.each([
      ["#collection", "#assets"],
      ["#project?section=file-types", "#settings?section=file-types"],
      ["#write", "#story"],
    ])("follows the old name %s typed into the address bar and rewrites it to %s", (old, current) =>
      withStoreRestored(async () => {
        window.history.pushState(null, "", old);
        window.dispatchEvent(new HashChangeEvent("hashchange"));
        await vi.waitFor(() => expect(window.location.hash).toBe(current));
      }),
    );

    it("keeps a settings deep link's section in the hash while it opens the page", () => {
      win.dispose();
      window.history.replaceState(null, "", "#settings?section=save-settings");
      win = new WorkspaceWindow(Workspace);
      expect(workspace.current.screen.settingsOpen).toBe(true);
      expect(window.location.hash).toBe("#settings?section=save-settings");
    });

    it("navigates to a settings section, telling an open settings page to land on it", () => {
      const landed = vi.fn();
      window.addEventListener("hashchange", landed);
      try {
        win.closeSettings();
        win.navigateTo("settings", "save-settings");
        expect(workspace.current.screen.settingsOpen).toBe(true);
        expect(window.location.hash).toBe("#settings?section=save-settings");
        expect(landed).not.toHaveBeenCalled();
        window.history.replaceState(null, "", "#settings");
        win.navigateTo("settings", "save-settings");
        expect(window.location.hash).toBe("#settings?section=save-settings");
        expect(landed).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener("hashchange", landed);
      }
    });
  });

  describe("replacing the project from a backup", () => {
    const fs = Workspace.fs as unknown as Record<string, unknown>;
    let project: typeof workspace.current.project;

    beforeEach(() => {
      project = workspace.current.project;
      const id = workspace.current.project.id || "local";
      workspace.current = {
        ...workspace.current,
        project: { ...workspace.current.project, id, name: "Raffles" },
      };
      fs.getFiles = vi.fn(async () =>
        Object.fromEntries(
          [
            ".name",
            ".folders",
            ".vscode/settings.json",
            "main.sd",
            "scripts/act1.sd",
            "scripts/util.sdm",
            "images/cover.png",
            "audio/theme.mp3",
            ".layout",
            ".drafts/scene.sd",
            ".images/cover.png",
          ].map((path) => [`file://${id}/${path}`, { uri: `file://${id}/${path}` }]),
        ),
      );
    });

    afterEach(() => {
      delete fs.getFiles;
      workspace.replaceProject.value = null;
      workspace.current = { ...workspace.current, project };
    });

    it("asks before importing, counting every script and asset the replace removes, dot folders included", async () => {
      const importing = vi
        .spyOn(win, "importLocalProject")
        .mockResolvedValue(undefined);
      await win.requestProjectReplace(new File(["zip"], "backup.zip"));
      expect(workspace.replaceProject.value).toEqual({
        fileName: "backup.zip",
        projectName: "Raffles",
        scripts: 4,
        assets: 3,
      });
      expect(importing).not.toHaveBeenCalled();
    });

    it("imports the chosen backup only once the writer confirms", async () => {
      const importing = vi
        .spyOn(win, "importLocalProject")
        .mockResolvedValue(undefined);
      const file = Object.assign(new File(["zip"], "backup.zip"), {
        arrayBuffer: async () => new TextEncoder().encode("zip").buffer,
      });
      await win.requestProjectReplace(file);
      await win.confirmProjectReplace();
      expect(workspace.replaceProject.value).toBeNull();
      expect(importing).toHaveBeenCalledTimes(1);
      expect(importing.mock.calls[0]![0]).toBe("backup.zip");
      expect(new TextDecoder().decode(await importing.mock.calls[0]![1])).toBe("zip");
    });

    it("does not replace the project while an upload batch is still writing, and does once it has finished", async () => {
      const importing = vi.spyOn(win, "importLocalProject").mockResolvedValue(undefined);
      const { startUploads, updateUpload } = await import("../../src/modules/spark-editor/workspace/uploadSession");
      const ids = startUploads(["a.wav", "b.wav"]);
      updateUpload(ids[0]!, { state: "working" });
      try {
        await win.requestProjectReplace(
          Object.assign(new File(["zip"], "backup.zip"), { arrayBuffer: async () => new ArrayBuffer(3) }),
        );
        await win.confirmProjectReplace();
        expect(importing).not.toHaveBeenCalled();
        expect(workspace.replaceProject.value).not.toBeNull();
        for (const id of ids) updateUpload(id, { state: "added", path: "Assets/Audio/x.wav" });
        await win.confirmProjectReplace();
        expect(importing).toHaveBeenCalledTimes(1);
        expect(workspace.replaceProject.value).toBeNull();
      } finally {
        workspace.uploads.value = [];
      }
    });

    it("does not replace while a batch is still finishing after its rows read added", async () => {
      const importing = vi.spyOn(win, "importLocalProject").mockResolvedValue(undefined);
      workspace.uploadBatches.value = 1;
      try {
        await win.requestProjectReplace(Object.assign(new File(["zip"], "backup.zip"), { arrayBuffer: async () => new ArrayBuffer(3) }));
        await win.confirmProjectReplace();
        expect(importing).not.toHaveBeenCalled();
        workspace.uploadBatches.value = 0;
        await win.confirmProjectReplace();
        expect(importing).toHaveBeenCalledTimes(1);
      } finally {
        workspace.uploadBatches.value = 0;
      }
    });

    it("keeps the project marked as being replaced for the whole import, whatever the storage status reads", async () => {
      const { projectReplacing } = await import("../../src/modules/spark-editor/workspace/uploadSession");
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const importing = vi.spyOn(win, "importLocalProject").mockImplementation(async () => {
        await held;
      });
      await win.requestProjectReplace(Object.assign(new File(["zip"], "backup.zip"), { arrayBuffer: async () => new ArrayBuffer(3) }));
      const confirming = win.confirmProjectReplace();
      await vi.waitFor(() => expect(importing).toHaveBeenCalledTimes(1));
      workspace.current = { ...workspace.current, storage: { ...workspace.current.storage, status: "cached" } };
      expect(projectReplacing()).toBe(true);
      release();
      await confirming;
      expect(projectReplacing()).toBe(false);
    });

    it.each([
      ["the import refuses the backup", async () => {
        throw new ProjectImportError({ reason: "no_main_script" });
      }, async () => new ArrayBuffer(3)],
      ["the import fails to save", async () => {
        throw new ProjectImportError({ reason: "storage" });
      }, async () => new ArrayBuffer(3)],
      ["the backup's bytes cannot be read", async () => ({ leftOut: { count: 0, folders: [] } }), async () => {
        throw new Error("NotReadableError");
      }],
    ] as const)("clears the replace mark when %s", async (_case, writeProjectZip, arrayBuffer) => {
      const { projectReplacing } = await import("../../src/modules/spark-editor/workspace/uploadSession");
      workspace.current = { ...workspace.current, storage: { status: "cached" } };
      fs.writeProjectZip = vi.fn(writeProjectZip);
      try {
        await win.requestProjectReplace(Object.assign(new File(["zip"], "backup.zip"), { arrayBuffer }));
        await win.confirmProjectReplace();
        expect(projectReplacing()).toBe(false);
      } finally {
        delete fs.writeProjectZip;
      }
    });

    it("refuses a second replace while one is importing, and keeps the mark until the first one finishes", async () => {
      const { projectReplacing } = await import("../../src/modules/spark-editor/workspace/uploadSession");
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const importing = vi.spyOn(win, "importLocalProject").mockImplementation(async () => {
        await held;
      });
      const backup = (name: string) => Object.assign(new File(["zip"], name), { arrayBuffer: async () => new ArrayBuffer(3) });
      await win.requestProjectReplace(backup("a.zip"));
      const first = win.confirmProjectReplace();
      await vi.waitFor(() => expect(importing).toHaveBeenCalledTimes(1));
      await win.requestProjectReplace(backup("b.zip"));
      await win.confirmProjectReplace();
      expect(importing).toHaveBeenCalledTimes(1);
      expect(projectReplacing()).toBe(true);
      expect(workspace.replaceProject.value).toMatchObject({ fileName: "b.zip" });
      release();
      await first;
      expect(projectReplacing()).toBe(false);
      win.cancelProjectReplace();
    });

    it("counts again what the replace removes once a batch that was still writing has finished", async () => {
      await win.requestProjectReplace(new File(["zip"], "backup.zip"));
      expect(workspace.replaceProject.value).toMatchObject({ scripts: 4, assets: 3 });
      const id = workspace.current.project.id || "local";
      const listed = await (fs.getFiles as () => Promise<Record<string, unknown>>)();
      fs.getFiles = vi.fn(async () => ({ ...listed, [`file://${id}/Assets/Audio/new.wav`]: {} }));
      await win.refreshProjectReplace();
      expect(workspace.replaceProject.value).toMatchObject({ fileName: "backup.zip", scripts: 4, assets: 4 });
      win.cancelProjectReplace();
      await win.refreshProjectReplace();
      expect(workspace.replaceProject.value).toBeNull();
    });

    it("marks the project as being replaced from the moment the writer confirms, before the backup's bytes are read", async () => {
      workspace.current = { ...workspace.current, storage: { status: "cached" } };
      let release: (data: ArrayBuffer) => void = () => {};
      const bytes = new Promise<ArrayBuffer>((resolve) => {
        release = resolve;
      });
      const file = Object.assign(new File(["zip"], "backup.zip"), { arrayBuffer: () => bytes });
      fs.writeProjectZip = vi.fn(async () => {
        throw new ProjectImportError({ reason: "no_main_script" });
      });
      try {
        await win.requestProjectReplace(file);
        const confirming = win.confirmProjectReplace();
        await Promise.resolve();
        expect(workspace.current.storage.status).toBe("importing");
        release(new ArrayBuffer(0));
        await confirming;
        expect(workspace.current.storage.status).toBe("cached");
      } finally {
        delete fs.writeProjectZip;
      }
    });

    it.each([
      ["no_main_script", "cached"],
      ["several_main_scripts", "cached"],
      ["unreadable_zip", "cached"],
      ["storage", "import_error"],
    ] as const)(
      "records a %s import failure with the file name and leaves the save status %s",
      async (reason, status) => {
        workspace.current = { ...workspace.current, storage: { status: "cached" } };
        fs.writeProjectZip = vi.fn(async () => {
          throw new ProjectImportError({ reason });
        });
        try {
          await win.importLocalProject("backup.zip", new ArrayBuffer(0));
          expect(workspace.current.storage.status).toBe(status);
          expect(workspace.current.storage.importOutcome).toEqual({
            status: "failed",
            fileName: "backup.zip",
            reason,
          });
        } finally {
          delete fs.writeProjectZip;
        }
      },
    );

    it.each([
      [true, "cached"],
      [false, "import_error"],
    ] as const)(
      "records a failed save's rollback and, when it was complete is %s, leaves the save status %s",
      async (complete, status) => {
        workspace.current = { ...workspace.current, storage: { status: "cached" } };
        const rollback = { complete, failed: complete ? [] : ["main.sd"], kept: [] };
        fs.writeProjectZip = vi.fn(async () => {
          throw new ProjectImportError({ reason: "storage", rollback });
        });
        try {
          await win.importLocalProject("backup.zip", new ArrayBuffer(0));
          expect(workspace.current.storage.status).toBe(status);
          expect(workspace.current.storage.importOutcome).toEqual({
            status: "failed",
            fileName: "backup.zip",
            reason: "storage",
            rollback,
          });
        } finally {
          delete fs.writeProjectZip;
        }
      },
    );
  });
});

const PREVIEW_DEFAULTS = {
  previewMode: "game",
  previewFollowsCursor: true,
  previewFollowsPlayed: true,
  previewIdleAnimations: true,
  previewTypingPauses: false,
  previewScreenplaySync: true,
  screenplayPaper: "paper",
  screenplayPaperTexture: false,
} as const;

const resetPreviewPreferences = () => {
  for (const [key, value] of Object.entries(PREVIEW_DEFAULTS)) {
    workspaceSettings.setPreference(key as keyof typeof PREVIEW_DEFAULTS, value);
  }
  localStorage.clear();
};

const isPlayerPreference = (message: unknown) =>
  SetAnimatePortraitsMessage.type.is(message) ||
  EnableGameDebugMessage.type.is(message) ||
  DisableGameDebugMessage.type.is(message);

const describePlayerPreference = (message: unknown) => {
  if (SetAnimatePortraitsMessage.type.is(message)) {
    return `idle animations ${(message as SetAnimatePortraitsMessage.Request).params.enabled ? "on" : "off"}`;
  }
  return EnableGameDebugMessage.type.is(message)
    ? "typing pauses on"
    : "typing pauses off";
};

describe("Preview preferences", () => {
  let windows: WorkspaceWindow[] = [];

  const load = () => {
    const win = new WorkspaceWindow(Workspace);
    windows.push(win);
    return win;
  };

  beforeEach(() => {
    resetPreviewPreferences();
  });

  afterEach(() => {
    windows.forEach((win) => win.dispose());
    windows = [];
    resetPreviewPreferences();
  });

  it("keeps the viewing mode as a per-user preference that survives a reload in another project", () => {
    localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
    load().setPreviewMode("screenplay");
    expect(workspaceSettings.preferences.value.previewMode).toBe("screenplay");
    const reloaded = new WorkspaceSettings(signal("b"));
    expect(reloaded.preferences.value.previewMode).toBe("screenplay");
    reloaded.dispose();
  });

  it("stops a running game when the viewing mode changes", () => {
    const win = load();
    runGame(win);
    expect(workspace.current.preview.modes.game.running).toBe(true);
    win.setPreviewMode("screenplay");
    expect(workspace.current.preview.modes.game.running).toBe(false);
  });

  it("keeps a running game when the viewing mode moves between Visual Novel and Interactive Fiction", () => {
    const win = load();
    runGame(win);
    win.setPreviewMode("textstream");
    expect(workspaceSettings.preferences.value.previewMode).toBe("textstream");
    expect(workspace.current.preview.modes.game.running).toBe(true);
    win.setPreviewMode("game");
    expect(workspace.current.preview.modes.game.running).toBe(true);
    win.setPreviewMode("textstream");
    win.setPreviewMode("screenplay");
    expect(workspace.current.preview.modes.game.running).toBe(false);
  });

  it("keeps the quick toggles across a reload", () => {
    workspaceSettings.setPreference("previewIdleAnimations", false);
    workspaceSettings.setPreference("previewTypingPauses", true);
    const reloaded = new WorkspaceSettings(signal("local"));
    expect(reloaded.preferences.value.previewIdleAnimations).toBe(false);
    expect(reloaded.preferences.value.previewTypingPauses).toBe(true);
    reloaded.dispose();
  });

  describe("a connecting player", () => {
    const connected = (type: "game" | "screenplay") => ({
      jsonrpc: "2.0",
      method: "preview/connected",
      params: { type },
    });

    it("hears idle animations and typing pauses when it connects, and every later change", () => {
      workspaceSettings.setPreference("previewIdleAnimations", false);
      const posted: unknown[] = [];
      const sync = createPlayerPreferenceSync((m) => posted.push(m));
      sync.received(connected("game"));
      workspaceSettings.setPreference("previewIdleAnimations", true);
      workspaceSettings.setPreference("previewTypingPauses", true);
      workspaceSettings.setPreference("previewTypingPauses", false);
      sync.dispose();
      workspaceSettings.setPreference("previewIdleAnimations", false);
      expect(
        posted.filter(isPlayerPreference).map(describePlayerPreference),
      ).toEqual([
        "idle animations off",
        "typing pauses off",
        "idle animations on",
        "typing pauses on",
        "typing pauses off",
      ]);
    });

    it("hears the starting display mode when it connects, and each change between the game's modes", () => {
      workspaceSettings.setPreference("previewMode", "textstream");
      const posted: { method: string; params: any }[] = [];
      const sync = createPlayerPreferenceSync((m) => posted.push(m as any));
      const modes = () =>
        posted
          .filter((m) => m.method === "game/setStartingDisplayMode")
          .map((m) => m.params.mode);
      sync.received(connected("game"));
      workspaceSettings.setPreference("previewMode", "game");
      workspaceSettings.setPreference("previewMode", "screenplay");
      workspaceSettings.setPreference("previewMode", "textstream");
      sync.dispose();
      workspaceSettings.setPreference("previewMode", "game");
      expect(modes()).toEqual(["textstream", "textbox", "textstream"]);
    });

    it("hears the route list's toggles the author last chose, in every project", () => {
      const posted: { method: string; params: any }[] = [];
      const sync = createPlayerPreferenceSync((m) => posted.push(m as any));
      const toggles = () =>
        posted
          .filter((m) => m.method === "preview/setRouteToggles")
          .map((m) => m.params.toggles);
      sync.received(connected("game"));
      expect(toggles()).toEqual([{}]);
      sync.received({
        jsonrpc: "2.0",
        method: "preview/didChangeRouteToggles",
        params: {
          toggles: { pinned: true, auto: false, forced: true, clipped: true },
        },
      });
      localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "b");
      createPlayerPreferenceSync((m) => posted.push(m as any)).initialized();
      expect(toggles().at(-1)).toEqual({
        pinned: true,
        auto: false,
        forced: true,
        clipped: true,
      });
    });

    it("hears the editor's resolved theme in its URL, when it connects, and whenever it changes", () => {
      const theme = signal<string>("charcoal");
      expect(playerUrl("https://player.test/", theme)).toBe(
        "https://player.test/#theme=charcoal&backdrop=game",
      );
      const posted: { method: string; params: any }[] = [];
      const sync = createPlayerPreferenceSync(
        (m) => posted.push(m as any),
        () => [],
        theme,
      );
      const themes = () =>
        posted
          .filter((m) => m.method === "preview/setTheme")
          .map((m) => m.params.theme);
      expect(themes()).toEqual([]);
      sync.received(connected("game"));
      theme.value = "chalk";
      sync.initialized();
      expect(themes()).toEqual(["charcoal", "chalk", "chalk"]);
      sync.dispose();
      theme.value = "midnight";
      expect(themes().at(-1)).toBe("chalk");
    });

    it("is what the game preview sends each player it connects to", async () => {
      const win = load();
      workspaceSettings.setPreference("previewIdleAnimations", false);
      current.window = win;
      Object.assign(Workspace.fs, {
        getFiles: async () => ({}),
        getDirectoryUri: async () => "file://local",
      });
      (Workspace as unknown as { configuration: unknown }).configuration = {
        settings: {},
      };
      const container = document.createElement("div");
      document.body.append(container);
      const portraits = (posted: unknown[]) =>
        posted
          .filter((m) => SetAnimatePortraitsMessage.type.is(m))
          .map((m) => (m as SetAnimatePortraitsMessage.Request).params.enabled);
      try {
        channels.all = [];
        render(h(PreviewGame, {}), container);
        const iframe = container.querySelector("iframe")!;
        iframe.dispatchEvent(new Event("load"));
        await vi.waitFor(() => expect(channels.all).toHaveLength(1), {
          timeout: 15000,
        });
        const channel = channels.all[0]!;
        await vi.waitFor(() => expect(portraits(channel.posted)).toEqual([false]));
        channel.receive({
          jsonrpc: "2.0",
          method: "preview/connected",
          params: { type: "game" },
        });
        expect(portraits(channel.posted)).toEqual([false, false]);
        iframe.dispatchEvent(new Event("load"));
        await vi.waitFor(() => expect(channels.all).toHaveLength(2));
        await vi.waitFor(() =>
          expect(portraits(channels.all[1]!.posted)).toEqual([false]),
        );
      } finally {
        render(null, container);
        container.remove();
        current.window = undefined;
      }
    }, 30000);

    it("starts the player in the script open when it initializes, not the one open when it read the files", async () => {
      const before = workspace.current;
      const win = load();
      current.window = win;
      const uriOf = (path: string) =>
        `file://${workspace.current.project.id}/${path}`;
      win.openPane("logic");
      await win.showDocument(uriOf("main.sd"));
      let answer: ((uri: string) => void) | undefined;
      Object.assign(Workspace.fs, {
        getFiles: async () => ({}),
        getDirectoryUri: () =>
          new Promise<string>((resolve) => (answer = resolve)),
      });
      (Workspace as unknown as { configuration: unknown }).configuration = {
        settings: {},
      };
      const container = document.createElement("div");
      document.body.append(container);
      const initialized = (sent: [unknown, unknown][]) =>
        sent
          .map(([, params]) => params as { initializationOptions?: { uri?: string } })
          .filter((params) => params?.initializationOptions)
          .map((params) => params.initializationOptions!.uri);
      try {
        channels.all = [];
        render(h(PreviewGame, {}), container);
        container.querySelector("iframe")!.dispatchEvent(new Event("load"));
        await vi.waitFor(() => expect(channels.all).toHaveLength(1), {
          timeout: 15000,
        });
        await vi.waitFor(() => expect(answer).toBeDefined());
        await win.showDocument(uriOf("scripts/intro.sd"));
        answer!("file://local");
        await vi.waitFor(() =>
          expect(initialized(channels.all[0]!.sent)).toEqual([
            uriOf("scripts/intro.sd"),
          ]),
        );
      } finally {
        render(null, container);
        container.remove();
        current.window = undefined;
        workspace.current = before;
      }
    }, 30000);

    it("shows the player's frame from mount and connects it once it loads", async () => {
      current.window = load();
      Object.assign(Workspace.fs, {
        getFiles: async () => ({}),
        getDirectoryUri: async () => "file://local",
      });
      (Workspace as unknown as { configuration: unknown }).configuration = {
        settings: {},
      };
      const container = document.createElement("div");
      document.body.append(container);
      try {
        channels.all = [];
        render(h(PreviewGame, {}), container);
        const iframe = container.querySelector("iframe")!;
        expect(getComputedStyle(iframe).visibility).toBe("visible");
        iframe.dispatchEvent(new Event("load"));
        await vi.waitFor(() => expect(channels.all).toHaveLength(1), {
          timeout: 15000,
        });
        expect(getComputedStyle(iframe).visibility).toBe("visible");
      } finally {
        render(null, container);
        container.remove();
        current.window = undefined;
      }
    }, 30000);

    it("hears a settings change once it has initialized", async () => {
      current.window = load();
      Object.assign(Workspace.fs, {
        getFiles: async () => ({}),
        getDirectoryUri: async () => "file://local",
      });
      (Workspace as unknown as { configuration: unknown }).configuration = {
        settings: {},
      };
      const container = document.createElement("div");
      document.body.append(container);
      const configurations = (posted: unknown[]) =>
        posted
          .filter((m) => DidChangeConfigurationMessage.type.is(m))
          .map((m) => (m as { params: unknown }).params);
      try {
        channels.all = [];
        render(h(PreviewGame, {}), container);
        container.querySelector("iframe")!.dispatchEvent(new Event("load"));
        await vi.waitFor(() => expect(channels.all).toHaveLength(1), {
          timeout: 15000,
        });
        const settings = { imageFiles: "*.{png}" };
        sendProtocolMessage(
          DidChangeConfigurationMessage.type.notification({ settings }),
        );
        await vi.waitFor(() =>
          expect(configurations(channels.all[0]!.posted)).toEqual([
            { settings },
          ]),
        );
      } finally {
        render(null, container);
        container.remove();
        current.window = undefined;
      }
    }, 30000);

    it("ignores the screenplay preview and other messages", () => {
      const posted: unknown[] = [];
      const sync = createPlayerPreferenceSync((m) => posted.push(m));
      sync.received(connected("screenplay"));
      sync.received({ jsonrpc: "2.0", method: "game/exited", params: {} });
      expect(posted).toEqual([]);
    });
  });
});

describe("Route pins", () => {
  let windows: WorkspaceWindow[] = [];
  let sent: { method: string; params: any }[] = [];

  const listener = (e: Event) => {
    if (e instanceof CustomEvent && "id" in e.detail && "params" in e.detail) {
      sent.push(e.detail);
    }
  };

  const load = () => {
    const win = new WorkspaceWindow(Workspace);
    windows.push(win);
    return win;
  };

  const MAIN = "file://a/main.sd";
  const OTHER = "file://a/other.sd";

  const sentPins = (method: string) =>
    sent.filter((m) => m.method === method).map((m) => m.params.pins);

  const sentPlayed = (method: string) =>
    sent.filter((m) => m.method === method).map((m) => m.params.played);

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
    workspace.current = {
      ...workspace.current,
      debug: { ...workspace.current.debug, routePins: {}, playedChoices: {} },
    };
    sent = [];
    window.addEventListener(MessageProtocol.event, listener);
  });

  afterEach(() => {
    window.removeEventListener(MessageProtocol.event, listener);
    windows.forEach((win) => win.dispose());
    windows = [];
  });

  it("a change from the route list pins, unpins and clears, and goes to the player and the editors", () => {
    const win = load();
    expect(
      win.changeRoutePins({
        add: [
          { uri: MAIN, line: 7, offer: 1 },
          { uri: OTHER, line: 2, offer: 2 },
        ],
      }).pins,
    ).toEqual([
      { uri: MAIN, line: 7, offer: 1 },
      { uri: OTHER, line: 2, offer: 2 },
    ]);
    expect(
      win.changeRoutePins({
        add: [{ uri: MAIN, line: 11, offer: 1 }],
        remove: [{ uri: MAIN, line: 7, offer: 1 }],
      }).pins,
    ).toEqual([
      { uri: MAIN, line: 11, offer: 1 },
      { uri: OTHER, line: 2, offer: 2 },
    ]);
    expect(win.changeRoutePins({ removeAll: true }).pins).toEqual([]);
    const expected = [
      [
        { uri: MAIN, line: 7, offer: 1 },
        { uri: OTHER, line: 2, offer: 2 },
      ],
      [
        { uri: MAIN, line: 11, offer: 1 },
        { uri: OTHER, line: 2, offer: 2 },
      ],
      [],
    ];
    expect(sentPins("preview/setRoutePins")).toEqual(expected);
    expect(sentPins("editor/setRoutePins")).toEqual(expected);
  });

  it("an edit that moves a pin goes to the player, and not back to the editor that made it", () => {
    const win = load();
    win.changeRoutePins({ add: [{ uri: MAIN, line: 7, offer: 1 }] });
    sent = [];
    sendProtocolMessage(
      ChangedEditorRoutePinsMessage.type.notification({
        textDocument: { uri: MAIN },
        pins: [{ line: 10, offer: 1 }],
      }),
    );
    expect(win.getRouteChoices().pins).toEqual([
      { uri: MAIN, line: 10, offer: 1 },
    ]);
    expect(sentPins("preview/setRoutePins")).toEqual([
      [{ uri: MAIN, line: 10, offer: 1 }],
    ]);
    expect(sentPins("editor/setRoutePins")).toEqual([]);
  });

  it("are kept for the project through an editor reload, and loaded into its script's editor", async () => {
    const win = load();
    win.openFileEditor("main.sd");
    win.changeRoutePins({ add: [{ uri: MAIN, line: 7, offer: 1 }] });
    await new Promise((resolve) => setTimeout(resolve, 400));
    win.dispose();
    windows = [];
    workspace.current = savedWorkspaceState();
    const reloaded = load();
    expect(reloaded.getRouteChoices().pins).toEqual([
      { uri: MAIN, line: 7, offer: 1 },
    ]);
    expect(reloaded.getActiveEditorForFile("main.sd")?.routePins).toEqual([
      { line: 7, offer: 1 },
    ]);
  });

  it("are what a connecting player hears", () => {
    const posted: { method: string; params: any }[] = [];
    const sync = createPlayerPreferenceSync(
      (m) => posted.push(m as any),
      () => ({
        pins: [{ uri: MAIN, line: 7, offer: 1 }],
        played: [{ uri: MAIN, line: 9, offer: 1 }],
      }),
    );
    sync.received({
      jsonrpc: "2.0",
      method: "preview/connected",
      params: { type: "game" },
    });
    expect(
      posted
        .filter((m) => m.method === "preview/setRoutePins")
        .map((m) => m.params),
    ).toEqual([
      {
        pins: [{ uri: MAIN, line: 7, offer: 1 }],
        played: [{ uri: MAIN, line: 9, offer: 1 }],
        followPlayed: true,
      },
    ]);
  });

  it("go to the player with the played-choices option each time they change, and with the pins again each time it changes", () => {
    const win = load();
    const posted: { method: string; params: any }[] = [];
    const sync = createPlayerPreferenceSync(
      (m) => posted.push(m as any),
      () => win.getRouteChoices(),
    );
    const toPlayer = () =>
      [...posted.splice(0), ...sent.splice(0)]
        .filter((m) => m.method === "preview/setRoutePins")
        .map((m) => m.params);
    const pins = [{ uri: MAIN, line: 7, offer: 1 }];
    const played = [{ uri: MAIN, line: 9, offer: 1 }];
    try {
      win.changeRoutePins({ add: pins, played: { add: played } });
      expect(toPlayer()).toEqual([{ pins, played, followPlayed: true }]);
      workspaceSettings.setPreference("previewFollowsPlayed", false);
      expect(toPlayer()).toEqual([{ pins, played, followPlayed: false }]);
      win.changeRoutePins({ played: { removeAll: true } });
      expect(toPlayer()).toEqual([{ pins, played: [], followPlayed: false }]);
      win.changeRoutePins({ played: { add: played } });
      toPlayer();
      sync.initialized();
      expect(toPlayer()).toEqual([{ pins, played, followPlayed: false }]);
      workspaceSettings.setPreference("previewPlayAudio", true);
      expect(toPlayer()).toEqual([]);
      workspaceSettings.setPreference("previewFollowsPlayed", true);
      expect(toPlayer()).toEqual([{ pins, played, followPlayed: true }]);
    } finally {
      sync.dispose();
      workspaceSettings.setPreference("previewFollowsPlayed", true);
      workspaceSettings.setPreference("previewPlayAudio", false);
    }
  });

  const PLAYED = { uri: MAIN, line: 9, offer: 1 };
  const PLAYED_OTHER = { uri: OTHER, line: 4, offer: 2 };

  it("played choices are stored apart from pins, answered with them, and sent with them even when empty", () => {
    const win = load();
    const pin = { uri: MAIN, line: 7, offer: 1 };
    expect(win.changeRoutePins({ add: [pin] })).toEqual({
      pins: [pin],
      played: [],
    });
    expect(
      win.changeRoutePins({ played: { add: [PLAYED, PLAYED_OTHER] } }),
    ).toEqual({ pins: [pin], played: [PLAYED, PLAYED_OTHER] });
    expect(
      win.changeRoutePins({ played: { remove: [PLAYED_OTHER] } }),
    ).toEqual({ pins: [pin], played: [PLAYED] });
    expect(win.changeRoutePins({ removeAll: true })).toEqual({
      pins: [],
      played: [PLAYED],
    });
    win.changeRoutePins({ add: [pin] });
    expect(win.changeRoutePins({ played: { removeAll: true } })).toEqual({
      pins: [pin],
      played: [],
    });
    const expected = [
      [],
      [PLAYED, PLAYED_OTHER],
      [PLAYED],
      [PLAYED],
      [PLAYED],
      [],
    ];
    expect(sentPlayed("preview/setRoutePins")).toEqual(expected);
    expect(sentPlayed("editor/setRoutePins")).toEqual(expected);
  });

  it("an edit that moves or drops played choices is stored and goes to the player, leaving the other scripts'", () => {
    const win = load();
    win.changeRoutePins({
      add: [{ uri: MAIN, line: 7, offer: 1 }],
      played: { add: [PLAYED, PLAYED_OTHER] },
    });
    sent = [];
    const edited = (played: { line: number; offer: number }[]) =>
      sendProtocolMessage(
        ChangedEditorRoutePinsMessage.type.notification({
          textDocument: { uri: MAIN },
          pins: [{ line: 8, offer: 1 }],
          played,
        }),
      );
    edited([{ line: 10, offer: 1 }]);
    expect(win.getRouteChoices()).toEqual({
      pins: [{ uri: MAIN, line: 8, offer: 1 }],
      played: [{ uri: MAIN, line: 10, offer: 1 }, PLAYED_OTHER],
    });
    edited([]);
    expect(win.getRouteChoices().played).toEqual([PLAYED_OTHER]);
    expect(sentPlayed("preview/setRoutePins")).toEqual([
      [{ uri: MAIN, line: 10, offer: 1 }, PLAYED_OTHER],
      [PLAYED_OTHER],
    ]);
    expect(sentPlayed("editor/setRoutePins")).toEqual([]);
  });

  it("played choices are kept for the project through an editor reload, and loaded into its script's editor", () => {
    const win = load();
    win.openFileEditor("main.sd");
    win.changeRoutePins({ played: { add: [PLAYED] } });
    win.dispose();
    windows = [];
    workspace.current = savedWorkspaceState();
    const reloaded = load();
    expect(reloaded.getRouteChoices()).toEqual({ pins: [], played: [PLAYED] });
    expect(reloaded.getActiveEditorForFile("main.sd")?.playedChoices).toEqual([
      { line: 9, offer: 1 },
    ]);
  });
});

describe("Starting values", () => {
  let windows: WorkspaceWindow[] = [];
  let sent: { method: string; params: any }[] = [];
  const listener = (e: Event) => {
    if (e instanceof CustomEvent && typeof e.detail?.method === "string") {
      sent.push(e.detail);
    }
  };
  const load = () => {
    const win = new WorkspaceWindow(Workspace);
    windows.push(win);
    return win;
  };
  const OPTION = "place:0:12:file:///main.sd";
  const freshPage = () => {
    workspace.current = {
      ...workspace.current,
      debug: { ...workspace.current.debug, startingValues: undefined, playedValues: undefined },
    };
  };

  beforeEach(() => {
    localStorage.clear();
    freshPage();
    sent = [];
    window.addEventListener(MessageProtocol.event, listener);
  });

  afterEach(() => {
    window.removeEventListener(MessageProtocol.event, listener);
    windows.forEach((win) => win.dispose());
    windows = [];
  });

  it("keeps a change, sends every start's values to the player and the option lines to the editor", () => {
    const win = load();
    win.changeStartingValues({
      start: "interrogation",
      changes: { "param:hour": '"nine"', [OPTION]: "1" },
    });
    win.changeStartingValues({ start: "interrogation", changes: { "param:hour": null } });
    expect(win.startingValues).toEqual({ interrogation: { [OPTION]: "1" } });
    const toPlayer = sent.filter((m) => m.method === "preview/setStartingValues");
    expect(toPlayer.at(-1)!.params.values).toEqual({
      interrogation: { [OPTION]: "1" },
    });
    const toEditor = sent.filter(
      (m) => m.method === "editor/setStartingValueLines",
    );
    expect(toEditor.at(-1)!.params.scripts).toEqual([
      { uri: "file:///main.sd", lines: [12] },
    ]);
  });

  it("survives an editor reload, and is kept per project", async () => {
    localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
    load().changeStartingValues({ start: "s", changes: { "store:trust": "2" } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    workspace.current = savedWorkspaceState();
    expect(load().startingValues).toEqual({ s: { "store:trust": "2" } });
    localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "b");
    workspace.current = savedWorkspaceState();
    expect(load().startingValues).toEqual({});
  });

  it("moves an option's value with its line when an edit moves the line, and detaches it when the line is deleted", () => {
    const win = load();
    win.changeStartingValues({
      start: "s",
      changes: { [OPTION]: "1", "place:0:14:file:///main.sd": "2" },
    });
    sent = [];
    window.dispatchEvent(
      new CustomEvent(MessageProtocol.event, {
        detail: {
          jsonrpc: "2.0",
          method: "editor/startingValueLinesChanged",
          params: {
            textDocument: { uri: "file:///main.sd" },
            moves: [
              [12, 14],
              [14, null],
            ],
          },
        },
      }),
    );
    expect(win.startingValues).toEqual({
      s: {
        "place:0:14:file:///main.sd": "1",
        "place:0:~14:file:///main.sd": "2",
      },
    });
    expect(
      sent.filter((m) => m.method === "preview/setStartingValues").at(-1)!
        .params.values,
    ).toEqual(win.startingValues);
  });

  it("is what a connecting player hears, with the route panel's tab", () => {
    load().changeStartingValues({ start: "s", changes: { seed: "7" } });
    const posted: { method: string; params: any }[] = [];
    const sync = createPlayerPreferenceSync((m) => posted.push(m as any));
    sync.received({
      jsonrpc: "2.0",
      method: "preview/didChangeRouteToggles",
      params: { toggles: {}, tab: "values" },
    });
    sync.received({
      jsonrpc: "2.0",
      method: "preview/connected",
      params: { type: "game" },
    });
    expect(
      posted.find((m) => m.method === "preview/setStartingValues")!.params
        .values,
    ).toEqual({ s: { seed: "7" } });
    expect(
      posted.find((m) => m.method === "preview/setRouteToggles")!.params.tab,
    ).toBe("values");
  });

  const INTERROGATION = {
    values: { "param:hour": '"nine"', "visits:start": "1", [OPTION]: "1" },
    draw: 3,
    turn: 4,
    visitedAt: { "visits:start": 1, [OPTION]: 2 },
  };
  const MARKET = { values: { "store:gold": "5" }, draw: 0, turn: 1 };
  const toPlayer = () =>
    sent.filter((m) => m.method === "preview/setStartingValues").at(-1)!.params;
  const linesTold = () =>
    sent
      .filter((m) => m.method === "editor/setStartingValueLines")
      .at(-1)!
      .params.scripts.find((script: { uri: string }) => script.uri === "file:///main.sd").lines;

  it("keeps a run's played values apart from the values set, replacing only the scenes the run arrived at", () => {
    const win = load();
    win.changeStartingValues({ start: "interrogation", changes: { "store:trust": "5" } });
    win.recordPlayedValues({ interrogation: INTERROGATION, market: MARKET });
    expect(win.startingValues).toEqual({ interrogation: { "store:trust": "5" } });
    expect(win.playedValues).toEqual({ interrogation: INTERROGATION, market: MARKET });
    expect(toPlayer()).toEqual({
      values: { interrogation: { "store:trust": "5" } },
      played: { interrogation: INTERROGATION, market: MARKET },
    });
    expect(linesTold()).toEqual([12]);
    const again = { values: { "param:hour": '"ten"' }, draw: 0, turn: 0 };
    win.recordPlayedValues({ interrogation: again });
    expect(win.playedValues).toEqual({ interrogation: again, market: MARKET });
    win.recordPlayedValues({ interrogation: { values: {}, draw: 0, turn: 0 } });
    expect(win.playedValues).toEqual({ market: MARKET });
    expect(win.startingValues).toEqual({ interrogation: { "store:trust": "5" } });
  });

  it("forgets played values by key and by scene, with the clears they travel with, and tells the player", () => {
    const win = load();
    win.recordPlayedValues({ interrogation: INTERROGATION, market: MARKET });
    win.changeStartingValues({ start: "interrogation", changes: {}, forget: ["visits:start"] });
    expect(win.playedValues["interrogation"]).toEqual({
      values: { "param:hour": '"nine"', [OPTION]: "1" },
      draw: 3,
      turn: 4,
      visitedAt: { [OPTION]: 2 },
    });
    win.changeStartingValues({ start: "interrogation", changes: { "store:trust": "5" } });
    win.changeStartingValues({
      start: "interrogation",
      changes: { "store:trust": null },
      forgetAll: true,
    });
    expect(toPlayer()).toEqual({ values: {}, played: { market: MARKET } });
    win.changeStartingValues({ start: "market", changes: {}, forget: ["store:gold"] });
    expect(win.playedValues).toEqual({});
  });

  it("moves played values and values set with their lines, and drops the played one whose line is deleted", () => {
    const win = load();
    const LATER = "place:0:14:file:///main.sd";
    win.changeStartingValues({ start: "s", changes: { [LATER]: "2" } });
    win.recordPlayedValues({
      s: { values: { [OPTION]: "1", [LATER]: "1" }, draw: 0, turn: 3, visitedAt: { [OPTION]: 2, [LATER]: 1 } },
    });
    expect(linesTold()).toEqual([12, 14]);
    const edit = (moves: [number, number | null][]) =>
      window.dispatchEvent(
        new CustomEvent(MessageProtocol.event, {
          detail: {
            jsonrpc: "2.0",
            method: "editor/startingValueLinesChanged",
            params: { textDocument: { uri: "file:///main.sd" }, moves },
          },
        }),
      );
    edit([[12, 13]]);
    const MOVED = "place:0:13:file:///main.sd";
    expect(win.startingValues).toEqual({ s: { [LATER]: "2" } });
    expect(win.playedValues).toEqual({
      s: { values: { [MOVED]: "1", [LATER]: "1" }, draw: 0, turn: 3, visitedAt: { [MOVED]: 2, [LATER]: 1 } },
    });
    edit([[14, null]]);
    expect(win.playedValues).toEqual({
      s: { values: { [MOVED]: "1" }, draw: 0, turn: 3, visitedAt: { [MOVED]: 2 } },
    });
    expect(toPlayer()).toEqual({
      values: { s: { "place:0:~14:file:///main.sd": "2" } },
      played: win.playedValues,
    });
  });

  it("gives an opened script the lines of its played values, and a connecting player the played values after its choices", async () => {
    localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
    const first = load();
    first.recordPlayedValues({ interrogation: INTERROGATION });
    await vi.waitFor(
      () =>
        expect(savedWorkspaceState().debug.playedValues).toEqual({
          interrogation: INTERROGATION,
        }),
      { timeout: 10_000 },
    );
    workspace.current = savedWorkspaceState();
    const win = load();
    expect(win.playedValues).toEqual({ interrogation: INTERROGATION });
    win.openFileEditor("main.sd");
    const uri = win.getActiveEditorForFile("main.sd")!.uri;
    win.recordPlayedValues({
      interrogation: { values: { [`place:0:9:${uri}`]: "1" }, draw: 0, turn: 0 },
    });
    expect(win.getActiveEditorForFile("main.sd")!.startingValueLines).toEqual([9]);
    const posted: { method: string; params: any }[] = [];
    const sync = createPlayerPreferenceSync((m) => posted.push(m as any));
    sync.received({
      jsonrpc: "2.0",
      method: "preview/connected",
      params: { type: "game" },
    });
    sync.dispose();
    const values = posted.findIndex((m) => m.method === "preview/setStartingValues");
    expect(posted[values]!.params.played).toEqual(win.playedValues);
    expect(posted.findIndex((m) => m.method === "preview/setRoutePins")).toBeLessThan(values);
  });
});

describe("PLAY for a story with no start scene", () => {
  let win: WorkspaceWindow;
  let container: HTMLElement;
  let started: StartGameMessage.Request[] = [];

  const STORY = "file://proj/main.sd";

  const listener = (e: Event) => {
    if (e instanceof CustomEvent && StartGameMessage.type.isRequest(e.detail)) {
      started.push(e.detail);
    }
  };

  const compiled = (uri: string, playRefusal?: string) =>
    sendProtocolMessage(
      CompiledProgramMessage.type.notification({
        textDocument: { uri, version: 1 },
        program: { uri, scripts: { [uri]: 1 }, files: {}, playRefusal },
      }),
    );

  const play = () => {
    render(h(PreviewTopBar, {}), container);
    return container.querySelector<HTMLButtonElement>(
      'button[aria-label="Play From Here"]',
    );
  };

  const game = () => workspace.current.preview.modes.game;

  beforeEach(() => {
    localStorage.clear();
    started = [];
    window.addEventListener(MessageProtocol.event, listener);
    win = new WorkspaceWindow(Workspace);
    current.window = win;
    workspace.current = {
      ...workspace.current,
      project: { ...workspace.current.project, id: "proj" },
      preview: {
        ...workspace.current.preview,
        modes: { ...workspace.current.preview.modes, game: {} },
      },
    };
    container = document.createElement("div");
    document.body.append(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    current.window = undefined;
    window.removeEventListener(MessageProtocol.event, listener);
    win.dispose();
  });

  it("disables PLAY with the missing-start message until a start scene compiles", async () => {
    compiled(STORY, startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
    expect(play()?.getAttribute("aria-disabled")).toBe("true");
    expect(play()?.getAttribute("title")).toBe(startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
    play()!.click();
    win.toggleGameRunning();
    await Promise.resolve();
    expect(started).toEqual([]);
    expect(game().running).toBeFalsy();

    compiled(STORY);
    expect(play()?.getAttribute("aria-disabled")).toBeNull();
    expect(play()?.getAttribute("title")).toBe("Play From Here");
  });

  it("disables PLAY with the player's reason while the caret's line is outside every scene", async () => {
    compiled(STORY);
    win.connectPlayer();
    win.syncStartRefusal(OUTSIDE_EVERY_SCENE_REFUSAL);
    expect(play()?.getAttribute("aria-disabled")).toBe("true");
    expect(play()?.getAttribute("title")).toBe(OUTSIDE_EVERY_SCENE_REFUSAL);
    play()!.click();
    win.toggleGameRunning();
    await Promise.resolve();
    expect(started).toEqual([]);
    expect(game().starting).toBeFalsy();

    win.syncStartRefusal(null);
    expect(play()?.getAttribute("aria-disabled")).toBeNull();
    expect(play()?.getAttribute("title")).toBe("Play From Here");
  });

  it("keeps the story's refusal when a script the story does not include compiles on its own", () => {
    compiled(STORY);
    compiled("file://proj/elsewhere/stray.sd", startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
    expect(game().playRefusal).toBeUndefined();
    compiled(STORY, startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
    compiled("file://proj/elsewhere/stray.sd");
    expect(game().playRefusal).toBe(startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
  });

  it("stops showing a game as running when the player refuses a PLAY asked for before the refusal arrived", () => {
    win.connectPlayer();
    win.toggleGameRunning();
    expect(started).toHaveLength(1);
    expect(game().starting).toBe(true);
    compiled(STORY, startSceneDiagnostics["no-start-scene"].text.replaceAll("`", ""));
    sendProtocolMessage(
      StartGameMessage.type.error(started[0]!.id, {
        code: 1,
        message: startSceneDiagnostics["no-start-scene"].text,
      }),
    );
    expect(game().running).toBe(false);
    expect(game().starting).toBe(false);
    expect(play()?.getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps a started game running when the player answers PLAY with success", () => {
    win.connectPlayer();
    win.toggleGameRunning();
    sendProtocolMessage(
      StartGameMessage.type.response(started[0]!.id, { success: true }),
    );
    expect(game().running).toBe(true);
  });
});

describe("PLAY pressed before the game player has connected", () => {
  let win: WorkspaceWindow;
  let container: HTMLElement;
  let started: StartGameMessage.Request[] = [];
  let stopped: unknown[] = [];

  const listener = (e: Event) => {
    if (!(e instanceof CustomEvent)) {
      return;
    }
    if (StartGameMessage.type.isRequest(e.detail)) {
      started.push(e.detail);
    }
    if (StopGameMessage.type.isRequest(e.detail)) {
      stopped.push(e.detail);
    }
  };

  const transport = () => {
    render(h(PreviewTopBar, {}), container);
    return container.querySelector<HTMLButtonElement>(
      'button[aria-label="Play From Here"], button[aria-label="Stop"]',
    )!;
  };

  const answer = (success: boolean) =>
    sendProtocolMessage(
      success
        ? StartGameMessage.type.response(started.at(-1)!.id, { success })
        : StartGameMessage.type.error(started.at(-1)!.id, {
            code: 1,
            message: "The game could not be started",
          }),
    );

  const game = () => workspace.current.preview.modes.game;

  let before: typeof workspace.current;

  beforeEach(() => {
    before = workspace.current;
    localStorage.clear();
    started = [];
    stopped = [];
    snackbar.value = null;
    window.addEventListener(MessageProtocol.event, listener);
    win = new WorkspaceWindow(Workspace);
    current.window = win;
    workspace.current = {
      ...workspace.current,
      project: { ...workspace.current.project, id: "proj" },
      preview: {
        ...workspace.current.preview,
        modes: { ...workspace.current.preview.modes, game: {} },
      },
    };
    container = document.createElement("div");
    document.body.append(container);
  });

  afterEach(() => {
    vi.useRealTimers();
    render(null, container);
    container.remove();
    current.window = undefined;
    window.removeEventListener(MessageProtocol.event, listener);
    win.dispose();
    workspace.current = before;
  });

  it("delivers a press made before the game preview has loaded to the player once it initializes", async () => {
    Object.assign(Workspace.fs, {
      getFiles: async () => ({}),
      getDirectoryUri: async () => "file://local",
    });
    (Workspace as unknown as { configuration: unknown }).configuration = {
      settings: {},
    };
    const stage = document.createElement("div");
    document.body.append(stage);
    const startsPosted = () =>
      channels.all.flatMap((channel) =>
        channel.posted.filter((m) => StartGameMessage.type.isRequest(m)),
      );
    try {
      channels.all = [];
      render(h(PreviewGame, {}), stage);
      transport().click();
      await vi.waitFor(() =>
        expect(transport().getAttribute("aria-label")).toBe("Stop"),
      );
      stage.querySelector("iframe")!.dispatchEvent(new Event("load"));
      await vi.waitFor(() => expect(startsPosted()).toHaveLength(1), {
        timeout: 15000,
      });
      answer(true);
      expect(game().running).toBe(true);
      render(null, stage);
      win.stopGame();
      win.toggleGameRunning();
      expect(started).toHaveLength(1);
    } finally {
      render(null, stage);
      stage.remove();
    }
  }, 30000);

  describe("walks every launch state against every event", () => {
    type Setup =
      | "idle"
      | "idle with a player"
      | "awaiting"
      | "awaiting after an answered run"
      | "awaiting after a refused start"
      | "awaiting after a player-reported run"
      | "starting"
      | "running"
      | "paused"
      | "ended";
    type Sent = "start" | "stop";
    interface Row {
      phase: LaunchPhase;
      sent?: Sent[];
      says?: boolean;
      clears?: boolean;
      then?: { advance: number; phase: LaunchPhase; says: boolean };
    }

    const ENDED_STATUSES = {
      completion: null,
      ending: { text: "Story ran out", hover: "", kind: "out" },
    } as unknown as typeof NO_GAME_STATUSES;

    const live = (phase: "running" | "paused" | "ended"): Record<LaunchEvent, Row> => ({
      press: { phase: "idle", sent: ["stop"] },
      stop: { phase: "idle", sent: ["stop"] },
      connected: { phase },
      lost: { phase: "idle", clears: true },
      answered: { phase },
      refused: { phase },
      reported: { phase },
      limit: { phase },
      ended: { phase: "ended" },
      exited: { phase: "idle" },
    });

    const idle = (press: Row): Record<LaunchEvent, Row> => ({
      press,
      stop: { phase: "idle" },
      connected: { phase: "idle" },
      lost: { phase: "idle", clears: true },
      answered: { phase: "idle" },
      refused: { phase: "idle" },
      reported: { phase: "running", sent: ["start"] },
      limit: { phase: "idle" },
      ended: { phase: "idle" },
      exited: { phase: "idle" },
    });

    const LIMIT_LEFT = 1000;

    const awaiting: Record<LaunchEvent, Row> = {
      press: { phase: "idle" },
      stop: { phase: "idle" },
      connected: { phase: "starting", sent: ["start"] },
      lost: {
        phase: "awaiting",
        clears: true,
        then: { advance: LIMIT_LEFT, phase: "idle", says: true },
      },
      answered: { phase: "awaiting" },
      refused: { phase: "awaiting" },
      reported: { phase: "awaiting" },
      limit: { phase: "idle", says: true },
      ended: { phase: "awaiting" },
      exited: { phase: "awaiting" },
    };

    const EXPECTED: Record<Setup, Record<LaunchEvent, Row>> = {
      idle: idle({ phase: "awaiting" }),
      "idle with a player": idle({ phase: "starting", sent: ["start"] }),
      awaiting,
      "awaiting after an answered run": awaiting,
      "awaiting after a refused start": awaiting,
      "awaiting after a player-reported run": awaiting,
      starting: {
        press: { phase: "idle", sent: ["stop"] },
        stop: { phase: "idle", sent: ["stop"] },
        connected: {
          phase: "starting",
          then: { advance: LIMIT_LEFT, phase: "idle", says: true },
        },
        lost: {
          phase: "awaiting",
          clears: true,
          then: { advance: LIMIT_LEFT, phase: "idle", says: true },
        },
        answered: { phase: "running" },
        refused: { phase: "idle" },
        reported: { phase: "running" },
        limit: { phase: "idle", sent: ["stop"], says: true },
        ended: { phase: "starting" },
        exited: { phase: "idle" },
      },
      running: live("running"),
      paused: live("paused"),
      ended: live("ended"),
    };

    let sent: Sent[] = [];
    let lastStart: StartGameMessage.Request | undefined;
    const hear = (e: Event) => {
      if (!(e instanceof CustomEvent)) {
        return;
      }
      if (StartGameMessage.type.isRequest(e.detail)) {
        sent.push("start");
        lastStart = e.detail;
      }
      if (StopGameMessage.type.isRequest(e.detail)) {
        sent.push("stop");
      }
    };

    const reply = (success: boolean) =>
      sendProtocolMessage(
        success
          ? StartGameMessage.type.response(lastStart?.id ?? "none", { success })
          : StartGameMessage.type.error(lastStart?.id ?? "none", {
              code: 1,
              message: "The game could not be started",
            }),
      );

    const SETUPS: Record<Setup, () => void> = {
      idle: () => {},
      "idle with a player": () => win.connectPlayer(),
      awaiting: () => {
        win.toggleGameRunning();
        vi.advanceTimersByTime(LAUNCH_LIMIT_MS - LIMIT_LEFT);
      },
      "awaiting after an answered run": () => {
        SETUPS.running();
        win.disconnectPlayer();
        SETUPS.awaiting();
      },
      "awaiting after a refused start": () => {
        win.connectPlayer();
        win.toggleGameRunning();
        reply(false);
        win.disconnectPlayer();
        SETUPS.awaiting();
      },
      "awaiting after a player-reported run": () => {
        win.connectPlayer();
        win.syncGameStarted();
        win.disconnectPlayer();
        SETUPS.awaiting();
      },
      starting: () => {
        win.connectPlayer();
        win.toggleGameRunning();
        vi.advanceTimersByTime(LAUNCH_LIMIT_MS - LIMIT_LEFT);
      },
      running: () => {
        win.connectPlayer();
        win.toggleGameRunning();
        reply(true);
      },
      paused: () => {
        SETUPS.running();
        win.syncGamePaused(true);
      },
      ended: () => {
        SETUPS.running();
        win.syncGameEnded(true);
      },
    };

    const EVENTS: Record<LaunchEvent, () => void> = {
      press: () => win.toggleGameRunning(),
      stop: () => win.stopGame(),
      connected: () => win.connectPlayer(),
      lost: () => win.disconnectPlayer(),
      answered: () => reply(true),
      refused: () => reply(false),
      reported: () => win.syncGameStarted(),
      limit: () => vi.advanceTimersByTime(LIMIT_LEFT),
      ended: () => win.syncGameEnded(true),
      exited: () => win.syncGameExited(),
    };

    const phase = () =>
      launchPhaseOf(
        game(),
        (win as unknown as { _startGameRequestId?: unknown })._startGameRequestId !==
          undefined,
      );

    const CONTROL: Record<LaunchPhase, string> = {
      idle: "Play From Here",
      awaiting: "Stop",
      starting: "Stop",
      running: "Stop",
      paused: "Stop",
      ended: "Stop",
    };

    const startsGame = (p: LaunchPhase) => p === "awaiting" || p === "starting";

    const expectBar = (p: LaunchPhase) => {
      expect(phase()).toBe(p);
      expect(transport().getAttribute("aria-label")).toBe(CONTROL[p]);
      expect(Boolean(game().starting)).toBe(startsGame(p));
    };

    const cases = (Object.keys(EXPECTED) as Setup[]).flatMap((setup) =>
      LAUNCH_EVENTS.map((event) => [setup, event, EXPECTED[setup][event]] as const),
    );

    const EFFECT_FLUSH_MS = 200;

    beforeEach(() => {
      vi.useFakeTimers();
      sent = [];
      lastStart = undefined;
      window.addEventListener(MessageProtocol.event, hear);
    });

    afterEach(() => {
      window.removeEventListener(MessageProtocol.event, hear);
      statuses.statuses.value = NO_GAME_STATUSES;
      render(null, container);
      vi.advanceTimersByTime(EFFECT_FLUSH_MS);
    });

    it.each(cases)("%s, then %s", (setup, event, row) => {
      SETUPS[setup]();
      statuses.statuses.value = ENDED_STATUSES;
      snackbar.value = null;
      sent = [];
      EVENTS[event]();
      expectBar(row.phase);
      expect(sent).toEqual(row.sent ?? []);
      expect(snackbar.value?.message ?? null).toBe(row.says ? LAUNCH_LIMIT_MESSAGE : null);
      expect(statuses.statuses.value).toBe(row.clears ? NO_GAME_STATUSES : ENDED_STATUSES);
      if (row.then) {
        snackbar.value = null;
        vi.advanceTimersByTime(row.then.advance);
        expectBar(row.then.phase);
        expect(snackbar.value?.message ?? null).toBe(
          row.then.says ? LAUNCH_LIMIT_MESSAGE : null,
        );
      }
    });

    it("sends nothing to a player that connects after the limit returned the bar to Play", () => {
      win.toggleGameRunning();
      vi.advanceTimersByTime(LAUNCH_LIMIT_MS);
      expect(phase()).toBe("idle");
      sent = [];
      win.connectPlayer();
      expect(sent).toEqual([]);
      expect(transport().getAttribute("aria-label")).toBe("Play From Here");
    });

    it("ignores the player's late answer to a start that was cancelled, and a disconnect after the cancel", () => {
      win.connectPlayer();
      win.toggleGameRunning();
      win.toggleGameRunning();
      expect(sent).toEqual(["start", "stop"]);
      reply(true);
      win.disconnectPlayer();
      expect(phase()).toBe("idle");
      expect(sent).toEqual(["start", "stop"]);
      expect(transport().getAttribute("aria-label")).toBe("Play From Here");
    });
  });

  it("keeps the step, skip and pause controls off while the game is only starting", () => {
    win.toggleGameRunning();
    transport();
    expect(container.querySelector('[aria-label="Pause"]')).toBeNull();
    expect(container.querySelector('[aria-label="Step Over"]')).toBeNull();
    expect(container.querySelector("[data-running]")).toBeNull();
    for (const label of ["Skip back", "Skip forward"]) {
      const skip = container.querySelector(`[aria-label="${label}"]`)!;
      expect(skip.getAttribute("aria-disabled")).toBe("true");
      expect(skip.getAttribute("title")).toBe(STEP_REASONS.starting);
    }
  });
});

describe("Choosing during a Screenplay play-through", () => {
  let win: WorkspaceWindow;
  let container: HTMLElement;
  const stopped: unknown[] = [];
  const hearStop = (e: Event) => {
    if (e instanceof CustomEvent && e.detail?.method === "game/stop") stopped.push(e.detail);
  };

  const stage = () => container.querySelector("iframe#iframe")!.parentElement!.parentElement!;

  beforeEach(async () => {
    localStorage.clear();
    localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
    workspace.current = savedWorkspaceState();
    win = new WorkspaceWindow(Workspace);
    current.window = win;
    Object.assign(Workspace.fs, {
      getFiles: async () => ({}),
      getDirectoryUri: async () => "file://a",
    });
    (Workspace as unknown as { configuration: unknown }).configuration = { settings: {} };
    workspaceSettings.setPreference("previewMode", "screenplay");
    container = document.createElement("div");
    document.body.append(container);
    channels.all = [];
    stopped.length = 0;
    window.addEventListener(MessageProtocol.event, hearStop);
  });

  afterEach(() => {
    window.removeEventListener(MessageProtocol.event, hearStop);
    render(null, container);
    container.remove();
    win.dispose();
    current.window = undefined;
    resetPreviewPreferences();
  });

  it("shows the game's stage over the page while the story waits on a choice, and hides it after the pick without stopping the run", async () => {
    render(h(Preview, {}), container);
    container.querySelector("iframe")!.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(channels.all).toHaveLength(1), { timeout: 15000 });
    const channel = channels.all[0]!;
    runGame(win);
    const location = { uri: "file://a/main.sd", range: { start: { line: 3, character: 0 }, end: { line: 3, character: 0 } } };

    channel.receive({ jsonrpc: "2.0", method: "game/awaitingInteraction", params: { location, choices: false } });
    await new Promise((resolve) => setTimeout(resolve, 50));
    render(h(Preview, {}), container);
    expect(stage().className).toBe("hidden");

    channel.receive({ jsonrpc: "2.0", method: "game/awaitingInteraction", params: { location, choices: true } });
    await vi.waitFor(() => expect(workspace.current.preview.modes.game.choosing).toBe(true));
    render(h(Preview, {}), container);
    expect(stage().className).not.toContain("hidden");
    expect(stage().hasAttribute("data-choosing")).toBe(true);
    expect(container.querySelector('[role="region"][aria-label="Screenplay"]')).not.toBeNull();

    channel.receive({ jsonrpc: "2.0", method: "game/chosePathToContinue", params: { location } });
    await vi.waitFor(() => expect(workspace.current.preview.modes.game.choosing).toBe(false));
    render(h(Preview, {}), container);
    expect(stage().className).toBe("hidden");
    expect(workspace.current.preview.modes.game.running).toBe(true);
    expect(stopped).toEqual([]);
  }, 30000);

  it("keeps the option the engine reports picked, and only that one, for the rest of the run, and forgets picks when the run stops", async () => {
    render(h(Preview, {}), container);
    container.querySelector("iframe")!.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(channels.all).toHaveLength(1), { timeout: 15000 });
    const channel = channels.all[0]!;
    runGame(win);
    const uri = "file://a/main.sd";
    const at = (line: number) => ({ uri, range: { start: { line, character: 2 }, end: { line, character: 2 } } });
    const executed = (ranges: number[]) => ({
      jsonrpc: "2.0",
      method: "game/executed",
      params: { executedLines: { [uri]: { ranges, last: ranges.at(-1) } }, state: "running", conditions: [], choices: [] },
    });

    channel.receive({ jsonrpc: "2.0", method: "game/awaitingInteraction", params: { location: at(2), choices: true } });
    channel.receive(executed([2, 4]));
    await vi.waitFor(() => expect(workspace.current.preview.modes.game.choosing).toBe(true));
    channel.receive({ jsonrpc: "2.0", method: "game/chosePathToContinue", params: { location: at(2), option: at(4) } });
    channel.receive(executed([2, 4, 6, 6]));
    await vi.waitFor(() => expect(workspace.current.preview.modes.game.picks).toEqual({ [uri]: [4] }));
    expect(workspace.current.preview.modes.game.choosing).toBe(false);

    channel.receive({ jsonrpc: "2.0", method: "game/awaitingInteraction", params: { location: at(7), choices: false } });
    channel.receive(executed([7, 7]));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(workspace.current.preview.modes.game.picks).toEqual({ [uri]: [4] });

    win.stopGame();
    expect(workspace.current.preview.modes.game.picks).toEqual({});
  }, 30000);
});

describe("The game preview's player bar", () => {
  const MAIN = "file://a/main.sd";
  let win: WorkspaceWindow;
  let container: HTMLElement;

  const mount = async () => {
    localStorage.clear();
    localStorage.setItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY, "a");
    workspace.current = savedWorkspaceState();
    win = new WorkspaceWindow(Workspace);
    current.window = win;
    Object.assign(Workspace.fs, {
      getFiles: async () => ({}),
      getDirectoryUri: async () => "file://a",
    });
    (Workspace as unknown as { configuration: unknown }).configuration = {
      settings: {},
    };
    container = document.createElement("div");
    document.body.append(container);
    channels.all = [];
    render(h(PreviewGame, {}), container);
    const iframe = container.querySelector("iframe")!;
    iframe.dispatchEvent(new Event("load"));
    await vi.waitFor(() => expect(channels.all).toHaveLength(1), {
      timeout: 15000,
    });
    return { iframe, channel: channels.all[0]! };
  };

  afterEach(() => {
    render(null, container);
    container.remove();
    win.dispose();
    current.window = undefined;
    delete (Workspace as unknown as { ls?: unknown }).ls;
  });

  it("leaves the player's transport to the editor's top bar", async () => {
    const { iframe } = await mount();
    const src = new URL(iframe.getAttribute("src")!, "http://editor.test/");
    expect(src.searchParams.has("skip-buttons")).toBe(false);
    expect(src.searchParams.has("step-buttons")).toBe(false);
    expect(src.hash).toMatch(/^#theme=/);
  }, 30000);

  it("holds the caret back from the player while the preview does not follow it, and hands it over for Play", async () => {
    const { channel } = await mount();
    await vi.waitFor(() => expect(channel.posted.length).toBeGreaterThan(0));
    const select = (line: number) =>
      sendProtocolMessage(
        DidSelectTextDocumentMessage.type.notification({
          textDocument: { uri: MAIN },
          selectedRange: {
            start: { line, character: 0 },
            end: { line, character: 0 },
          },
          docChanged: false,
          userEvent: true,
        }),
      );
    const heard = () =>
      channel.posted
        .map((m) => m as { method?: string; params?: any })
        .filter(
          (m) =>
            m.method === "textDocument/didSelect" || m.method === "game/start",
        )
        .map((m) =>
          m.method === "game/start"
            ? "start"
            : `select ${m.params.selectedRange.start.line}`,
        );
    select(1);
    await vi.waitFor(() => expect(heard()).toEqual(["select 1"]));
    workspaceSettings.setPreference("previewFollowsCursor", false);
    select(2);
    select(3);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(heard()).toEqual(["select 1"]);
    runGame(win);
    await vi.waitFor(() =>
      expect(heard()).toEqual(["select 1", "select 3", "start"]),
    );
    select(4);
    await new Promise((resolve) => setTimeout(resolve, 20));
    workspaceSettings.setPreference("previewFollowsCursor", true);
    expect(heard()).toEqual(["select 1", "select 3", "start", "select 4"]);
  }, 30000);

  it("answers the bar's skip by moving the caret to the language server's next beat", async () => {
    const getOffsetSourceLocation = vi.fn(
      async (uri: string, line: number, offset: number) => ({
        file: uri,
        line: line + 3 * offset,
      }),
    );
    (Workspace as unknown as { ls: unknown }).ls = { getOffsetSourceLocation };
    const { channel } = await mount();
    win.openFileEditor("main.sd");
    await win.showDocument(MAIN, {
      start: { line: 4, character: 0 },
      end: { line: 4, character: 0 },
    });
    const selects: unknown[] = [];
    const hear = (e: Event) => {
      const message = (e as CustomEvent).detail;
      if (message?.method === "editor/select") selects.push(message.params);
    };
    window.addEventListener(MessageProtocol.event, hear);
    const request = SkipBeatMessage.type.request({ direction: 1 });
    channel.receive(request);
    await vi.waitFor(() => expect(channel.responses).toHaveLength(1));
    const [answered, result] = channel.responses[0]!;
    expect(answered).toEqual(request);
    expect(await (result as () => Promise<unknown>)()).toEqual({ moved: true });
    expect(getOffsetSourceLocation).toHaveBeenCalledWith(MAIN, 4, 1);
    expect(win.getActiveEditorForPane("logic")?.selectedRange?.start.line).toBe(7);
    window.removeEventListener(MessageProtocol.event, hear);
    expect(selects.at(-1)).toMatchObject({
      textDocument: { uri: MAIN },
      range: { start: { line: 7, character: 0 } },
      userEvent: true,
    });
  }, 30000);

  it("follows the paused state the player reports while the game runs", async () => {
    await mount();
    const report = (paused: boolean) =>
      sendProtocolMessage(
        DidChangeGameStateMessage.type.notification({
          mounted: true,
          programLoaded: true,
          programVersion: 1,
          launchState: paused ? "pause" : "play",
          paused,
          stepping: false,
          run: 1,
          position: null,
          shownBeatDescription: null,
          completion: null,
          ending: null,
        }),
      );
    report(true);
    expect(workspace.current.preview.modes.game.paused).toBeFalsy();
    runGame(win);
    report(true);
    await vi.waitFor(() =>
      expect(workspace.current.preview.modes.game.paused).toBe(true),
    );
    report(false);
    await vi.waitFor(() =>
      expect(workspace.current.preview.modes.game.paused).toBe(false),
    );
  }, 30000);
});

describe("the story's front matter", () => {
  let win: WorkspaceWindow;
  const STORY = "file://proj/main.sd";

  const publish = (uri: string, text: string) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [{ uri, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    });
    const { program } = compiler.compile({ textDocument: { uri } });
    sendProtocolMessage(
      CompiledProgramMessage.type.notification({
        textDocument: { uri, version: 1 },
        program: programSummary(program, true),
      }),
    );
  };

  beforeEach(() => {
    localStorage.clear();
    win = new WorkspaceWindow(Workspace);
    current.window = win;
    workspace.current = {
      ...workspace.current,
      project: { ...workspace.current.project, id: "proj" },
    };
    workspace.storyFrontMatter.value = {};
  });

  afterEach(() => {
    current.window = undefined;
    win.dispose();
  });

  it("follows main's front matter as each compile of the story arrives, and ignores other scripts", () => {
    publish(STORY, ["---", "title: The Long Road", "author: Ada", "---", "", "Hello."].join("\n") + "\n");
    expect(workspace.storyFrontMatter.value).toEqual({ title: ["The Long Road"], author: ["Ada"] });

    publish("file://proj/scripts/other.sd", ["---", "title: Not the story", "---", ""].join("\n") + "\n");
    expect(workspace.storyFrontMatter.value).toEqual({ title: ["The Long Road"], author: ["Ada"] });

    publish(STORY, ["---", "title: A New Name", "---", "", "Hello."].join("\n") + "\n");
    expect(workspace.storyFrontMatter.value).toEqual({ title: ["A New Name"] });

    publish(STORY, "Hello.\n");
    expect(workspace.storyFrontMatter.value).toEqual({});
  });

  it("opens a file of a script ending added under File types in the script editor", () => {
    expect(win.getPaneType("scripts/chapter.story")).toBeNull();
    workspaceSettings.setProjectSetting("scriptFiles", "*.{sd,sdm,story}");
    try {
      expect(win.getPaneType("scripts/chapter.story")).toBe("logic");
      expect(win.getPanelType("scripts/chapter.story")).toBe("scripts");
    } finally {
      workspaceSettings.resetProjectSettings(["scriptFiles"]);
    }
    expect(win.getPaneType("scripts/chapter.story")).toBeNull();
  });

  it("opens main at a line for Edit in Main", async () => {
    workspace.current = {
      ...workspace.current,
      screen: { ...workspace.current.screen, settingsOpen: true },
    };
    await win.editMainAt(0);
    await vi.waitFor(() => expect(workspace.current.screen.settingsOpen).toBe(false));
    const main = workspace.current.panes.logic.panels.main!.activeEditor!;
    expect(workspace.current.pane).toBe("logic");
    expect(main.filename).toBe("main.sd");
    expect(main.selectedRange).toEqual({ start: { line: 0, character: 0 }, end: { line: 0, character: 0 } });
  });
});

describe("Revealing a script from the bar under the game", () => {
  let win: WorkspaceWindow;

  beforeEach(() => {
    localStorage.clear();
    win = new WorkspaceWindow(Workspace);
  });

  afterEach(() => {
    win.dispose();
    delete (document as { fullscreenElement?: Element }).fullscreenElement;
  });

  const uriOf = (path: string) => `file://${workspace.current.project.id}/${path}`;

  it("opens the script on the story route from another route", async () => {
    win.navigateTo("assets");
    expect(workspace.current.pane).toBe("assets");
    const at = { line: 11, character: 0 };
    await win.revealDocument(uriOf("scripts/intro.sd"), { start: at, end: at });
    expect(workspace.current.pane).toBe("logic");
    expect(workspace.current.panes.logic.view).toBe("logic-editor");
    expect(workspace.current.panes.logic.panel).toBe("scripts");
    const editor = workspace.current.panes.logic.panels.scripts!.activeEditor;
    expect(editor?.filename).toBe("scripts/intro.sd");
    expect(editor?.selectedRange).toEqual({ start: at, end: at });
    expect(window.location.hash).toBe("#story");
  });

  it("hands the caret it reveals to the editor as the author's move, so the preview follows it", async () => {
    const selects: unknown[] = [];
    const hear = (e: Event) => {
      const message = (e as CustomEvent).detail;
      if (message?.method === "editor/select") selects.push(message.params);
    };
    window.addEventListener(MessageProtocol.event, hear);
    const at = { line: 58, character: 0 };
    await win.revealDocument(uriOf("main.sd"), { start: at, end: at });
    window.removeEventListener(MessageProtocol.event, hear);
    expect(selects.at(-1)).toMatchObject({ range: { start: at }, userEvent: true });
  });

  it("makes an unopened script the active editor, so the stopped readout and the toggle follow it", async () => {
    const at = { line: 11, character: 0 };
    await win.revealDocument(uriOf("scripts/chapter.sd"), { start: at, end: at });
    expect(win.getActiveEditorForPane("logic")?.filename).toBe("scripts/chapter.sd");
    expect(barPosition(workspace.current)?.label).toBe("chapter : 12");
  });

  it("does not carry another script's selection onto the one it shows", async () => {
    const at = { line: 11, character: 0 };
    await win.revealDocument(uriOf("scripts/chapter.sd"), { start: at, end: at });
    await win.revealDocument(uriOf("scripts/epilogue.sd"));
    const editor = workspace.current.panes.logic.panels.scripts!.activeEditor;
    expect(editor?.filename).toBe("scripts/epilogue.sd");
    expect(editor?.selectedRange).toBeUndefined();
    await win.revealDocument(uriOf("scripts/chapter.sd"), { start: at, end: at });
    await win.revealDocument(uriOf("scripts/chapter.sd"));
    expect(
      workspace.current.panes.logic.panels.scripts!.activeEditor?.selectedRange,
    ).toEqual({ start: at, end: at });
  });

  it("closes an open script's editor when it reveals Main, so Main is the one on screen", async () => {
    const at = { line: 2, character: 0 };
    await win.revealDocument(uriOf("scripts/chapter.sd"), { start: at, end: at });
    expect(workspace.current.panes.logic.panels.scripts!.activeEditor?.open).toBe(true);
    win.navigateTo("assets");
    await win.revealDocument(uriOf("main.sd"), { start: at, end: at });
    expect(workspace.current.panes.logic.panel).toBe("main");
    expect(workspace.current.panes.logic.panels.scripts!.activeEditor?.open).toBe(false);
    expect(workspace.current.panes.logic.panels.scripts!.activeEditor?.filename).toBe(
      "scripts/chapter.sd",
    );
    expect(win.getActiveEditorForPane("logic")?.filename).toBe("main.sd");
    expect(window.location.hash).toBe("#story");
  });

  it("collapses the phone's revealed preview so the script shows", async () => {
    win.expandPreviewPane();
    await win.revealDocument(uriOf("main.sd"));
    expect(workspace.current.preview.revealed).toBe(false);
    expect(workspace.current.panes.logic.panels.main!.activeEditor?.filename).toBe(
      "main.sd",
    );
  });

  it("leaves fullscreen first, since the script is outside the fullscreen preview", async () => {
    const exitFullscreen = vi.fn(async () => {
      delete (document as { fullscreenElement?: Element }).fullscreenElement;
    });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => document.body,
    });
    document.exitFullscreen = exitFullscreen;
    await win.revealDocument(uriOf("main.sd"));
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it("keeps the selection the script's editor reported while fullscreen was closing", async () => {
    const at = (line: number) => ({
      start: { line, character: 0 },
      end: { line, character: 0 },
    });
    await win.revealDocument(uriOf("main.sd"), at(2));
    let exited: () => void = () => {};
    document.exitFullscreen = () =>
      new Promise<void>((resolve) => {
        exited = () => {
          delete (document as { fullscreenElement?: Element }).fullscreenElement;
          resolve();
        };
      });
    Object.defineProperty(document, "fullscreenElement", {
      configurable: true,
      get: () => document.body,
    });
    const revealing = win.revealDocument(uriOf("main.sd"));
    win["handleSelectedEditor"](
      SelectedEditorMessage.type.notification({
        textDocument: { uri: uriOf("main.sd") },
        selectedRange: at(8),
        docChanged: false,
        hasFocus: true,
      }),
    );
    exited();
    await revealing;
    expect(
      workspace.current.panes.logic.panels.main!.activeEditor?.selectedRange,
    ).toEqual(at(8));
  });

});

describe("The preview's top bar", () => {
  let win: WorkspaceWindow;
  let container: HTMLElement;
  let requests: string[] = [];

  const hear = (e: Event) => {
    const message = (e as CustomEvent).detail;
    if (typeof message?.method === "string" && "id" in message && !("result" in message)) {
      requests.push(message.method);
    }
  };

  const show = (game: Record<string, unknown> = {}) => {
    workspace.current = {
      ...workspace.current,
      preview: {
        ...workspace.current.preview,
        modes: { ...workspace.current.preview.modes, game },
      },
    };
    render(h("div", {}, h(PreviewTopBar, {}), h(PreviewDebugToolbar, {})), container);
  };

  const control = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

  const labels = () =>
    Array.from(container.querySelectorAll("button[aria-label]")).map((b) =>
      b.getAttribute("aria-label"),
    );

  const rows = (role: string) =>
    Array.from(container.querySelectorAll<HTMLElement>(`[role="${role}"]`));

  const modeRows = () =>
    Array.from(
      container.querySelectorAll<HTMLElement>(
        '[role="group"][aria-label="Viewing mode"] [role="menuitemradio"]',
      ),
    );

  beforeEach(() => {
    resetPreviewPreferences();
    requests = [];
    window.addEventListener(MessageProtocol.event, hear);
    win = new WorkspaceWindow(Workspace);
    current.window = win;
    container = document.createElement("div");
    document.body.append(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.removeEventListener(MessageProtocol.event, hear);
    current.window = undefined;
    win.dispose();
    resetPreviewPreferences();
    workspace.debugSession.value = {
      ...workspace.debugSession.peek(),
      history: null,
    };
  });

  it("shows Replay beat, the skips and Play while stopped", () => {
    show();
    expect(labels()).toEqual([
      "Viewing mode: Visual Novel",
      "Replay beat",
      "Skip back",
      "Play From Here",
      "Skip forward",
      "Saves",
      "Preview settings",
    ]);
  });

  it("holds Replay beat in the slot Pause and Play Again take, at the same size", () => {
    const sizeOf = (button: HTMLButtonElement | null) =>
      button?.className
        .split(/\s+/)
        .filter((token) => token !== "text-accent" && token !== "text-muted")
        .join(" ");
    const slotOf = (label: string) => {
      const group = control(label)?.closest(".justify-self-start");
      return group?.contains(control("Viewing mode: Visual Novel")) ? "left" : null;
    };
    show();
    const stopped = sizeOf(control("Replay beat"));
    expect(slotOf("Replay beat")).toBe("left");
    show({ running: true });
    expect(control("Replay beat")).toBeNull();
    expect(sizeOf(control("Pause"))).toBe(stopped);
    expect(slotOf("Pause")).toBe("left");
    show({ running: true, paused: true });
    expect(control("Pause")).toBeNull();
    expect(control("Resume")).toBeNull();
    show({ running: true, ended: true });
    expect(control("Replay beat")).toBeNull();
    expect(sizeOf(control("Play Again"))).toBe(stopped);
    expect(slotOf("Play Again")).toBe("left");
  });

  it("plays the shown beat from Replay beat, pressed while it plays, with its shortcut in the title", async () => {
    show();
    const replay = control("Replay beat")!;
    expect(replay.hasAttribute("aria-disabled")).toBe(false);
    expect(replay.getAttribute("aria-pressed")).not.toBe("true");
    expect(replay.title).toMatch(/^Replay beat \(.+\)$/);
    replay.click();
    await vi.waitFor(() => expect(requests).toContain("preview/playBeat"));
    show({ beatPlaying: true });
    expect(control("Replay beat")?.getAttribute("aria-pressed")).toBe("true");
    requests.length = 0;
    control("Replay beat")!.click();
    await vi.waitFor(() => expect(requests).toContain("preview/playBeat"));
  });

  it("disables Replay beat with the reason in its title when no beat can play, and sends nothing", async () => {
    show({ beatRefusal: "This line shows no beat to play." });
    expect(control("Replay beat")?.getAttribute("aria-disabled")).toBe("true");
    expect(control("Replay beat")?.title).toBe("This line shows no beat to play.");
    show({ playRefusal: "Fix the errors to play the story." });
    expect(control("Replay beat")?.getAttribute("aria-disabled")).toBe("true");
    expect(control("Replay beat")?.title).toBe("Fix the errors to play the story.");
    control("Replay beat")!.click();
    win.playBeat();
    await Promise.resolve();
    expect(requests).not.toContain("preview/playBeat");
  });

  it("follows the player's beat state, playing and refused", () => {
    win.syncPreviewBeat({ playing: true, refusal: null });
    expect(workspace.current.preview.modes.game.beatPlaying).toBe(true);
    expect(workspace.current.preview.modes.game.beatRefusal).toBeUndefined();
    win.syncPreviewBeat({ playing: false, refusal: "This line shows no beat to play." });
    expect(workspace.current.preview.modes.game.beatPlaying).toBe(false);
    expect(workspace.current.preview.modes.game.beatRefusal).toBe(
      "This line shows no beat to play.",
    );
  });

  it("pauses, steps and resumes through the debug client while playing, each step's refusal on its button", async () => {
    const uri = "file://local/main.sd";
    let depth = 1;
    const player = (e: Event) => {
      const message = (e as CustomEvent).detail;
      if (!message || !("id" in message) || !("params" in message)) {
        return;
      }
      if (!message.method.startsWith("game/") && message.method !== "preview/gameState") {
        return;
      }
      const at = { start: { line: depth === 1 ? 3 : 9, character: 2 }, end: { line: 3, character: 9 } };
      const results: Record<string, unknown> = {
        "preview/gameState": { launchState: "play", paused: false, run: 1 },
        "game/threads": { threads: [{ id: 0, name: "main" }], run: 1 },
        "game/stackTrace": {
          stackFrames: [{ id: 0, name: "main", location: { uri, range: at } }],
          totalFrames: depth,
        },
        "game/pause": { run: 1 },
        "game/step": { done: true, run: 1 },
      };
      queueMicrotask(() =>
        sendProtocolMessage({
          jsonrpc: "2.0",
          method: message.method,
          id: message.id,
          result: results[message.method] ?? {},
        } as never),
      );
    };
    window.addEventListener(MessageProtocol.event, player);
    try {
      runGame(win);
      show(workspace.current.preview.modes.game);
      expect(labels()).toEqual([
        "Viewing mode: Visual Novel",
        "Pause",
        "Skip back",
        "Stop",
        "Skip forward",
        "Saves",
        "Preview settings",
      ]);
      expect(container.querySelector('[role="toolbar"]')).toBeNull();
      control("Pause")!.click();
      await vi.waitFor(() =>
        expect(workspace.current.preview.modes.game.paused).toBe(true),
      );
      expect(requests).toContain("game/pause");
      await vi.waitFor(() =>
        expect(workspace.debugSession.value.stackTrace?.totalFrames).toBe(1),
      );
      expect(workspace.current.preview.modes.game.position).toEqual({ uri, line: 3 });
      show(workspace.current.preview.modes.game);
      expect(labels()).toEqual([
        "Viewing mode: Visual Novel",
        "Skip back",
        "Stop",
        "Skip forward",
        "Saves",
        "Preview settings",
        "Continue",
        "Step Over",
        "Step Into",
        "Step Out",
        "Toggle breakpoint",
      ]);
      expect(control("Step Over")?.hasAttribute("aria-disabled")).toBe(false);
      expect(control("Step Over")?.title).toBe("Step Over (F10)");
      expect(control("Step Into")?.hasAttribute("aria-disabled")).toBe(false);
      expect(control("Step Out")?.getAttribute("aria-disabled")).toBe("true");
      expect(control("Step Out")?.title).toBe(
        "Nothing is calling, so there is nothing to step out of.",
      );
      control("Step Into")!.click();
      await vi.waitFor(() => expect(requests).toContain("game/step"));
      depth = 2;
      sendProtocolMessage({
        jsonrpc: "2.0",
        method: "game/stepped",
        params: { location: { uri, range: {} }, run: 1, history: { canStepOut: true } },
      } as never);
      await vi.waitFor(() =>
        expect(workspace.debugSession.value.stackTrace?.totalFrames).toBe(2),
      );
      expect(workspace.current.preview.modes.game.position).toEqual({ uri, line: 9 });
      show(workspace.current.preview.modes.game);
      expect(control("Step Out")?.hasAttribute("aria-disabled")).toBe(false);
      control("Step Out")!.click();
      await vi.waitFor(() =>
        expect(requests.filter((method) => method === "game/step")).toHaveLength(2),
      );
      control("Continue")!.click();
      await vi.waitFor(() =>
        expect(workspace.current.preview.modes.game.paused).toBe(false),
      );
      expect(requests).toContain("game/continue");
      show(workspace.current.preview.modes.game);
      expect(container.querySelector('[role="toolbar"]')).toBeNull();
      expect(control("Pause")).not.toBeNull();
    } finally {
      window.removeEventListener(MessageProtocol.event, player);
    }
  });

  it("keeps the steps out of the bar on phones and steps from the toolbar with one tap each, each with its refusal", async () => {
    layoutMock.value = "phone";
    try {
      show({ running: true, paused: true });
      expect(labels()).toEqual([
        "Viewing mode: Visual Novel",
        "Skip back",
        "Stop",
        "Skip forward",
        "Saves",
        "Preview settings",
        "Continue",
        "Step Over",
        "Step Into",
        "Step Out",
        "Toggle breakpoint",
      ]);
      expect(
        rows("menuitem").filter((row) => /Step|breakpoint/.test(row.textContent ?? "")),
      ).toEqual([]);
      expect(
        ["Step Over", "Step Into", "Step Out"].map((label) => [
          label,
          control(label)?.getAttribute("aria-disabled") ?? null,
          control(label)?.title,
        ]),
      ).toEqual([
        ["Step Over", null, "Step Over (F10)"],
        ["Step Into", null, expect.stringMatching(/^Step Into/)],
        ["Step Out", "true", "Nothing is calling, so there is nothing to step out of."],
      ]);
      const stepGame = vi.spyOn(win, "stepGame").mockResolvedValue(true);
      control("Step Over")!.click();
      await vi.waitFor(() => expect(stepGame).toHaveBeenCalledWith("over"));
      control("Step Over")!.click();
      await vi.waitFor(() => expect(stepGame).toHaveBeenCalledTimes(2));
    } finally {
      layoutMock.value = "desktop";
    }
  });

  it("offers Play Again instead of Pause once the story has ended, with no debug toolbar", () => {
    show({ running: true, ended: true, paused: true });
    expect(labels()).toEqual([
      "Viewing mode: Visual Novel",
      "Play Again",
      "Skip back",
      "Stop",
      "Skip forward",
      "Saves",
      "Preview settings",
    ]);
    expect(container.querySelector('[role="toolbar"]')).toBeNull();
  });

  it("runs no step the bar refuses, so a key cannot get past a disabled button", async () => {
    const stepOut = vi.spyOn(win.debug, "stepOut").mockResolvedValue(true);
    const next = vi.spyOn(win.debug, "next").mockResolvedValue(true);
    show({ running: true, paused: true });
    expect(await win.stepGame("out")).toBe(false);
    show({ running: true, paused: true, choosing: true });
    expect(await win.stepGame("over")).toBe(false);
    show({ running: true, ended: true });
    expect(await win.stepGame("over")).toBe(false);
    show({ running: true });
    expect(await win.stepGame("over")).toBe(false);
    expect(stepOut).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    show({ running: true, paused: true });
    expect(await win.stepGame("over")).toBe(true);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("disables every step at a choice menu", () => {
    show({ running: true, paused: true, choosing: true });
    for (const step of ["Step Over", "Step Into", "Step Out"]) {
      expect(control(step)?.getAttribute("aria-disabled")).toBe("true");
      expect(control(step)?.title).toBe("Make a choice to step on.");
    }
  });

  it("skips by beat from both skip buttons, and by choice with Shift", async () => {
    const skipBeat = vi.spyOn(win, "skipBeat").mockResolvedValue(true);
    show();
    control("Skip forward")!.click();
    await vi.waitFor(() => expect(skipBeat.mock.calls).toEqual([[1, "beat"]]));
    control("Skip back")!.click();
    await vi.waitFor(() =>
      expect(skipBeat.mock.calls).toEqual([[1, "beat"], [-1, "beat"]]),
    );
    control("Skip back")!.dispatchEvent(
      new MouseEvent("click", { bubbles: true, shiftKey: true }),
    );
    await vi.waitFor(() =>
      expect(skipBeat.mock.calls.at(-1)).toEqual([-1, "choice"]),
    );
  });

  const history = (change: Record<string, unknown> = {}) => ({
    canRollBack: true,
    canRollForward: true,
    behindLatest: true,
    canStepOut: false,
    rollBackRefusal: null,
    rollForwardRefusal: null,
    skipForwardRefusal: null,
    stepRefusal: "Make the choice, or skip to the latest beat, to step on.",
    stepOutRefusal: "Nothing is calling, so there is nothing to step out of.",
    ...change,
  });

  const holding = (change: Record<string, unknown> = {}) => {
    workspace.debugSession.value = {
      ...workspace.debugSession.peek(),
      history: history(change),
    } as never;
  };

  it("rolls the run back and forward while playing, by beat and by choice", async () => {
    const rollBack = vi.spyOn(win.debug, "rollBack").mockResolvedValue(true);
    const rollForward = vi.spyOn(win.debug, "rollForward").mockResolvedValue(true);
    show({ running: true });
    holding();
    expect(await win.skipBeat(-1)).toBe(true);
    expect(await win.skipBeat(-1, "choice")).toBe(true);
    expect(await win.skipBeat(1)).toBe(true);
    expect(await win.skipBeat(1, "choice")).toBe(true);
    expect(rollBack.mock.calls).toEqual([["beat"], ["choice"]]);
    expect(rollForward.mock.calls).toEqual([["beat"], ["choice"]]);
  });

  it("disables Skip back at the run's first beat and Skip forward at a choice, with their reasons", async () => {
    const rollBack = vi.spyOn(win.debug, "rollBack").mockResolvedValue(true);
    const rollForward = vi.spyOn(win.debug, "rollForward").mockResolvedValue(true);
    holding({
      canRollBack: false,
      canRollForward: false,
      behindLatest: false,
      rollBackRefusal: "Nothing to go back to.",
      rollForwardRefusal: "No later played beat. Continue the story to play more.",
      skipForwardRefusal: "Make a choice to skip on.",
      stepRefusal: null,
    });
    show({ running: true });
    expect(control("Skip back")?.getAttribute("aria-disabled")).toBe("true");
    expect(control("Skip back")?.title).toBe("Nothing to go back to.");
    expect(control("Skip forward")?.getAttribute("aria-disabled")).toBe("true");
    expect(control("Skip forward")?.title).toBe("Make a choice to skip on.");
    const skipBeat = vi.spyOn(win, "skipBeat");
    control("Skip back")!.click();
    control("Skip forward")!.click();
    expect(await win.skipBeat(-1)).toBe(false);
    expect(await win.skipBeat(1)).toBe(false);
    expect(skipBeat).toHaveBeenCalledTimes(2);
    expect(rollBack).not.toHaveBeenCalled();
    expect(rollForward).not.toHaveBeenCalled();
  });

  it("disables every step behind the latest beat, with how to step on", () => {
    holding();
    show({ running: true, paused: true });
    for (const step of ["Step Over", "Step Into", "Step Out"]) {
      expect(control(step)?.getAttribute("aria-disabled")).toBe("true");
      expect(control(step)?.title).toBe(
        "Make the choice, or skip to the latest beat, to step on.",
      );
    }
    expect(control("Skip back")?.hasAttribute("aria-disabled")).toBe(false);
    expect(control("Skip back")?.title).toBe("Skip back");
  });

  it("opens a restored choice menu to the author, and closes it on a restored beat with none", () => {
    show();
    runGame(win);
    const rolled = (choices: string[]) =>
      sendProtocolMessage({
        jsonrpc: "2.0",
        method: "game/rolled",
        params: {
          restored: { beat: 1, location: null, choices, chosen: 0 },
          history: history(),
          run: 1,
        },
      } as never);
    expect(workspace.current.preview.modes.game.choosing).toBeFalsy();
    rolled(["Stay.", "Leave."]);
    expect(workspace.current.preview.modes.game.choosing).toBe(true);
    rolled([]);
    expect(workspace.current.preview.modes.game.choosing).toBe(false);
  });

  it("writes the workspace cache it still owes when it is disposed, and nothing after", () => {
    vi.useFakeTimers();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    try {
      show();
      runGame(win);
      setItem.mockClear();
      win.dispose();
      expect(setItem.mock.calls.map(([key]) => key)).toEqual([
        "workspace/" + workspace.current.project.id,
      ]);
      vi.advanceTimersByTime(1000);
      expect(setItem).toHaveBeenCalledTimes(1);
    } finally {
      setItem.mockRestore();
      vi.useRealTimers();
    }
  });

  it("keeps the source-order skip when no run is playing", async () => {
    const rollBack = vi.spyOn(win.debug, "rollBack").mockResolvedValue(true);
    holding({ canRollBack: false, rollBackRefusal: "Nothing to go back to." });
    show();
    expect(control("Skip back")?.hasAttribute("aria-disabled")).toBe(false);
    await win.skipBeat(-1);
    expect(rollBack).not.toHaveBeenCalled();
  });

  it("lists the viewing modes with the current one checked, and choosing one writes the preference", async () => {
    show();
    expect(
      modeRows().map((row) => [
        row.querySelector("strong")?.textContent,
        row.getAttribute("aria-checked"),
      ]),
    ).toEqual([
      ["Visual Novel", "true"],
      ["Interactive Fiction", "false"],
      ["Screenplay", "false"],
    ]);
    expect(modeRows()[1]!.querySelector("small")?.textContent).toBe(
      "Play your game as a stream of text and choices",
    );
    expect(modeRows()[1]!.querySelector("svg")).not.toBeNull();
    modeRows()[1]!.click();
    await vi.waitFor(() =>
      expect(workspaceSettings.preferences.value.previewMode).toBe(
        "textstream",
      ),
    );
    render(h(PreviewTopBar, {}), container);
    expect(control("Viewing mode: Interactive Fiction")?.textContent).toBe("Interactive Fiction");
    expect(
      modeRows().map((row) => row.getAttribute("aria-checked")),
    ).toEqual(["false", "true", "false"]);
    modeRows()[2]!.click();
    await vi.waitFor(() =>
      expect(workspaceSettings.preferences.value.previewMode).toBe(
        "screenplay",
      ),
    );
    render(h(PreviewTopBar, {}), container);
    expect(labels()).toEqual([
      "Viewing mode: Screenplay",
      "Skip back",
      "Play From Here",
      "Skip forward",
      "Preview settings",
    ]);
  });

  it("keeps the whole transport in Screenplay mode, playing the story through the page", () => {
    workspaceSettings.setPreference("previewMode", "screenplay");
    show({ running: true });
    expect(labels()).toEqual([
      "Viewing mode: Screenplay",
      "Pause",
      "Skip back",
      "Stop",
      "Skip forward",
      "Preview settings",
    ]);
  });

  it("lists the quick toggles of the mode on screen, and each writes its preference", () => {
    show();
    const quickToggles = () => rows("menuitemcheckbox").filter((row) => row.querySelector("strong"));
    const names = () =>
      quickToggles().map((row) => [
        row.querySelector("strong")?.textContent,
        row.getAttribute("aria-checked"),
      ]);
    expect(names()).toEqual([
      ["Game preview follows cursor", "true"],
      ["Game preview follows played choices and values", "true"],
      ["Auto-play beats", "false"],
      ["Play beat audio", "false"],
      ["Play inspector audio", "true"],
      ["Show idle animations", "true"],
      ["Color typing pauses", "false"],
    ]);
    quickToggles()[3]!.click();
    quickToggles()[5]!.click();
    quickToggles()[6]!.click();
    quickToggles()[0]!.click();
    expect(workspaceSettings.preferences.value).toMatchObject({
      previewFollowsCursor: false,
      previewPlayAudio: true,
      previewPlayInspectorAudio: true,
      previewIdleAnimations: false,
      previewTypingPauses: true,
    });
    render(h(PreviewTopBar, {}), container);
    expect(names()).toEqual([
      ["Game preview follows cursor", "false"],
      ["Game preview follows played choices and values", "true"],
      ["Auto-play beats", "false"],
      ["Play beat audio", "true"],
      ["Play inspector audio", "true"],
      ["Show idle animations", "false"],
      ["Color typing pauses", "true"],
    ]);
    workspaceSettings.setPreference("previewMode", "textstream");
    render(h(PreviewTopBar, {}), container);
    expect(names()).toEqual([
      ["Game preview follows cursor", "false"],
      ["Game preview follows played choices and values", "true"],
      ["Auto-play beats", "false"],
      ["Play beat audio", "true"],
      ["Play inspector audio", "true"],
    ]);
    workspaceSettings.setPreference("previewMode", "screenplay");
    render(h(PreviewTopBar, {}), container);
    expect(names()).toEqual([
      ["Sync screenplay and editor scroll position", "true"],
      ["Screenplay paper matches my theme", "false"],
      ["Screenplay paper texture", "false"],
    ]);
    rows("menuitemcheckbox")[0]!.click();
    rows("menuitemcheckbox")[1]!.click();
    rows("menuitemcheckbox")[2]!.click();
    expect(workspaceSettings.preferences.value).toMatchObject({
      previewScreenplaySync: false,
      screenplayPaper: "theme",
      screenplayPaperTexture: true,
    });
    render(h(PreviewTopBar, {}), container);
    expect(names()).toEqual([
      ["Sync screenplay and editor scroll position", "false"],
      ["Screenplay paper matches my theme", "true"],
      ["Screenplay paper texture", "true"],
    ]);
    rows("menuitemcheckbox")[1]!.click();
    expect(workspaceSettings.preferences.value.screenplayPaper).toBe("paper");
  });

  describe("Toggle breakpoint", () => {
    const at = (line: number) => ({
      start: { line, character: 2 },
      end: { line, character: 2 },
    });

    const caretIn = (filename: string | undefined, line?: number) => {
      workspace.current = {
        ...workspace.current,
        pane: "logic",
        panes: {
          ...workspace.current.panes,
          logic: {
            ...workspace.current.panes.logic,
            view: undefined,
            panel: "main",
            panels: {
              ...workspace.current.panes.logic.panels,
              main: {
                ...workspace.current.panes.logic.panels.main,
                activeEditor: {
                  filename,
                  ...(line == null ? {} : { selectedRange: at(line) }),
                },
              },
            },
          },
        },
      };
    };

    const answerAsEditor = () => {
      const asked: string[] = [];
      let lines: number[] = [];
      const editor = (e: Event) => {
        const message = (e as CustomEvent).detail;
        if (!ToggleEditorBreakpointMessage.type.is(message)) {
          return;
        }
        const uri = message.params.textDocument.uri;
        asked.push(uri);
        const line =
          workspace.current.panes.logic.panels.main!.activeEditor!.selectedRange!
            .start.line;
        lines = lines.includes(line)
          ? lines.filter((l) => l !== line)
          : [...lines, line];
        queueMicrotask(() => {
          sendProtocolMessage(
            ChangedEditorBreakpointsMessage.type.notification({
              textDocument: { uri },
              breakpointLines: lines,
            }),
          );
          sendProtocolMessage(
            ToggleEditorBreakpointMessage.type.response(message.id, { line }),
          );
        });
      };
      window.addEventListener(MessageProtocol.event, editor);
      return {
        asked,
        stop: () => window.removeEventListener(MessageProtocol.event, editor),
      };
    };

    const mainUri = () => `file://${workspace.current.project.id}/main.sd`;

    it("asks the active script's editor to toggle the caret line, and the store follows the editor's report", async () => {
      const editor = answerAsEditor();
      vi.spyOn(win.debug, "setBreakpoints").mockResolvedValue(undefined as never);
      try {
        caretIn("main.sd", 4);
        show({ running: true, paused: true });
        const button = control("Toggle breakpoint")!;
        expect(button.hasAttribute("aria-disabled")).toBe(false);
        button.click();
        await vi.waitFor(() =>
          expect(workspace.current.debug.breakpoints[mainUri()]).toEqual([4]),
        );
        expect(editor.asked).toEqual([mainUri()]);
        control("Toggle breakpoint")!.click();
        await vi.waitFor(() =>
          expect(workspace.current.debug.breakpoints[mainUri()]).toEqual([]),
        );
        expect(editor.asked).toEqual([mainUri(), mainUri()]);
      } finally {
        editor.stop();
      }
    });

    it("is disabled, asking nothing, while no script has a caret", async () => {
      const toggle = vi.spyOn(win, "toggleBreakpointAtCaret");
      caretIn(undefined);
      show({ running: true, paused: true });
      const button = control("Toggle breakpoint")!;
      expect(button.getAttribute("aria-disabled")).toBe("true");
      expect(button.title).toBe(
        "Put the caret on a script line to toggle its breakpoint.",
      );
      button.click();
      await new Promise((resolve) => setTimeout(resolve));
      expect(toggle).not.toHaveBeenCalled();
      expect(requests).not.toContain(ToggleEditorBreakpointMessage.method);
    });

    it("sits in the toolbar on phones, outside the settings menu, and runs the same toggle", async () => {
      layoutMock.value = "phone";
      const toggle = vi
        .spyOn(win, "toggleBreakpointAtCaret")
        .mockResolvedValue();
      try {
        caretIn("main.sd", 2);
        show({ running: true, paused: true });
        const button = container.querySelector<HTMLButtonElement>(
          '[role="toolbar"] button[aria-label="Toggle breakpoint"]',
        )!;
        expect(button.hasAttribute("aria-disabled")).toBe(false);
        expect(
          rows("menuitem").some((r) => r.textContent?.includes("Toggle breakpoint")),
        ).toBe(false);
        button.click();
        await vi.waitFor(() => expect(toggle).toHaveBeenCalledWith("main.sd"));
        caretIn("main.sd");
        show({ running: true, paused: true });
        const refused = control("Toggle breakpoint")!;
        expect(refused.getAttribute("aria-disabled")).toBe("true");
        expect(refused.title).toBe(
          "Put the caret on a script line to toggle its breakpoint.",
        );
      } finally {
        layoutMock.value = "desktop";
      }
    });
  });
});

describe("The Screenplay viewing mode", () => {
  let win: WorkspaceWindow;
  let container: HTMLElement;
  let requests: string[] = [];

  const hear = (e: Event) => {
    const message = (e as CustomEvent).detail;
    if (typeof message?.method === "string" && "id" in message && !("result" in message)) {
      requests.push(message.method);
    }
  };

  const setGame = (game: Record<string, unknown>) => {
    workspace.current = {
      ...workspace.current,
      preview: {
        ...workspace.current.preview,
        modes: { ...workspace.current.preview.modes, game },
      },
    };
  };

  const page = () => {
    render(h(PreviewScreenplay, {}), container);
    return screenplayProps.at(-1)!;
  };

  const exportConfig = () =>
    Object.getOwnPropertyDescriptor(WorkspacePrint.prototype, "config")!.get!.call(undefined);

  const region = () => container.querySelector<HTMLElement>('[role="region"][aria-label="Screenplay"]')!;

  beforeEach(() => {
    resetPreviewPreferences();
    screenplayProps.length = 0;
    requests = [];
    window.addEventListener(MessageProtocol.event, hear);
    win = new WorkspaceWindow(Workspace);
    current.window = win;
    container = document.createElement("div");
    document.body.append(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    window.removeEventListener(MessageProtocol.event, hear);
    current.window = undefined;
    win.dispose();
    setGame({});
    workspaceSettings.resetProjectSettings(SCREENPLAY_SETTING_KEYS);
    resetPreviewPreferences();
  });

  it("draws the page from the very config object the PDF and HTML exports send", () => {
    workspaceSettings.setProjectSetting("screenplaySceneNumbers", "left");
    workspaceSettings.setProjectSetting("screenplayHeadingsBold", true);
    workspaceSettings.setProjectSetting("screenplayPaperSize", "a4");
    const config = page()["config"];
    expect(config).toBe(exportConfig());
    expect(config).toMatchObject({
      screenplay_print_scene_numbers: "left",
      screenplay_print_headings_bold: true,
      screenplay_print_paper_size: "a4",
    });
    workspaceSettings.setProjectSetting("screenplayPaperSize", "usletter");
    const changed = page()["config"];
    expect(changed).toBe(exportConfig());
    expect(changed).toMatchObject({ screenplay_print_paper_size: "usletter" });
  });

  it("passes the paper colour, texture and sync preferences to the page", () => {
    expect(page()).toMatchObject({ paper: "paper", texture: false, syncScroll: true });
    workspaceSettings.setPreference("screenplayPaper", "theme");
    workspaceSettings.setPreference("screenplayPaperTexture", true);
    workspaceSettings.setPreference("previewScreenplaySync", false);
    expect(page()).toMatchObject({ paper: "theme", texture: true, syncScroll: false });
  });

  it("plays through the page: a click or Enter continues the story, and the run's picks reach the page", async () => {
    expect(page()["playing"]).toBe(false);
    region().click();
    region().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve));
    expect(requests).not.toContain("game/continue");

    const picks = { "file:///main.sd": [4] };
    setGame({ running: true, picks });
    expect(page()).toMatchObject({ playing: true, picks });
    region().click();
    await vi.waitFor(() => expect(requests.filter((m) => m === "game/continue")).toHaveLength(1));
    region().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(requests.filter((m) => m === "game/continue")).toHaveLength(2));

    setGame({ running: true, paused: true });
    page();
    region().click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(requests.filter((m) => m === "game/continue")).toHaveLength(2);
  });

  it("takes keyboard focus from a click on the page while playing, so the next Enter continues there", async () => {
    setGame({ running: true });
    page();
    const elsewhere = document.body.appendChild(document.createElement("textarea"));
    elsewhere.focus();
    const inner = container.querySelector("[data-screenplay-page]")!;
    const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    inner.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(region());
    region().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await vi.waitFor(() => expect(requests.filter((m) => m === "game/continue")).toHaveLength(1));
    elsewhere.remove();
  });

  it("keeps the game's player mounted, out of sight, while the page is on screen", () => {
    workspaceSettings.setPreference("previewMode", "screenplay");
    render(h(Preview, {}), container);
    const iframe = container.querySelector("iframe#iframe");
    expect(iframe).not.toBeNull();
    expect(iframe!.closest(".hidden")).not.toBeNull();
    expect(region()).not.toBeNull();
    workspaceSettings.setPreference("previewMode", "game");
    render(h(Preview, {}), container);
    expect(container.querySelector("iframe#iframe")!.closest(".hidden")).toBeNull();
    expect(region()).toBeNull();
  });
});

describe("The preview's top bar in a narrow pane", () => {
  let win: WorkspaceWindow;
  let container: HTMLElement;

  const show = (game: Record<string, unknown>) => {
    workspace.current = {
      ...workspace.current,
      preview: {
        ...workspace.current.preview,
        modes: { ...workspace.current.preview.modes, game },
      },
    };
    render(h(PreviewTopBar, {}), container);
  };

  const bar = () =>
    container.querySelector<HTMLElement>('[aria-label="Playback controls"]')!;

  const modeTrigger = () =>
    container.querySelector<HTMLElement>('button[aria-label^="Viewing mode"]')!;

  beforeEach(() => {
    resetPreviewPreferences();
    win = new WorkspaceWindow(Workspace);
    current.window = win;
    container = document.createElement("div");
    document.body.append(container);
  });

  afterEach(() => {
    render(null, container);
    container.remove();
    current.window = undefined;
    win.dispose();
    resetPreviewPreferences();
  });

  it("marks the bar as running only while a run exists, playing, paused or ended", () => {
    show({});
    expect(bar().hasAttribute("data-running")).toBe(false);
    for (const game of [
      { running: true },
      { running: true, paused: true },
      { running: true, ended: true },
    ]) {
      show(game);
      expect(bar().hasAttribute("data-running")).toBe(true);
    }
  });

  it("lays the bar out by the same rules stopped and running: the preview inset, side tracks no narrower than their controls, no gaps with a 4px inset under 420px, and the mode trigger hidden under 360px", () => {
    show({});
    const stopped = [bar(), ...bar().children].map((element) => element.className);
    show({ running: true });
    expect([bar(), ...bar().children].map((element) => element.className)).toEqual(stopped);
    const classes = bar().className.split(/\s+/);
    expect(classes).toEqual(
      expect.arrayContaining([
        "grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)]",
        "px-2.5",
        "@max-[420px]:px-1",
        "@max-[420px]:gap-0",
      ]),
    );
    for (const group of [...bar().children].slice(1)) {
      expect(group.className.split(/\s+/)).toContain("@max-[420px]:gap-0");
    }
    expect(stopped.join(" ")).not.toMatch(/data-\[running\]/);
    expect(classes).not.toContain("@max-[480px]:px-1");
    expect(modeTrigger().className.split(/\s+/)).toEqual(
      expect.arrayContaining(["@max-[480px]:w-11", "@max-[360px]:hidden"]),
    );
  });

  it("collapses the mode trigger by the same rules whether the game is stopped or running", () => {
    show({});
    const stopped = modeTrigger().className;
    const stoppedBar = bar().className.split(/\s+/);
    show({ running: true });
    expect(modeTrigger().className).toBe(stopped);
    expect(stoppedBar).toContain("px-2.5");
    expect(stoppedBar).not.toContain("@max-[480px]:px-1");
    expect(stopped).not.toMatch(/data-\[running\]/);
  });

  it("keeps Button's 44px minimum width on the mode trigger", async () => {
    show({});
    const { default: RealButton } = await vi.importActual<
      typeof import("../../../packages/impower-ui/src/components/button/Button")
    >("../../../packages/impower-ui/src/components/button/Button");
    const probe = document.createElement("div");
    render(
      h(RealButton, { variant: "quiet", class: modeTrigger().className }),
      probe,
    );
    const classes = probe.querySelector("button")!.className.split(/\s+/);
    expect(classes).toContain("min-w-11");
    expect(classes).toContain("min-h-11");
    expect(classes).not.toContain("min-w-0");
    render(null, probe);
  });
});

describe("readNameAtCaret on an asset's definition (#2171)", () => {
  const TEXT = "scene start\n  [[show portrait mara_smile]]\nend\n";
  const nameRange = { start: { line: 1, character: 18 }, end: { line: 1, character: 28 } };
  const fileStart = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };

  const nameFor = async (assetPath: string) => {
    const projectId = workspace.current.project.id;
    const assetUri = `file://${projectId}/${assetPath}`;
    const ls = {
      initialization: async () => {},
      connection: {
        sendRequest: async (method: string) =>
          method === "textDocument/documentHighlight"
            ? [{ range: nameRange, kind: 2 }]
            : [{ uri: assetUri, range: fileStart }],
      },
    };
    const win = new WorkspaceWindow({ ...Workspace, ls } as unknown as typeof Workspace);
    const reader = win as unknown as { requestEditor: () => Promise<unknown> };
    reader.requestEditor = async () => ({
      textDocument: { uri: `file://${projectId}/main.sd`, text: TEXT, version: 1 },
      caret: { line: 1, character: 22 },
    });
    try {
      return await win.readNameAtCaret("main.sd");
    } finally {
      win.dispose();
    }
  };

  it("leaves a picture inside the assets folder open to go to", async () => {
    const name = await nameFor("assets/images/mara_smile.png");
    expect(name).toMatchObject({ name: "mara_smile", kind: "picture" });
    expect(name?.definition).not.toBeNull();
    expect(name?.outsideAssets).toBeUndefined();
  });

  it("marks a picture outside the assets folder, which the Assets page does not list", async () => {
    const name = await nameFor("images/mara_smile.png");
    expect(name).toMatchObject({ name: "mara_smile", kind: "picture", outsideAssets: true });
  });
});
