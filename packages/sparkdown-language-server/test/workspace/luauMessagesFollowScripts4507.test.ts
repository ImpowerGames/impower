import { report } from "@impower/sparkdown/src/compiler/diagnostics";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/messages";
import constEntries from "@impower/sparkdown/src/inkjs/compiler/Parser/ParsedHierarchy/Variable/constAssignment.diagnostics";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { quietly, silentConnection, TestWorkspace } from "./languageServerWorker";

const MAIN = "file:///project/main.sd";
const OTHER = "file:///project/other.sd";
const TOOLS = "file:///project/tools.sdm";
const GREET = "function greet()\n  return 1\nend\n";
const STORY = "scene start\n  Hello there.\n  BOB: How are you?\nend\n";
const LIMIT = 300_000;
const WAIT = { timeout: 60_000, interval: 20 };

const greetAt = (message: string) => ({
  range: { start: { line: 0, character: 9 }, end: { line: 0, character: 14 } },
  message,
});
const UNUSED = greetAt("Function 'greet' is never used; prefix with '_' to silence");
const clash = (line: number, script = "other") =>
  greetAt(`Duplicate identifier 'greet'. A function named 'greet' already exists on line ${line} of '${script}'`);

type Shown = { range: unknown; message: string }[];

beforeEach(() => {
  vi.stubGlobal("self", globalThis);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function project(texts: Record<string, string>) {
  const workspace = new TestWorkspace(silentConnection);
  const target = workspace as any;
  const sent = vi.spyOn(workspace, "sendNotification").mockImplementation(() => undefined as never);
  const disk = new Map(Object.entries({ [MAIN]: STORY, [TOOLS]: GREET, ...texts }));
  const fileOf = (uri: string) => {
    const [, name = "", ext = ""] = /([^/]+)\.(\w+)$/.exec(uri)!;
    const languageId = ext === "sd" ? "sparkdown" : "sparkdown-luau";
    return { uri, type: "script", name, ext, text: disk.get(uri)!, version: 1, languageId };
  };
  target.loadFile = async ({ uri }: { uri: string }) => fileOf(uri);
  workspace.loadConfiguration({ scriptFiles: "**/*.{sd,sdm}" });
  const files = [...disk.keys()].map(fileOf);
  workspace.loadDocuments({ files: files.map((file) => ({ ...file })) });
  await quietly(() => workspace.loadCompiler({ files, workspace: "file:///project" } as never));
  for (const file of files) target._watchedFiles.set(file.uri, file);
  target.markProjectLoaded();

  const request = target._compilerChannelConnection.sendRequest.bind(target._compilerChannelConnection);
  let compiles = 0;
  let onCompileSent = () => {};
  target._compilerChannelConnection.sendRequest = (type: unknown, params: { textDocument?: { uri: string } }) => {
    if (type === CompileProgramMessage.type && params.textDocument?.uri === TOOLS) {
      compiles += 1;
      onCompileSent();
    }
    return request(type, params);
  };
  const versions = new Map<string, number>();
  const open = (uri: string, text = disk.get(uri)!) => {
    versions.set(uri, 1);
    return quietly(() =>
      workspace.openTextDocument({ textDocument: { uri, languageId: fileOf(uri).languageId, version: 1, text } }),
    );
  };
  const isBusy = () =>
    target._luauRereadTimer !== undefined ||
    target._changeCompileRunning ||
    [target._compiles.running, target._pendingChangeCompileUris.size, target._fileUpdatesByUri.size].some((count) => count > 0) ||
    [target._luauDocumentCompiles.size, target._luauDocumentRuns?.size ?? 0].some((count) => count > 0);
  const settle = () => vi.waitFor(() => expect(isBusy()).toBe(false), WAIT);
  const published = () =>
    sent.mock.calls
      .filter(([method, params]) => method === "textDocument/publishDiagnostics" && (params as { uri: string }).uri === TOOLS)
      .map(([, params]) => (params as { diagnostics: Shown }).diagnostics.map(({ range, message }) => ({ range, message })));
  for (const uri of disk.keys()) await open(uri);
  await vi.waitFor(() => expect(target.luauDocumentDiagnostics.get(TOOLS)).toBeDefined(), WAIT);
  await quietly(settle);

  return {
    workspace: target,
    open,
    published,
    shown: () => published().at(-1),
    settle: () => quietly(settle),
    type(uri: string, [line, from, to = from]: [line: number, from: number, to?: number], text: string) {
      const version = versions.get(uri)! + 1;
      versions.set(uri, version);
      const range = { start: { line, character: from }, end: { line, character: to } };
      return quietly(() => workspace.changeTextDocument({ textDocument: { uri, version }, contentChanges: [{ range, text }] }));
    },
    rewrite(uri: string, text: string) {
      const version = versions.get(uri)! + 1;
      versions.set(uri, version);
      return quietly(() => workspace.changeTextDocument({ textDocument: { uri, version }, contentChanges: [{ text }] }));
    },
    create: (uri: string, text: string) => {
      disk.set(uri, text);
      return quietly(() => workspace.createFile(uri));
    },
    remove: (uri: string) => quietly(() => workspace.deleteFile(uri)),
    nextCompileSent: () => new Promise<void>((resolve) => (onCompileSent = resolve)),
    async compilesDuring(act: () => Promise<unknown>) {
      const before = compiles;
      await act();
      await quietly(settle);
      return compiles - before;
    },
  };
}

describe("the messages of an open .sdm file when another script changes (I-4507)", () => {
  it("follow a rename of the clashing function, and its undo", async () => {
    const { shown, type, settle } = await project({ [OTHER]: GREET });
    expect(shown()).toEqual([clash(1), UNUSED]);
    await type(OTHER, [0, 9, 14], "welcome");
    await settle();
    expect(shown()).toEqual([UNUSED]);
    await type(OTHER, [0, 9, 16], "greet");
    await settle();
    expect(shown()).toEqual([clash(1), UNUSED]);
  }, LIMIT);

  it("follow the removal of the clashing function, and its undo", async () => {
    const { shown, rewrite, settle } = await project({ [OTHER]: GREET });
    await rewrite(OTHER, "// nothing\n");
    await settle();
    expect(shown()).toEqual([UNUSED]);
    await rewrite(OTHER, GREET);
    await settle();
    expect(shown()).toEqual([clash(1), UNUSED]);
  }, LIMIT);

  it("follow the deletion of the clashing script, and its return", async () => {
    const { shown, remove, create, settle } = await project({ [OTHER]: GREET });
    await remove(OTHER);
    await settle();
    expect(shown()).toEqual([UNUSED]);
    await create(OTHER, GREET);
    await settle();
    expect(shown()).toEqual([clash(1), UNUSED]);
  }, LIMIT);

  it("follow a second declaration that is added, and its undo", async () => {
    const { shown, type, settle } = await project({ [OTHER]: "function other_name()\n  return 1\nend\n" });
    expect(shown()).toEqual([UNUSED]);
    await type(OTHER, [0, 9, 19], "greet");
    await settle();
    expect(shown()).toEqual([clash(1), UNUSED]);
    await type(OTHER, [0, 9, 14], "other_name");
    await settle();
    expect(shown()).toEqual([UNUSED]);
  }, LIMIT);

  it("follow the use of its function, the assignment of a const and a shadowed global", async () => {
    const tools = "function greet(score)\n  return score\nend\nLIMIT = 3\n";
    const { shown, rewrite, settle } = await project({ [OTHER]: "", [TOOLS]: tools });
    expect(shown()).toEqual([UNUSED]);
    await rewrite(OTHER, "const LIMIT = 2\nstore score = 2\nscene a\n  & greet(1)\nend\n");
    await settle();
    expect(shown()).toEqual([
      {
        range: { start: { line: 3, character: 0 }, end: { line: 3, character: 5 } },
        message: report(constEntries["reassigned-const"], { name: "LIMIT" }).message.value.replaceAll("`", "'"),
      },
      {
        range: { start: { line: 0, character: 15 }, end: { line: 0, character: 20 } },
        message: "Variable 'score' shadows a global variable used at line 2 in 'other.sd'",
      },
    ]);
    await rewrite(OTHER, "");
    await settle();
    expect(shown()).toEqual([UNUSED]);
  }, LIMIT);

  it("do not follow a script in a hidden folder or outside the file's folder", async () => {
    const hidden = "file:///project/.notes/other.sd";
    const outside = "file:///elsewhere/other.sd";
    const { shown, type, rewrite, create, remove, compilesDuring } = await project({ [hidden]: "", [outside]: "" });
    expect(await compilesDuring(() => rewrite(hidden, GREET))).toBe(0);
    expect(await compilesDuring(() => rewrite(outside, GREET))).toBe(0);
    expect(await compilesDuring(() => type(hidden, [0, 9, 14], "hello"))).toBe(0);
    expect(await compilesDuring(() => create("file:///project/.notes/more.sd", GREET))).toBe(0);
    expect(await compilesDuring(() => remove(outside))).toBe(0);
    expect(shown()).toEqual([UNUSED]);
  }, LIMIT);

  it("follow the scripts of a nested folder when a main.sd is created in it and deleted", async () => {
    const nested = "file:///project/part/other.sd";
    const nestedMain = "file:///project/part/main.sd";
    const { shown, create, remove, settle } = await project({ [nested]: GREET });
    expect(shown()).toEqual([clash(1), UNUSED]);
    await create(nestedMain, STORY);
    await settle();
    expect(shown()).toEqual([UNUSED]);
    await remove(nestedMain);
    await settle();
    expect(shown()).toEqual([clash(1), UNUSED]);
  }, LIMIT);

  it("are not sent again when they stay the same", async () => {
    const { published, type, compilesDuring } = await project({ [OTHER]: GREET });
    const count = published().length;
    expect(await compilesDuring(() => type(OTHER, [1, 9, 10], "2"))).toBe(1);
    expect(published().length).toBe(count);
  }, LIMIT);

  it("do not come from a compile that the file was closed or edited during", async () => {
    const { workspace, published, type, settle, open, nextCompileSent } = await project({ [OTHER]: GREET });
    const { page } = workspace;
    const hold = async (act: () => Promise<unknown>) => {
      const sent = nextCompileSent();
      await type(OTHER, [0, 9], "x");
      await sent;
      const run = workspace._luauDocumentRuns.get(TOOLS);
      page.peer.hold();
      const count = published().length;
      await act();
      page.peer.release();
      await run;
      return published().slice(count);
    };
    expect(await hold(() => type(TOOLS, [0, 0], "\n"))).toEqual([]);
    await settle();
    expect(published().at(-1)).toHaveLength(1);
    expect(await hold(() => workspace.closeTextDocument({ textDocument: { uri: TOOLS } }))).toEqual([[]]);
    await open(TOOLS);
    await settle();
    expect(published().at(-1)).toEqual([UNUSED]);
  }, LIMIT);
});

describe("how often an open .sdm file is compiled for another script's edits (I-4507)", () => {
  it("is never for story text, a new story line or a blank line", async () => {
    const { shown, type, compilesDuring } = await project({ [OTHER]: STORY });
    expect(await compilesDuring(() => type(OTHER, [2, 18], " Fine"))).toBe(0);
    expect(await compilesDuring(() => type(OTHER, [1, 14], "\n  I said hello.\n  BOB: greet"))).toBe(0);
    expect(await compilesDuring(() => type(OTHER, [1, 14], "\n\n"))).toBe(0);
    expect(shown()).toEqual([UNUSED]);
  }, LIMIT);

  it("is once for a burst that renames a function", async () => {
    const { shown, type, compilesDuring } = await project({ [OTHER]: GREET });
    const burst = async () => {
      for (const [at, letter] of [..."ings"].entries()) await type(OTHER, [0, 14 + at], letter);
    };
    expect(await compilesDuring(burst)).toBe(1);
    expect(shown()).toEqual([UNUSED]);
  }, LIMIT);

  it("is once for a burst of code and story text, whichever comes last", async () => {
    const { shown, type, compilesDuring } = await project({ [OTHER]: `${GREET}${STORY}` });
    const burst = async () => {
      await type(OTHER, [0, 14], "ings");
      await type(OTHER, [4, 7], " again");
    };
    expect(await compilesDuring(burst)).toBe(1);
    expect(shown()).toEqual([UNUSED]);
  }, LIMIT);

  it("is once for a new story line above a function that a message names by its line", async () => {
    const { shown, type, compilesDuring } = await project({ [OTHER]: `A line of story.\n${GREET}` });
    expect(shown()).toEqual([clash(2), UNUSED]);
    expect(await compilesDuring(() => type(OTHER, [0, 16], "\nAnother line."))).toBe(1);
    expect(shown()).toEqual([clash(3), UNUSED]);
  }, LIMIT);

  it("is once for a new story line above a global that a message says a parameter shadows", async () => {
    const tools = "function greet(score)\n  return score\nend\n";
    const { shown, type, compilesDuring } = await project({ [OTHER]: "A line of story.\nstore score = 2\n", [TOOLS]: tools });
    const shadows = (line: number) => ({
      range: { start: { line: 0, character: 15 }, end: { line: 0, character: 20 } },
      message: `Variable 'score' shadows a global variable used at line ${line} in 'other.sd'`,
    });
    expect(shown()).toEqual([UNUSED, shadows(2)]);
    expect(await compilesDuring(() => type(OTHER, [0, 16], "\nAnother line."))).toBe(1);
    expect(shown()).toEqual([UNUSED, shadows(3)]);
  }, LIMIT);

  it("is once when a story line becomes code, and once when it becomes text again", async () => {
    const { shown, type, compilesDuring } = await project({ [OTHER]: "scene start\n  greet()\nend\n" });
    expect(shown()).toEqual([UNUSED]);
    expect(await compilesDuring(() => type(OTHER, [1, 2], "& "))).toBe(1);
    expect(shown()).toEqual([]);
    expect(await compilesDuring(() => type(OTHER, [1, 2, 4], ""))).toBe(1);
    expect(shown()).toEqual([UNUSED]);
  }, LIMIT);

  it("is once for a word in story text beside code that cannot be read, where the word counts as a use", async () => {
    const { shown, type, compilesDuring } = await project({ [OTHER]: "local x = = 1\nscene start\n  Hello there.\nend\n" });
    expect(shown()).toEqual([UNUSED]);
    expect(await compilesDuring(() => type(OTHER, [2, 2, 7], "greet"))).toBe(1);
    expect(shown()).toEqual([]);
  }, LIMIT);
});
