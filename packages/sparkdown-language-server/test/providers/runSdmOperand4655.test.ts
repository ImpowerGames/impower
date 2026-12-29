import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test, vi } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { complete } from "./completionHarness";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const FILES = ["lib/helpers.luau", "lib/helpers.sdm", "lib/tally.sdm", "lib/old.luau"].map((path) => ROOT + path);

const program = {
  uri: MAIN,
  files: Object.fromEntries([MAIN, ...FILES].map((uri) => [uri, { uri, name: "", ext: "", type: "script" }])),
} as unknown as SparkProgram;

const workspaceWith = (main: string) => {
  const documents = new SparkdownDocumentRegistry(["links", "references", "declarations"]);
  documents.add({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text: main } });
  const workspace = Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace;
  Object.assign(workspace, {
    _documents: documents,
    _watchedFiles: new Map([MAIN, ...FILES].map((uri) => [uri, { uri }])),
    _programStates: new Map(),
    _documentVersions: new Map(),
  });
  return { workspace, documents, document: documents.get(MAIN)! };
};

describe("the run operand of a .sdm module", () => {
  test("is completed by its name, once where a .luau file has the same name beside it", () => {
    expect(complete("run @1", { program }).labels.sort()).toEqual(["helpers", "old", "tally"]);
  });

  test("is completed by its path without the extension", () => {
    expect(complete('run "@1', { program }).labels.sort()).toEqual(["lib/helpers", "lib/old", "lib/tally"]);
  });

  test.each([
    ["helpers", "lib/helpers.sdm"],
    ["helpers.sdm", "lib/helpers.sdm"],
    ["helpers.luau", "lib/helpers.luau"],
    ['"lib/helpers"', "lib/helpers.sdm"],
    ['"lib/helpers.sdm"', "lib/helpers.sdm"],
    ["'./lib/helpers.luau'", "lib/helpers.luau"],
    ["tally", "lib/tally.sdm"],
    ["old", "lib/old.luau"],
    [".sdm", undefined],
  ])("opens the file it runs: run %s", (operand, path) => {
    expect(workspaceWith("").workspace.resolveRun(MAIN, operand)).toBe(path && ROOT + path);
  });

  test("is renamed together with the file, which keeps its extension", () => {
    const text = 'run "lib/tally.sdm"\nrun tally\n';
    const { workspace, documents, document } = workspaceWith(text);
    const position = document.positionAt(text.indexOf("tally") + 1);
    const edit = getRenameEdits(undefined, document, documents.tree(MAIN), undefined, workspace, "count", position);
    expect(edit?.documentChanges).toContainEqual({
      kind: "rename",
      oldUri: `${ROOT}lib/tally.sdm`,
      newUri: `${ROOT}lib/count.sdm`,
    });
    expect(TextDocument.applyEdits(TextDocument.create(MAIN, "sparkdown", 1, text), edit!.changes![MAIN]!)).toBe(
      'run "lib/count.sdm"\nrun count\n',
    );
  });
});
