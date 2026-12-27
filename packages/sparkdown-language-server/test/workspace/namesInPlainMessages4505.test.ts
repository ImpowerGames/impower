import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { assetCollisionDiagnostic } from "@impower/sparkdown/src/compiler/diagnostics/compilerDiagnostics";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";

vi.setConfig({ testTimeout: 600_000 });

const MAIN = "file:///proj/main.sd";

const SCRIPT = [
  "scene start",
  "  [[show backdrop bg_night_sky]]",
  "  [[play _my_clip_]]",
  "  {a_b_c}",
  '  & local t = { ["_x_"] = 1, ["_x_"] = 2 }',
  "  & print(t)",
  "end",
  "",
].join("\n");

const workspaceFor = (markupMessageSupport: boolean) =>
  Object.assign(Object.create(SparkdownLanguageServerWorkspace.prototype) as SparkdownLanguageServerWorkspace, {
    _documents: new SparkdownDocumentRegistry([]),
    _clientCapabilities: { textDocument: { diagnostic: { markupMessageSupport } } },
  });

const compiled = (): SparkProgram => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text: SCRIPT, version: 1, languageId: "sparkdown" }],
  });
  return compiler.compile({ textDocument: { uri: MAIN } }).program;
};

const shown = (program: SparkProgram, markupMessageSupport: boolean) =>
  workspaceFor(markupMessageSupport)
    .getDiagnostics(program, MAIN)
    .sort((a, b) => a.range.start.line - b.range.start.line)
    .map(({ range: { start, end }, message }) => [`${start.line}:${start.character}-${end.line}:${end.character}`, message]);

beforeEach(() => {
  for (const method of ["log", "warn", "error"] as const) vi.spyOn(console, method).mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe("a diagnostic names what the author wrote (I-4505)", () => {
  test("a client that shows plain text is shown every name whole, at its place in the script", () => {
    expect(shown(compiled(), false)).toEqual([
      ["1:18-1:30", "Cannot find image named 'bg_night_sky'"],
      ["2:9-2:18", "Cannot find video named '_my_clip_'"],
      ["3:3-3:8", "Cannot find variable named 'a_b_c'"],
      ["4:30-4:35", "Table field '_x_' is a duplicate; previously defined at line 5"],
    ]);
  });

  test("a client that takes markdown is sent the message as it was made", () => {
    expect(shown(compiled(), true)).toEqual([
      ["1:18-1:30", { kind: "markdown", value: "Cannot find image named `bg_night_sky`" }],
      ["2:9-2:18", { kind: "markdown", value: "Cannot find video named `_my_clip_`" }],
      ["3:3-3:8", { kind: "markdown", value: "Cannot find variable named `a_b_c`" }],
      ["4:30-4:35", { kind: "plaintext", value: "Table field '_x_' is a duplicate; previously defined at line 5" }],
    ]);
  });

  test("the warning for a shared name writes the name and both paths whole", () => {
    const files = ["assets/a_b_c.png", "other/a_b_c.jpg"].map((path) => ({ uri: `file:///proj/${path}`, path }));
    const collision = assetCollisionDiagnostic({ type: "image", name: "a_b_c", files } as never, MAIN);
    expect(shown({ diagnostics: { [MAIN]: [collision] } } as unknown as SparkProgram, false)).toEqual([
      [
        "0:0-0:0",
        "Asset name collision: 'a_b_c' (image) is provided by more than one file.\n'assets/a_b_c.png' and 'other/a_b_c.jpg' share the name, so a script that references 'a_b_c' is ambiguous. Rename or remove one of them.",
      ],
    ]);
  });
});
