import type { PublishDiagnosticsParams } from "@impower/spark-editor-protocol/src/protocols/textDocument/PublishDiagnosticsMessage";
import { signal } from "@preact/signals";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DocumentSymbol } from "vscode-languageserver-protocol";
import WorkspaceOutline, {
  firstContentLine,
} from "../../src/modules/spark-editor/workspace/WorkspaceOutline";
import workspace from "../../src/modules/spark-editor/workspace/WorkspaceStore";

const MAIN = "file://p/main.sd";
const OTHER = "file://p/other.sd";

const scene = (name: string): DocumentSymbol => ({
  name,
  kind: 5,
  range: { start: { line: 1, character: 0 }, end: { line: 3, character: 3 } },
  selectionRange: {
    start: { line: 1, character: 0 },
    end: { line: 1, character: 6 + name.length },
  },
});

const setup = () => {
  const opened = signal<string | undefined>(MAIN);
  let publish: (params: PublishDiagnosticsParams) => void = () => {};
  const getDocumentSymbols = vi.fn(async (uri: string) => [
    scene(uri === MAIN ? "harbor" : "dock"),
  ]);
  const files = new Set([MAIN, OTHER]);
  const getFileText = vi.fn(async (uri: string) =>
    uri === MAIN ? "\n// note\nscene harbor\n" : "scene dock\n",
  );
  const outline = new WorkspaceOutline({
    openedUri: () => opened.value,
    hasFile: (uri) => files.has(uri),
    getDocumentSymbols,
    getFileText,
    onPublishedDiagnostics: (listener) => {
      publish = listener;
      return () => {};
    },
  });
  return {
    outline,
    opened,
    publish: (p: PublishDiagnosticsParams) => publish(p),
    getDocumentSymbols,
    getFileText,
    files,
  };
};

let current: WorkspaceOutline | undefined;

afterEach(() => {
  current?.dispose();
  current = undefined;
  workspace.outline.value = null;
});

describe("the outline's symbol source", () => {
  it("reads the opened script's symbols, and again whenever its diagnostics are published", async () => {
    const { outline, publish, getDocumentSymbols } = setup();
    current = outline;
    await vi.waitFor(() => expect(workspace.outline.value?.uri).toBe(MAIN));
    expect(workspace.outline.value!.symbols.map((s) => s.name)).toEqual([
      "harbor",
    ]);
    expect(workspace.outline.value!.firstContentLine).toBe(2);
    const error = {
      range: {
        start: { line: 2, character: 0 },
        end: { line: 2, character: 1 },
      },
      message: "broken",
      severity: 1 as const,
    };
    publish({ uri: OTHER, diagnostics: [error] });
    expect(getDocumentSymbols).toHaveBeenCalledTimes(1);
    publish({ uri: MAIN, diagnostics: [error] });
    await vi.waitFor(() =>
      expect(workspace.outline.value!.diagnostics).toEqual([error]),
    );
    expect(getDocumentSymbols).toHaveBeenCalledTimes(2);
  });

  it("follows the opened script and keeps the diagnostics last published for it", async () => {
    const { outline, opened, publish } = setup();
    current = outline;
    const warning = {
      range: {
        start: { line: 0, character: 0 },
        end: { line: 0, character: 1 },
      },
      message: "odd",
      severity: 2 as const,
    };
    publish({ uri: OTHER, diagnostics: [warning] });
    opened.value = OTHER;
    await vi.waitFor(() => expect(workspace.outline.value?.uri).toBe(OTHER));
    expect(workspace.outline.value!.symbols.map((s) => s.name)).toEqual([
      "dock",
    ]);
    expect(workspace.outline.value!.diagnostics).toEqual([warning]);
    opened.value = undefined;
    await vi.waitFor(() => expect(workspace.outline.value).toBeNull());
  });

  it("keeps the first content line when the script's text cannot be read", async () => {
    const { outline, opened, getFileText } = setup();
    current = outline;
    await vi.waitFor(() => expect(workspace.outline.value?.uri).toBe(MAIN));
    getFileText.mockRejectedValueOnce(new DOMException("locked", "NotReadableError"));
    await outline.refresh();
    expect(workspace.outline.value!.firstContentLine).toBe(2);
    getFileText.mockResolvedValueOnce("");
    await outline.refresh();
    expect(workspace.outline.value!.firstContentLine).toBe(2);
    getFileText.mockResolvedValueOnce("scene harbor\n");
    await outline.refresh();
    expect(workspace.outline.value!.firstContentLine).toBe(0);
    getFileText.mockResolvedValueOnce("// only\n");
    await outline.refresh();
    expect(workspace.outline.value!.firstContentLine).toBeUndefined();
    getFileText.mockRejectedValueOnce(new Error("unreadable"));
    opened.value = OTHER;
    await vi.waitFor(() => expect(workspace.outline.value?.uri).toBe(OTHER));
    expect(workspace.outline.value!.firstContentLine).toBeUndefined();
  });

  it("does not read the opened script again once it no longer exists", async () => {
    const { outline, publish, getDocumentSymbols, getFileText, files } =
      setup();
    current = outline;
    await vi.waitFor(() => expect(workspace.outline.value?.uri).toBe(MAIN));
    getDocumentSymbols.mockClear();
    getFileText.mockClear();
    files.delete(MAIN);
    publish({ uri: MAIN, diagnostics: [] });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getFileText).not.toHaveBeenCalled();
    expect(getDocumentSymbols).not.toHaveBeenCalled();
    expect(workspace.outline.value?.uri).toBe(MAIN);
  });

  it("debounces rapid diagnostic publishes into a single symbol refresh and cancels on dispose", async () => {
    vi.useFakeTimers();
    try {
      const { outline, publish, getDocumentSymbols, getFileText } = setup();
      current = outline;
      for (let i = 0; i < 6; i++) await Promise.resolve();
      expect(workspace.outline.value?.uri).toBe(MAIN);
      getDocumentSymbols.mockClear();
      getFileText.mockClear();

      publish({ uri: MAIN, diagnostics: [] });
      vi.advanceTimersByTime(50);
      publish({ uri: MAIN, diagnostics: [] });
      vi.advanceTimersByTime(50);
      publish({ uri: MAIN, diagnostics: [] });
      vi.advanceTimersByTime(100);
      expect(getDocumentSymbols).not.toHaveBeenCalled();
      expect(getFileText).not.toHaveBeenCalled();

      vi.advanceTimersByTime(200);
      for (let i = 0; i < 6; i++) await Promise.resolve();
      expect(getDocumentSymbols).toHaveBeenCalledTimes(1);
      expect(getFileText).toHaveBeenCalledTimes(1);

      getDocumentSymbols.mockClear();
      publish({ uri: MAIN, diagnostics: [] });
      outline.dispose();
      vi.advanceTimersByTime(500);
      expect(getDocumentSymbols).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("finds the first line with content, skipping blank and comment lines", () => {
    expect(firstContentLine("\n  \n// x\nVAR = 1\n")).toBe(3);
    expect(firstContentLine("\n// only\n")).toBeUndefined();
    expect(firstContentLine("/* a\nnote */\n\nVAR = 1\n")).toBe(3);
    expect(firstContentLine("/* a */ /* b\nc */ VAR = 1\n")).toBe(1);
    expect(firstContentLine("/*x*/\n/* never closed\nVAR = 1\n")).toBeUndefined();
  });
});
