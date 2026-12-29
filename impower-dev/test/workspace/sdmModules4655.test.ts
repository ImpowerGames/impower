import { globToRegex } from "@impower/jsonrpc/src/common/utils/globToRegex";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runPathRepairer } from "../../src/modules/spark-editor/utils/runPathRepairs";
import { isScriptPath, SCRIPT_FILES_GLOB } from "../../src/modules/spark-editor/utils/scriptFiles";
import { planScriptRepairs } from "../../src/modules/spark-editor/workspace/layoutJournal";
import { releaseStorageWorker, storageWorkerHarness } from "./storageWorkerHarness";

vi.setConfig({ testTimeout: 200_000 });

const HELPER = "function double(n)\n  return n * 2\nend\n";

describe("a .sdm file in the web editor", () => {
  it("is a script by its path and by the default script endings", () => {
    expect(isScriptPath("scripts/helpers.sdm")).toBe(true);
    const pattern = globToRegex(SCRIPT_FILES_GLOB);
    for (const file of ["main.sd", "helpers.sdm"]) {
      expect(pattern.test(`file://proj/${file}`)).toBe(true);
    }
    expect(pattern.test("file://proj/helpers.sdmx")).toBe(false);
  });

  it("is a script where a .luau file is none", () => {
    expect(isScriptPath("scripts/helpers.luau")).toBe(false);
    expect(globToRegex(SCRIPT_FILES_GLOB).test("file://proj/helpers.luau")).toBe(false);
  });
});

describe("a .sdm file in storage", () => {
  afterEach(releaseStorageWorker);

  it("is given a module's language, and a .luau file is stored as plain text", async () => {
    const { fs, uri } = await storageWorkerHarness(
      { fs: undefined, window: undefined },
      { "main.sd": "", ".layout": "1", ".folders": "1" },
    );
    await (globalThis as any).onmessage({
      data: {
        jsonrpc: "2.0",
        method: "workspace/didChangeConfiguration",
        params: { settings: { scriptFiles: "*.{sd,sdm,luau}" } },
      },
    });
    const paths = ["main.sd", "helpers.sdm", "helpers.luau"];
    await fs.createFiles({
      files: paths.slice(1).map((path) => ({ uri: uri(path), data: new TextEncoder().encode(HELPER).buffer })),
    });
    const files = await fs.getFiles("local");
    expect(paths.map((path) => [files[uri(path)]?.type, files[uri(path)]?.languageId])).toEqual([
      ["script", "sparkdown"],
      ["script", "luau"],
      ["text", null],
    ]);
  });
});

describe("the run paths of a project whose files move", () => {
  const moving = (moves: Record<string, string>, text: string) =>
    runPathRepairer(Object.keys(moves), (path) => moves[path] ?? path)("main.sd", text);

  it("are repaired to a moved .sdm file, in the form the author wrote", () => {
    expect(
      moving(
        { "main.sd": "main.sd", "a/h.sdm": "scripts/a/h.sdm" },
        "run \"a/h\"\nrun './a/h.sdm'\nrun \"a/h.luau\"\n",
      ),
    ).toBe("run \"scripts/a/h\"\nrun './scripts/a/h.sdm'\nrun \"a/h.luau\"\n");
  });

  it("leave a path that finds only a .luau file as the author wrote it", () => {
    expect(
      moving({ "main.sd": "main.sd", "a/h.luau": "lib/h.luau", "b/h.sdm": "lib/h.sdm" }, 'run "a/h"\nrun "b/h"\n'),
    ).toBe('run "a/h"\nrun "lib/h"\n');
  });

  it("are planned for a project whose only module is a .sdm file, and never inside one", async () => {
    const texts: Record<string, string> = { "main.sd": 'run "a/h"\n', "a/h.sdm": 'local text = "run"\n' };
    const read = vi.fn(async (path: string) => new TextEncoder().encode(texts[path]).buffer as ArrayBuffer);
    const repairs = await planScriptRepairs(
      Object.entries(texts).map(([path, text]) => ({ path, text })),
      [[{ from: "a/h.sdm", to: "scripts/a/h.sdm" }]],
      Object.keys(texts),
      read,
    );
    expect(repairs).toEqual([{ path: "main.sd", before: 'run "a/h"\n', after: 'run "scripts/a/h"\n' }]);
    expect(read.mock.calls).toEqual([["main.sd"]]);
  });
});
