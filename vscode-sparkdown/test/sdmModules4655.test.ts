import { readFileSync } from "node:fs";
import { globToRegex } from "@impower/jsonrpc/src/common/utils/globToRegex";
import { beforeEach, describe, expect, it, vi } from "vitest";

const FOLDER = "file:///project/";

const state = vi.hoisted(() => ({
  documents: new Map<string, { languageId: string; version: number }>(),
  posted: [] as { params: { scripts: string[] } }[],
}));

const uriOf = (path: string) => ({
  path: `/project/${path}`,
  fsPath: `/project/${path}`,
  toString: () => FOLDER + path,
});

vi.mock("vscode", () => ({
  ProgressLocation: { Notification: 15 },
  window: {
    withProgress: (_options: unknown, task: (progress: unknown, token: unknown) => unknown) =>
      task({ report: () => {} }, { isCancellationRequested: false }),
    showWarningMessage: () => {},
    showInformationMessage: () => {},
  },
  workspace: {
    getConfiguration: () => ({ scriptFiles: "*.{sd,sdm,luau}", fontFiles: "*.ttf" }),
    findFiles: async (pattern: string) =>
      pattern.endsWith(".ttf") ? [] : ["main.sd", "helpers.sdm", "helpers.luau"].map(uriOf),
    fs: { readFile: async (uri: { path: string }) => new TextEncoder().encode(`text of ${uri.path}`) },
  },
}));
vi.mock("../src/utils/getEditor", () => ({
  getEditor: (uri: unknown) => {
    const document = state.documents.get(String(uri));
    return document && { document };
  },
}));
vi.mock("../src/utils/getOpenTextDocument", () => ({ getOpenTextDocument: async () => undefined }));
vi.mock("../src/utils/getActiveSparkdownDocument", () => ({ getActiveSparkdownDocument: () => uriOf("main.sd") }));
vi.mock("../src/utils/getSyncOrExportPath", () => ({ getSyncOrExportPath: async () => "/project/main.pdf" }));
vi.mock("../src/utils/getWorkspaceRelativePath", () => ({
  getWorkspaceRelativePath: (_uri: unknown, pattern: string) => ({ pattern }),
}));
vi.mock("../src/utils/getDefaultScreenplayFonts", () => ({ getFonts: async () => ({}) }));
vi.mock("../src/utils/getSparkdownPreviewConfig", () => ({ getSparkdownPreviewConfig: () => ({}) }));
vi.mock("../src/utils/fetchFallbackFont", () => ({ fetchFallbackFont: async () => undefined }));
vi.mock("../src/utils/writeFile", () => ({ writeFile: async () => {} }));
vi.mock("../src/utils/updateCommands", () => ({ updateCommands: () => {} }));
vi.mock("../src/providers/SparkdownCommandTreeDataProvider", () => ({
  SparkdownCommandTreeDataProvider: { instance: { notifyExportStarted: () => {}, notifyExportEnded: () => {} } },
}));
vi.mock("@impower/sparkdown-screenplay-pdf/src/utils/loadFallbackFonts", () => ({ loadFallbackFonts: async () => [] }));

import { exportPdf } from "../src/utils/exportPdf";
import { getWorkspaceScriptFile } from "../src/utils/getWorkspaceScriptFile";

const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

beforeEach(() => {
  state.documents.clear();
  state.posted.length = 0;
});

describe("a .sdm file in the extension", () => {
  it("opens as a Sparkdown Module, and a .luau file as no language of the extension", () => {
    const languages: { id: string; aliases: string[]; extensions: string[] }[] = manifest.contributes.languages;
    const languageOf = (extension: string) =>
      languages.filter(({ extensions }) => extensions.includes(extension)).map(({ id, aliases }) => [id, ...aliases]);
    expect(languageOf(".sdm")).toEqual([["sparkdown-luau", "Sparkdown Module"]]);
    expect(languageOf(".luau")).toEqual([]);
  });

  it("is a script by the default setting, and a .luau file is none", () => {
    const settings = JSON.stringify(manifest.contributes.configuration);
    const pattern = globToRegex(/"sparkdown\.scriptFiles":\{"type":"string","default":"([^"]+)"/.exec(settings)![1]!);
    expect(["main.sd", "helpers.sdm", "helpers.luau"].map((file) => pattern.test(FOLDER + file))).toEqual([true, true, false]);
  });

  it("is loaded as a module, whatever language its open document has", async () => {
    state.documents.set(`${FOLDER}helpers.sdm`, { languageId: "sparkdown-luau", version: 4 });
    const file = await getWorkspaceScriptFile(uriOf("helpers.sdm") as never);
    expect(file).toMatchObject({ name: "helpers", ext: "sdm", languageId: "luau", version: 4 });
  });

  it("is left out of an exported screenplay, and so is a .luau file a setting names", async () => {
    state.documents.set(`${FOLDER}main.sd`, { languageId: "sparkdown", version: 1 });
    const worker = {
      onmessage: undefined as ((event: unknown) => void) | undefined,
      postMessage(message: { params: { scripts: string[] } }) {
        state.posted.push(message);
      },
    };
    void exportPdf({} as never, worker as never);
    await vi.waitFor(() => expect(state.posted).toHaveLength(1));
    expect(state.posted[0]!.params.scripts).toEqual(["text of /project/main.sd"]);
  });
});
