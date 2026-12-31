import { SparkdownCompiler } from "@impower/sparkdown/src/compiler";
import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import type { SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { describe, expect, test, vi } from "vitest";
import { TextDocument } from "vscode-languageserver-textdocument";
vi.mock("@impower/sparkdown/src/worker/sparkdown.worker", () => ({ default: "" }));
import { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { getCodeActions } from "../../src/utils/providers/getCodeActions";
import { getDocumentLinks } from "../../src/utils/providers/getDocumentLinks";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";
import { complete } from "./completionHarness";

vi.setConfig({ testTimeout: 200_000 });

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const NEWLINE = String.fromCharCode(10);

const lines = (...text: string[]) => text.join(NEWLINE);

const LUAU = {
  "lib/helpers.sdm": "local a = 1",
  "lib/util.sdm": "local b = 2",
  "scripts/util.sdm": "local c = 3",
  "other/main.sd": lines("scene start", "  done", "end"),
  "other/elsewhere.sdm": "local d = 4",
};

const compile = (main: string, files: Record<string, string> = LUAU): SparkProgram => {
  const compiler = new SparkdownCompiler();
  const file = (uri: string, text: string) => {
    const name = uri.split("/").at(-1)!;
    return {
      uri,
      type: "script",
      name: name.split(".")[0]!,
      ext: name.slice(name.lastIndexOf(".") + 1),
      text,
      version: 1,
      languageId: name.endsWith(".sdm") ? "luau" : "sparkdown",
    };
  };
  compiler.configure({
    files: [
      file(MAIN, main),
      ...Object.entries(files).map(([path, text]) => file(ROOT + path, text)),
    ] as never,
  });
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return compiler.compile({ textDocument: { uri: MAIN } }).program;
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const errorsOf = (program: SparkProgram, uri = MAIN) =>
  (program.diagnostics?.[uri] ?? []).filter((d) => d.severity === 1);

const fixesOf = (text: string, files?: Record<string, string>) =>
  fixesIn(MAIN, text, compile(text, files));

const fixesIn = (uri: string, text: string, program: SparkProgram) => {
  const document = TextDocument.create(uri, "sparkdown", 1, text);
  return getCodeActions(document, errorsOf(program, uri)).map((action) => ({
    title: action.title,
    preferred: action.isPreferred,
    text: TextDocument.applyEdits(document, action.edit!.changes![uri]!),
  }));
};

describe("the run operand's quick fixes", () => {
  test("quotes an unquoted path, and the quoted path runs the file", () => {
    const fixes = fixesOf(lines("run lib/helpers", "scene start", "  done", "end", ""));
    expect(fixes).toEqual([
      { title: expect.stringMatching(/^Quote the path$/), preferred: true, text: lines('run "lib/helpers"', "scene start", "  done", "end", "") },
    ]);
    expect(errorsOf(compile(fixes[0]!.text))).toEqual([]);
  });

  test("offers the quoted path of each file a shared name names, none preferred", () => {
    const fixes = fixesOf(lines("run util  # tag", "scene start", "  done", "end", ""));
    expect(fixes).toEqual([
      { title: 'Use "lib/util"', preferred: false, text: lines('run "lib/util"  # tag', "scene start", "  done", "end", "") },
      { title: 'Use "scripts/util"', preferred: false, text: lines('run "scripts/util"  # tag', "scene start", "  done", "end", "") },
    ]);
    for (const fix of fixes) {
      expect(errorsOf(compile(fix.text))).toEqual([]);
    }
  });

  test.each([
    ["Helpers", "Change to 'helpers'", "run helpers"],
    ["HELPERS.sdm", "Change to 'helpers'", "run helpers"],
    ['"Lib/Helpers"', "Change to 'lib/helpers'", 'run "lib/helpers"'],
    ["'./lib/helpers.SDM'", "Change to './lib/helpers.sdm'", "run './lib/helpers.sdm'"],
  ])("corrects an operand that differs only by case in its own form: run %s", (operand, title, fixed) => {
    const fixes = fixesOf(lines(`run ${operand}`, "scene start", "  done", "end", ""));
    expect(fixes).toEqual([{ title, preferred: true, text: lines(fixed, "scene start", "  done", "end", "") }]);
    expect(errorsOf(compile(fixes[0]!.text))).toEqual([]);
  });

  test.each([
    ['run "./lib/helpers', 'run "./lib/helpers"'],
    ["run 'lib/helpers", "run 'lib/helpers'"],
  ])("closes a quote the line never closes: %s", (line, fixed) => {
    const fixes = fixesOf(lines(line, "scene start", "  done", "end", ""));
    expect(fixes).toEqual([
      { title: expect.stringMatching(/^Close the quote$/), preferred: true, text: lines(fixed, "scene start", "  done", "end", "") },
    ]);
    expect(errorsOf(compile(fixes[0]!.text))).toEqual([]);
  });

  test("offers paths relative to the script the run is in, apostrophes and all", () => {
    const CHAPTER = `${ROOT}chapters/chapter.sd`;
    const chapter = (operand: string) =>
      lines("scene chapter", `  run ${operand}`, "  done", "end", "");
    const files = {
      "chapters/chapter.sd": chapter("util"),
      "lib/O'Brien/util.sdm": "local a = 1",
      "scripts/util.sdm": "local b = 2",
    };
    const fixes = fixesIn(CHAPTER, chapter("util"), compile(lines("scene start", "  -> chapter", "end", ""), files));
    expect(fixes).toEqual([
      {
        title: `Use "../lib/O'Brien/util"`,
        preferred: false,
        text: chapter(`"../lib/O'Brien/util"`),
      },
      { title: 'Use "../scripts/util"', preferred: false, text: chapter('"../scripts/util"') },
    ]);
    for (const fix of fixes) {
      const program = compile(lines("scene start", "  -> chapter", "end", ""), { ...files, "chapters/chapter.sd": fix.text });
      expect(errorsOf(program, CHAPTER)).toEqual([]);
    }
  });

  test.each([
    ["run lib/helpers", ["Path quoted."]],
    ['run "./lib/helpers', ["Quote closed."]],
    ["run Helpers", ["Changed to helpers."]],
    ["run util", ['Changed to "lib/util".', 'Changed to "scripts/util".']],
  ])("notes what each fix did: %s", (line, notes) => {
    const text = lines(line, "scene start", "  done", "end", "");
    const document = TextDocument.create(MAIN, "sparkdown", 1, text);
    expect(
      getCodeActions(document, errorsOf(compile(text), MAIN)).map(
        (action) => (action.data as { done: string }).done,
      ),
    ).toEqual(notes);
  });

  test("offers nothing for an operand no file is near", () => {
    expect(fixesOf(lines("run missing", "scene start", "  done", "end", ""))).toEqual([]);
    expect(fixesOf(lines('run "missing"', "scene start", "  done", "end", ""))).toEqual([]);
  });
});

const program = {
  uri: MAIN,
  files: Object.fromEntries(
    [MAIN, ...Object.keys(LUAU).map((path) => ROOT + path)].map((uri) => [
      uri,
      { uri, name: "", ext: "", type: "script" },
    ]),
  ),
} as unknown as SparkProgram;

describe("the run operand's completions", () => {
  test("lists the name of each Luau file of the project no other shares", () => {
    const at = complete("run @1", { program });
    expect(at.labels).toEqual(["helpers"]);
    expect(at.detail("helpers")).toBe("Module file");
  });

  test.each(['run "@1', 'run "@1"', "run 'li@1'", 'run "lib/@1"'])(
    "lists each Luau file's path relative to the script after a quote: %s",
    (source) => {
      expect(complete(source, { program }).labels.sort()).toEqual([
        "lib/helpers",
        "lib/util",
        "scripts/util",
      ]);
    },
  );

  test("replaces what is typed of the operand", () => {
    const item = complete('run "lib/he@1"', { program }).items.find(
      (i) => i.label === "lib/helpers",
    );
    expect(item?.textEdit).toEqual({
      newText: "lib/helpers",
      range: { start: { line: 0, character: 5 }, end: { line: 0, character: 11 } },
    });
  });

  test("offers no script after an include line", () => {
    expect(
      complete("include @1", { program }).items.filter((i) => i.labelDetails?.description === "script"),
    ).toEqual([]);
  });
});

const workspaceWith = (main: string, scripts: Record<string, string> = {}) => {
  const documents = new SparkdownDocumentRegistry(["links", "references", "declarations"]);
  for (const [uri, text] of Object.entries({ [MAIN]: main, ...scripts })) {
    documents.add({
      textDocument: { uri, languageId: "sparkdown", version: 1, text },
    });
  }
  const workspace = Object.create(
    SparkdownLanguageServerWorkspace.prototype,
  ) as SparkdownLanguageServerWorkspace;
  const watched = new Map(
    [MAIN, ...Object.keys(LUAU).map((path) => ROOT + path)].map((uri) => [uri, { uri }]),
  );
  Object.assign(workspace, {
    _documents: documents,
    _watchedFiles: watched,
    _programStates: new Map(),
    _documentVersions: new Map(),
  });
  return { workspace, documents, document: documents.get(MAIN)! };
};

describe("the run operand's rename and link", () => {
  test.each([
    ["run helpers", "run tools"],
    ['run "lib/helpers"', 'run "lib/tools"'],
    ["run './lib/helpers.sdm'  # tag", "run './lib/tools.sdm'  # tag"],
  ])("renames the file it names with it: %s", (line, renamed) => {
    const text = lines(line, "scene start", "  done", "end", "");
    const { workspace, documents, document } = workspaceWith(text);
    const edit = getRenameEdits(
      undefined,
      document,
      documents.tree(MAIN),
      undefined,
      workspace,
      "tools",
      document.positionAt(text.indexOf("helpers") + 2),
    );
    expect(edit?.documentChanges).toContainEqual({
      kind: "rename",
      oldUri: `${ROOT}lib/helpers.sdm`,
      newUri: `${ROOT}lib/tools.sdm`,
    });
    expect(
      TextDocument.applyEdits(
        TextDocument.create(MAIN, "sparkdown", 1, text),
        edit!.changes![MAIN]!,
      ),
    ).toBe(lines(renamed, "scene start", "  done", "end", ""));
  });

  test("renames every run operand that names the file, and none that does not", () => {
    const CHAPTER = `${ROOT}chapters/chapter.sd`;
    const main = lines("run helpers", 'run "./lib/helpers.sdm"', "run util", "scene start", "  done", "end", "");
    const chapter = lines("scene chapter", '  run "../lib/helpers"', "  run helpers", "end", "");
    const { workspace, documents, document } = workspaceWith(main, { [CHAPTER]: chapter });
    const edit = getRenameEdits(
      undefined,
      document,
      documents.tree(MAIN),
      undefined,
      workspace,
      "tools",
      document.positionAt(main.indexOf("helpers")),
    );
    const applied = (uri: string, text: string) =>
      TextDocument.applyEdits(
        TextDocument.create(uri, "sparkdown", 1, text),
        edit!.changes![uri] ?? [],
      );
    expect(applied(MAIN, main)).toBe(
      lines("run tools", 'run "./lib/tools.sdm"', "run util", "scene start", "  done", "end", ""),
    );
    expect(applied(CHAPTER, chapter)).toBe(
      lines("scene chapter", '  run "../lib/tools"', "  run tools", "end", ""),
    );
    expect(
      edit?.documentChanges?.filter((change) => "kind" in change),
    ).toEqual([
      { kind: "rename", oldUri: `${ROOT}lib/helpers.sdm`, newUri: `${ROOT}lib/tools.sdm` },
    ]);
  });

  test.each([
    ["run helpers", "helpers", `${ROOT}lib/helpers.sdm`],
    ['run "./scripts/util"  # tag', '"./scripts/util"', `${ROOT}scripts/util.sdm`],
  ])("links the operand to the file it names: %s", (line, operand, target) => {
    const text = lines(line, "scene start", "  done", "end", "");
    const { workspace, documents, document } = workspaceWith(text);
    const links = getDocumentLinks(
      document,
      documents.tree(MAIN),
      documents.annotations(MAIN),
      workspace,
    );
    const from = text.indexOf(operand);
    expect(links).toEqual([
      {
        range: {
          start: document.positionAt(from),
          end: document.positionAt(from + operand.length),
        },
        target,
      },
    ]);
  });

  test.each([
    ["two files share", "run util"],
    ["no file has", "run elsewhere"],
    ["only a .luau file has", "run old"],
  ])("gives no link to a name %s", (_, line) => {
    const { workspace, documents, document } = workspaceWith(lines(line, "scene start", "  done", "end", ""));
    (workspace as any)._watchedFiles.set(`${ROOT}lib/old.luau`, { uri: `${ROOT}lib/old.luau` });
    expect(getDocumentLinks(document, documents.tree(MAIN), documents.annotations(MAIN), workspace)).toEqual([]);
  });

  test.each([
    [true, `${ROOT}lib space/helpers.sdm`],
    [false, `${ROOT}lib%20space/helpers.sdm`],
  ])("links a quoted path through a folder with a space (as written: %s)", (asWritten, target) => {
    const text = lines('run "lib space/helpers"', "scene start", "  done", "end", "");
    const { workspace, documents, document } = workspaceWith(text);
    Object.assign(workspace, {
      _compilerConfig: { uriPathsAsWritten: asWritten },
      _watchedFiles: new Map([[MAIN, { uri: MAIN }], [target, { uri: target }]]),
    });
    const links = getDocumentLinks(
      document,
      documents.tree(MAIN),
      documents.annotations(MAIN),
      workspace,
    );
    expect(links?.map((link) => link.target)).toEqual([target]);
  });
});

describe("an edit to a Luau file a run reads", () => {
  test("compiles its project's main script", async () => {
    const { workspace } = workspaceWith(lines("run helpers", "scene start", "  done", "end", ""));
    const compiled: [string, boolean][] = [];
    const base = Object.getPrototypeOf(SparkdownLanguageServerWorkspace.prototype);
    const spy = vi
      .spyOn(base, "compile")
      .mockImplementation(async (uri: unknown, force: unknown) => {
        compiled.push([uri as string, force as boolean]);
        return undefined;
      });
    try {
      await workspace.compile(`${ROOT}lib/helpers.sdm`, false);
      await workspace.compile(`${ROOT}other/elsewhere.sdm`, true);
    } finally {
      spy.mockRestore();
    }
    expect(compiled).toEqual([
      [MAIN, false],
      [`${ROOT}other/main.sd`, true],
    ]);
  });

  test("compiles every entry whose program read the file", async () => {
    const { workspace } = workspaceWith(lines('run "other/elsewhere"', "scene start", "  done", "end", ""));
    const LUAU_URI = `${ROOT}other/elsewhere.sdm`;
    const OTHER = `${ROOT}other/main.sd`;
    const program = (uri: string, read: number) =>
      ({ program: { uri, scripts: { [uri]: 1, [LUAU_URI]: read } } }) as never;
    Object.assign(workspace, {
      _programStates: new Map([
        [MAIN, program(MAIN, 1)],
        [OTHER, program(OTHER, 2)],
        [`${ROOT}lib/unrelated.sd`, { program: { uri: MAIN, scripts: { [MAIN]: 1 } } }],
      ]),
      _documentVersions: new Map([[LUAU_URI, 2]]),
    });
    const compiled: [string, boolean][] = [];
    const base = Object.getPrototypeOf(SparkdownLanguageServerWorkspace.prototype);
    const spy = vi
      .spyOn(base, "compile")
      .mockImplementation(async (uri: unknown, force: unknown) => {
        compiled.push([uri as string, force as boolean]);
        return undefined;
      });
    try {
      await workspace.compile(LUAU_URI, false);
    } finally {
      spy.mockRestore();
    }
    expect(compiled).toEqual([
      [MAIN, true],
      [OTHER, false],
    ]);
  });
});
