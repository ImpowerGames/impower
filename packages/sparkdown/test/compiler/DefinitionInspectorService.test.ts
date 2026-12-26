import { describe, expect, it } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import {
  DefinitionInspectorService,
  type DefinitionInspectorHost,
} from "../../src/compiler/inspector/DefinitionInspectorService";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { DefineBinding, SparkProgram } from "../../src/compiler/types/programTypes";
import { synthBindingKey } from "../../src/compiler/inspector/synthInspection";

const MAIN_URI = "file:///project/main.sd";
const LIB_URI = "file:///project/lib.sd";

const createFixture = (
  files: Record<string, string>,
  options: {
    schema?: Record<string, unknown>;
    defaults?: Record<string, unknown>;
    dialogueDefaults?: Record<string, unknown>;
  } = {},
) => {
  const documents = new SparkdownDocumentRegistry(["validations", "declarations"]);
  const versions = new Map<string, number>();
  for (const [uri, text] of Object.entries(files)) {
    versions.set(uri, 1);
    documents.add({
      textDocument: {
        uri,
        languageId: "sparkdown",
        version: 1,
        text,
      },
    });
  }
  let filesEpoch = 1;
  const host: DefinitionInspectorHost = {
    documents,
    preludeUri: "file:///prelude.sd",
    filesEpoch: () => filesEpoch,
    schema: () => options.schema ?? { shape: ["sine", "triangle"] },
    defaults: () => options.defaults ?? { shape: "sine", volume: 0.5 },
    dialogueDefaults: () =>
      options.dialogueDefaults ?? { letter_pause: 0.02, min_syllable_length: 0.04 },
    scriptPath: (uri) => uri.replace("file:///project/", ""),
  };
  const service = new DefinitionInspectorService(host);

  const makeProgram = (overrides: Partial<SparkProgram> = {}): SparkProgram => {
    const scripts: Record<string, number> = {};
    for (const [uri, version] of versions) {
      scripts[uri] = version;
    }
    return {
      uri: MAIN_URI,
      scripts,
      filesEpoch,
      context: {},
      diagnostics: {},
      defineBindings: new Map<string, DefineBinding>(),
      ...overrides,
    } as SparkProgram;
  };

  const edit = (
    uri: string,
    contentChanges: {
      range?: {
        start: { line: number; character: number };
        end: { line: number; character: number };
      };
      text: string;
    }[],
  ) => {
    const next = (versions.get(uri) ?? 0) + 1;
    versions.set(uri, next);
    documents.update({
      textDocument: { uri, version: next },
      contentChanges,
    });
    service.mapDocumentChanges(uri, contentChanges);
    return next;
  };

  const addFileWithoutReset = (uri: string, text: string) => {
    filesEpoch++;
    const next = (versions.get(uri) ?? 0) + 1;
    versions.set(uri, next);
    documents.add({
      textDocument: { uri, languageId: "sparkdown", version: next, text },
    });
    return next;
  };

  const replaceFile = (uri: string, text: string) => {
    filesEpoch++;
    const next = (versions.get(uri) ?? 0) + 1;
    versions.set(uri, next);
    service.resetDocument(uri);
    documents.set({
      textDocument: { uri, languageId: "sparkdown", version: next, text },
    });
    return next;
  };

  const removeFile = (uri: string) => {
    filesEpoch++;
    versions.delete(uri);
    service.resetDocument(uri);
    documents.remove({ textDocument: { uri } });
  };

  return {
    documents,
    service,
    makeProgram,
    edit,
    addFileWithoutReset,
    replaceFile,
    removeFile,
    bumpEpoch: () => ++filesEpoch,
  };
};

describe("DefinitionInspectorService", () => {
  it("remaps declaration ids across edits and resets them on file replacement or removal", () => {
    const f = createFixture({
      [MAIN_URI]: "define synth.lead {\n  shape = \"sine\"\n}\n",
    });
    const bindingKey = synthBindingKey("lead");
    const programAt = (line: number) =>
      f.makeProgram({
        context: { synth: { lead: { shape: "sine" } } },
        defineBindings: new Map<string, DefineBinding>([
          [bindingKey, { kind: "synth", name: "lead", site: { uri: MAIN_URI, line } }],
        ]),
      });
    const resolve = () => ({ shape: "sine" });

    const initial = f.service.inspectSynth({ uri: MAIN_URI, line: 0 }, [programAt(0)], resolve);
    const initialId = initial.target?.declarationId;
    expect(initialId).toEqual(expect.any(Number));

    f.edit(MAIN_URI, [
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        text: "\n\n",
      },
    ]);
    const shifted = f.service.inspectSynth({ uri: MAIN_URI, line: 2 }, [programAt(2)], resolve);
    expect(shifted.target?.declarationId).toBe(initialId);

    f.edit(MAIN_URI, [
      {
        range: { start: { line: 2, character: 0 }, end: { line: 2, character: 6 } },
        text: "define",
      },
    ]);
    const afterStartEdit = f.service.inspectSynth({ uri: MAIN_URI, line: 2 }, [programAt(2)], resolve);
    expect(afterStartEdit.target?.declarationId).toEqual(expect.any(Number));
    expect(afterStartEdit.target?.declarationId).not.toBe(initialId);
    const secondId = afterStartEdit.target?.declarationId;

    const shiftedText = "\n\ndefine synth.lead {\n  shape = \"sine\"\n}\n";
    f.replaceFile(MAIN_URI, shiftedText);
    const afterReplace = f.service.inspectSynth({ uri: MAIN_URI, line: 2 }, [programAt(2)], resolve);
    expect(afterReplace.target?.declarationId).toEqual(expect.any(Number));
    expect(afterReplace.target?.declarationId).not.toBe(secondId);
    const thirdId = afterReplace.target?.declarationId;

    f.removeFile(MAIN_URI);
    f.addFileWithoutReset(MAIN_URI, shiftedText);
    const afterRemove = f.service.inspectSynth({ uri: MAIN_URI, line: 2 }, [programAt(2)], resolve);
    expect(afterRemove.target?.declarationId).toEqual(expect.any(Number));
    expect(afterRemove.target?.declarationId).not.toBe(thirdId);
  });

  it("reports own, inherited, invalid-field, missing-parent and incomplete synth errors", () => {
    const f = createFixture({
      [LIB_URI]: "define synth.base {\n  shape = \"sine\"\n}\n",
      [MAIN_URI]: [
        "define synth.child as base {",
        "  volume = 0.5",
        "}",
        "define synth.orphan as missing_parent {",
        "  volume = 0.5",
        "}",
        "define synth.broken {",
        "  shape = \"bad\"",
        "}",
      ].join("\n"),
    });

    const baseKey = synthBindingKey("base");
    const childKey = synthBindingKey("child");
    const brokenKey = synthBindingKey("broken");

    const withInheritedError = f.makeProgram({
      context: {
        synth: {
          base: { shape: "sine" },
          child: { $extends: "base", volume: 0.5 },
        },
      },
      defineBindings: new Map<string, DefineBinding>([
        [baseKey, { kind: "synth", name: "base", site: { uri: LIB_URI, line: 0 } }],
        [childKey, { kind: "synth", name: "child", site: { uri: MAIN_URI, line: 0 }, parent: "base" }],
      ]),
      diagnostics: {
        [LIB_URI]: [
          {
            range: { start: { line: 1, character: 2 }, end: { line: 1, character: 16 } },
            severity: DiagnosticSeverity.Error,
            message: "Bad base waveform.",
          },
        ],
      },
    });
    const inherited = f.service.inspectSynth(
      { uri: MAIN_URI, line: 0 },
      [withInheritedError],
      () => ({ shape: "sine", volume: 0.5 }),
    );
    expect(inherited.target?.diagnostic).toBe(
      "Inherited synth base has an error in lib.sd on line 2. Bad base waveform.",
    );
    expect(inherited.target?.synth).toBeUndefined();

    const withOwnError = f.makeProgram({
      context: { synth: { broken: { shape: "bad" } } },
      defineBindings: new Map<string, DefineBinding>([
        [brokenKey, { kind: "synth", name: "broken", site: { uri: MAIN_URI, line: 6 } }],
      ]),
      diagnostics: {
        [MAIN_URI]: [
          {
            range: { start: { line: 7, character: 2 }, end: { line: 7, character: 15 } },
            severity: DiagnosticSeverity.Error,
            message: "Direct synth error.",
          },
        ],
      },
    });
    expect(
      f.service.inspectSynth({ uri: MAIN_URI, line: 6 }, [withOwnError], () => ({ shape: "bad" }))
        .target?.diagnostic,
    ).toBe("Direct synth error.");

    const withInvalidField = f.makeProgram({
      context: { synth: { broken: { shape: "bad" } } },
      defineBindings: new Map<string, DefineBinding>([
        [brokenKey, { kind: "synth", name: "broken", site: { uri: MAIN_URI, line: 6 } }],
      ]),
    });
    expect(
      f.service.inspectSynth(
        { uri: MAIN_URI, line: 6 },
        [withInvalidField],
        () => ({ shape: "bad" }),
      ).target?.diagnostic,
    ).toMatch(/shape/i);

    const incomplete = f.service.inspectSynth(
      { uri: MAIN_URI, line: 6 },
      [withInvalidField],
      () => undefined,
    );
    expect(incomplete.target?.diagnostic).toBe("The synth definition is incomplete.");

    const orphan = f.service.inspectSynth(
      { uri: MAIN_URI, line: 3 },
      [withInvalidField],
      () => ({ volume: 0.5 }),
    );
    expect(orphan.target).toMatchObject({
      name: "orphan",
      unresolved: true,
      diagnostic: 'The parent "missing_parent" does not resolve to a synth.',
    });
  });

  it("rejects mismatched sourceVersion and asks for recompile when filesEpoch is stale", () => {
    const f = createFixture({
      [MAIN_URI]: "define synth.lead {\n  shape = \"sine\"\n}\n",
    });
    const staleProgram = f.makeProgram({
      context: { synth: { lead: { shape: "sine" } } },
      defineBindings: new Map<string, DefineBinding>([
        [synthBindingKey("lead"), { kind: "synth", name: "lead", site: { uri: MAIN_URI, line: 0 } }],
      ]),
    });

    expect(
      f.service.inspectSynth(
        { uri: MAIN_URI, line: 0, sourceVersion: 99 },
        [staleProgram],
        () => ({ shape: "sine" }),
      ),
    ).toEqual({ target: null, rejected: true });

    f.bumpEpoch();
    const staleResponse = f.service.inspectSynth(
      { uri: MAIN_URI, line: 0, sourceVersion: 1 },
      [staleProgram],
      () => ({ shape: "sine" }),
    );
    expect(staleResponse.compileUri).toBe(MAIN_URI);
  });

  it("refuses stale-version, moved-declaration, and unsupported-type definition edits", () => {
    const f = createFixture({
      [MAIN_URI]: "define synth.lead {\n  volume = 0.5\n}\n",
    });

    expect(
      f.service.editDefinition({
        type: "unknown_kind",
        uri: MAIN_URI,
        version: 1,
        line: 0,
        name: "lead",
        operations: [{ kind: "set", path: ["volume"], value: 0.8 }],
      }),
    ).toEqual({ refused: "This definition cannot be edited from the preview." });

    expect(
      f.service.editDefinition({
        type: "synth",
        uri: MAIN_URI,
        version: 99,
        line: 0,
        name: "lead",
        operations: [{ kind: "set", path: ["volume"], value: 0.8 }],
      }),
    ).toEqual({ refused: "The script changed before the edit could be applied." });

    expect(
      f.service.editDefinition({
        type: "synth",
        uri: MAIN_URI,
        version: 1,
        line: 0,
        name: "other",
        operations: [{ kind: "set", path: ["volume"], value: 0.8 }],
      }),
    ).toEqual({ refused: "The synth other is no longer on line 1." });

    const planned = f.service.editDefinition({
      type: "synth",
      uri: MAIN_URI,
      version: 1,
      line: 0,
      name: "lead",
      operations: [{ kind: "set", path: ["volume"], value: 0.8 }],
    });
    expect("edits" in planned && planned.edits.length > 0).toBe(true);
  });

  it("delegates SparkdownCompiler lifecycle and inspection without keeping declaration-id state on the compiler", () => {
    const compiler = new SparkdownCompiler();
    expect("_definitionDeclarationIds" in compiler).toBe(false);
    expect("_nextDefinitionDeclarationId" in compiler).toBe(false);

    const text = "scene start\n  Hi.\nend\ndefine synth.lead {\n  volume = 0.5\n}\n";
    compiler.configure({
      useBuiltinsPrelude: true,
      seedBuiltinsIntoStory: true,
      files: [
        {
          uri: MAIN_URI,
          type: "script",
          name: "main",
          ext: "sd",
          version: 1,
          languageId: "sparkdown",
          text,
        },
      ],
    });
    const resolve = (program: SparkProgram, binding: string) =>
      (program.context?.["synth"]?.[binding.replace(/^\$synth_/, "")] ?? { volume: 0.5 }) as Record<
        string,
        unknown
      >;
    const first = compiler.inspectSynth(
      { uri: MAIN_URI, line: 3 },
      [compiler.compile({ textDocument: { uri: MAIN_URI } }).program],
      resolve,
    );
    const firstId = first.target?.declarationId;
    expect(firstId).toEqual(expect.any(Number));

    compiler.updateFile({
      file: {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        version: 2,
        languageId: "sparkdown",
        text,
      },
    });
    const afterUnchangedFile = compiler.inspectSynth(
      { uri: MAIN_URI, line: 3 },
      [compiler.compile({ textDocument: { uri: MAIN_URI } }).program],
      resolve,
    );
    expect(afterUnchangedFile.target?.declarationId).toBe(firstId);

    const changedText = "scene start\n  Hello.\nend\ndefine synth.lead {\n  volume = 0.5\n}\n";
    compiler.updateFile({
      file: {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        version: 3,
        languageId: "sparkdown",
        text: changedText,
      },
    });
    const afterChangedFile = compiler.inspectSynth(
      { uri: MAIN_URI, line: 3 },
      [compiler.compile({ textDocument: { uri: MAIN_URI } }).program],
      resolve,
    );
    const changedId = afterChangedFile.target?.declarationId;
    expect(changedId).toEqual(expect.any(Number));
    expect(changedId).not.toBe(firstId);

    compiler.removeFile({ file: { uri: MAIN_URI } });
    compiler.addFile({
      file: {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        version: 4,
        languageId: "sparkdown",
        text: changedText,
      },
    });
    const afterRemoveAndReadd = compiler.inspectSynth(
      { uri: MAIN_URI, line: 3 },
      [compiler.compile({ textDocument: { uri: MAIN_URI } }).program],
      resolve,
    );
    const readdedId = afterRemoveAndReadd.target?.declarationId;
    expect(readdedId).toEqual(expect.any(Number));
    expect(readdedId).not.toBe(changedId);

    compiler.addFile({
      file: {
        uri: MAIN_URI,
        type: "script",
        name: "main",
        ext: "sd",
        version: 5,
        languageId: "sparkdown",
        text: changedText,
      },
    });
    const afterDirectAdd = compiler.inspectSynth(
      { uri: MAIN_URI, line: 3 },
      [compiler.compile({ textDocument: { uri: MAIN_URI } }).program],
      resolve,
    );
    const directAddId = afterDirectAdd.target?.declarationId;
    expect(directAddId).toEqual(expect.any(Number));
    expect(directAddId).not.toBe(readdedId);

    expect(
      compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version: 6 },
        contentChanges: [
          {
            range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
            text: "\n",
          },
        ],
      }),
    ).toBe(true);
    const afterDocumentEdit = compiler.inspectDefinition(
      { type: "synth", uri: MAIN_URI, line: 4 },
      [compiler.compile({ textDocument: { uri: MAIN_URI } }).program],
      (_type, program, binding) => resolve(program, binding),
    );
    expect(afterDocumentEdit.target?.declarationId).toBe(directAddId);

    const plannedEdit = compiler.editDefinition({
      type: "synth",
      uri: MAIN_URI,
      version: 6,
      line: 4,
      name: "lead",
      operations: [{ kind: "set", path: ["volume"], value: 0.75 }],
    });
    expect("edits" in plannedEdit && plannedEdit.edits.length > 0).toBe(true);
  });
});
