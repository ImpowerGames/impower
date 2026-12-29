import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { FastTier } from "../../src/compiler/documents/FastTier";
import { FAST_TIER_COPY } from "../../src/compiler/validators/FastTierCopy";
import { SCRIPT_LINTS } from "../../src/compiler/lint/scriptLints";
import { FLOW_RUNS } from "../../src/compiler/diagnostics/passWork";
import type { PassWork, PassWorkUnit } from "../../src/compiler/types/diagnosticTypes";
import { PICTURE_CYCLES } from "../../src/compiler/validators/statement/pictureLooks";
import { GROUP_VALIDATORS, PROJECT_CHECKS, SCRIPT_RULES, STATEMENT_VALIDATORS } from "../../src/compiler/validators/registry";
import { loweredOutsideRebuilt } from "../program/memoLowering";
import { coded, reportText } from "../reportText";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const DEFINITIONS = `${ROOT}scripts/definitions.sd`;

type EditName = "story word" | "unread definition" | "scene heading" | "function" | "portrait look";

interface Edit {
  uri: string;
  find: string;
  by: string;
  touched: Record<PassWorkUnit, number>;
  scenes: number;
  declarations: number;
  readers?: Partial<Record<string, number>>;
  lowered: { topLevel: string[]; nested: string[] };
}

const EDITS: Record<EditName, Edit> = {
  "story word": {
    uri: MAIN,
    find: "A CRASH of thunder.",
    by: "A CRASH of lightning.",
    touched: { statements: 1, "top-level nodes": 1, marks: 0, keys: 0, files: 1, "flow runs": 1 },
    scenes: 1,
    declarations: 0,
    lowered: { topLevel: ["choose"], nested: ["HERO:", "A CRASH of lightning."] },
  },
  "unread definition": {
    uri: DEFINITIONS,
    find: '  height = "100%"',
    by: '  height = "90%"',
    touched: { statements: 1, "top-level nodes": 1, marks: 0, keys: 1, files: 1, "flow runs": 0 },
    scenes: 0,
    declarations: 1,
    lowered: { topLevel: ["define style.unread_panel {"], nested: [] },
  },
  "scene heading": {
    uri: MAIN,
    find: "  end\nend\n",
    by: "  end\nend\n\nscene EXTRA\n  The house is quiet.\nend\n",
    touched: { statements: 3, "top-level nodes": 7, marks: 2, keys: 1, files: 1, "flow runs": 2 },
    scenes: 1,
    declarations: 3,
    lowered: { topLevel: ["choose", "end", "scene EXTRA", "The house is quiet.", "end"], nested: ["A CRASH of thunder."] },
  },
  function: {
    uri: MAIN,
    find: "  end\nend\n",
    by: "  end\nend\n\nfunction tally_up()\n  return 1\nend\n",
    touched: { statements: 2, "top-level nodes": 3, marks: 1, keys: 1, files: 1, "flow runs": 2 },
    scenes: 1,
    declarations: 2,
    lowered: { topLevel: ["choose", "end", "function tally_up()"], nested: ["A CRASH of thunder.", "return 1"] },
  },
  "portrait look": {
    uri: MAIN,
    find: "[[hero_concerned:gloves]]",
    by: "[[hero_tired:gloves]]",
    touched: { statements: 1, "top-level nodes": 1, marks: 1, keys: 1, files: 1, "flow runs": 1 },
    scenes: 1,
    declarations: 0,
    lowered: { topLevel: ["choose"], nested: ["HERO:"] },
  },
};

const TALK_RENAMED = { uri: DEFINITIONS, find: "define morph.talk {", by: "define morph.chat {" };

const OPAQUE_PASS_CEILINGS: Record<string, Partial<Record<EditName, number>>> = {
  "validateLints:names": { "story word": 13, "unread definition": 12, "scene heading": 12, function: 13, "portrait look": 12 },
  typecheckGlobalNames: { "story word": 866, "unread definition": 865, "scene heading": 866, function: 866, "portrait look": 865 },
  validateTypes: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  validateSynthFields: { "story word": 12, "unread definition": 11, "scene heading": 11, function: 11, "portrait look": 11 },
  uiSpans: { "unread definition": 3, "scene heading": 4, function: 4 },
  morphSources: { "unread definition": 3, "scene heading": 4, function: 4 },
};

const SCENE_KEYED: ReadonlySet<string> = new Set(["sceneAssetCaptures", "populateSceneAssets"]);

const DECLARATION_KEYED: ReadonlySet<string> = new Set(["declaredParentTypes"]);

const EDITED_SCRIPT_ONLY: ReadonlySet<string> = new Set([
  ...SCRIPT_RULES.map((rule) => rule.name),
  "topLevelStatements",
  "sceneStatementsAfterBranches",
  "populateDeclarationLocations",
  SCRIPT_LINTS,
  FAST_TIER_COPY,
]);

const COUNTED_PASSES = [
  ...STATEMENT_VALIDATORS.map((validator) => validator.name),
  ...PROJECT_CHECKS.map((check) => check.name),
  ...GROUP_VALIDATORS.map((group) => group.name),
  ...SCRIPT_RULES.map((rule) => rule.name),
  "populateFiles",
  "warnSharedLuauNames",
  "populateDeclarationLocations",
  "populateSceneAssets",
  "buildContext",
  "populateEngineChannels",
  "populateImageThings",
  "populateImplicitDefs",
  "populateStyleImages",
  "populateMorphChannel",
  "copyFastTier",
  "morphBindings",
  "morphImpliedRows",
  "implicitTables",
  "sceneAssetTexts",
  "sceneAssetCaptures",
  "uiSpans",
  "declaredParentTypes",
  "validateMorphs",
  SCRIPT_LINTS,
  "validateTypes",
  "validateSynthFields",
  "topLevelStatements",
  "sceneStatementsAfterBranches",
  FLOW_RUNS,
];

const quiet = <T>(fn: () => T): T => {
  const warn = console.warn;
  const error = console.error;
  const log = console.log;
  console.warn = () => {};
  console.error = () => {};
  console.log = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const sharedPicture = (folder: string) => {
  const uri = `${ROOT}assets/${folder}/shared3386.png`;
  return { uri, type: "image", name: "shared3386", ext: "png", src: uri, version: 1 };
};

const PAGES =
  "layout pages {\n  slot { cover }\n  content #kind=dialogue #variant=near { text }\n}\nlayout cover {\n  text \"Cover\"\n  content #kind=dialogue #variant=near { text }\n}";

const fixtureFiles = () => [
  ...[...buildPreviewFixture().files].map(([path, text]) => {
    const leaf = path.slice(path.lastIndexOf("/") + 1);
    const name = leaf.slice(0, leaf.lastIndexOf("."));
    const ext = leaf.slice(leaf.lastIndexOf(".") + 1);
    return ext === "svg"
      ? { uri: `${ROOT}${path}`, type: "image", name, ext, src: `/src/${path}`, data: text, version: 1 }
      : { uri: `${ROOT}${path}`, type: "script", name, ext, text, version: 1, languageId: "sparkdown" };
  }),
  { uri: `${ROOT}scripts/pages.sd`, type: "script", name: "pages", ext: "sd", text: PAGES, version: 1, languageId: "sparkdown" },
  sharedPicture("one"),
  sharedPicture("two"),
];

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const compilerOf = (files: ReturnType<typeof fixtureFiles>) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: structuredClone(files) as never });
  return compiler;
};

const diagnosticsOf = (program: ReturnType<SparkdownCompiler["compile"]>["program"]) =>
  Object.fromEntries(
    Object.entries(program?.diagnostics ?? {})
      .filter(([, list]) => list.length > 0)
      .map(([uri, list]) => [uri, list.map((d) => JSON.stringify(d)).sort()]),
  );

const session = () => {
  const files = fixtureFiles();
  const compiler = compilerOf(files);
  const compile = () => quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);
  compile();
  const changeOf = (edit: Pick<Edit, "uri" | "find" | "by">) => {
    const text = (files.find((file) => file.uri === edit.uri) as { text: string }).text;
    const from = text.lastIndexOf(edit.find);
    expect(from).toBeGreaterThanOrEqual(0);
    return { range: { start: positionOf(text, from), end: positionOf(text, from + edit.find.length) }, text: edit.by };
  };
  return {
    compiler,
    compile,
    changeOf,
    apply(edit: Pick<Edit, "uri" | "find" | "by">) {
      compiler.updateDocument({ textDocument: { uri: edit.uri, version: 2 }, contentChanges: [changeOf(edit)] } as never);
      const file = files.find((candidate) => candidate.uri === edit.uri) as { text: string };
      const from = file.text.lastIndexOf(edit.find);
      file.text = file.text.slice(0, from) + edit.by + file.text.slice(from + edit.find.length);
      return compile();
    },
    cold: () => quiet(() => compilerOf(files).compile({ textDocument: { uri: MAIN } }).program),
  };
};

const onLanguageServer = (uri: string, source?: string) => {
  const languageServer = new FastTier();
  const text = source ?? (fixtureFiles().find((file) => file.uri === uri) as { text: string }).text;
  languageServer.documents.add({ textDocument: { uri, languageId: "sparkdown", version: 1, text } });
  languageServer.diagnostics(uri);
  return {
    languageServer,
    linesAt: (offsets: readonly number[]) => {
      const now = languageServer.documents.get(uri)!.getText();
      return offsets.map((at) => now.slice(at, now.indexOf("\n", at)).trim());
    },
  };
};

const applyTo = (languageServer: FastTier, { uri, find, by }: Pick<Edit, "uri" | "find" | "by">) => {
  const document = languageServer.documents.get(uri)!;
  const from = document.getText().lastIndexOf(find);
  expect(from).toBeGreaterThanOrEqual(0);
  const range = { start: document.positionAt(from), end: document.positionAt(from + find.length) };
  quiet(() =>
    languageServer.documents.update({ textDocument: { uri, version: document.version + 1 }, contentChanges: [{ range, text: by }] }),
  );
};

const untouchedRows = (pass: string, work: PassWork, edit: Edit) => {
  const attributed = Object.values(work.evaluatedIn).reduce((sum, rows) => sum + rows, 0);
  const inEdit = (work.evaluatedIn[edit.uri] ?? 0) + work.evaluated - attributed;
  const touched = SCENE_KEYED.has(pass) ? edit.scenes : DECLARATION_KEYED.has(pass) ? edit.declarations : edit.touched[work.unit];
  return work.evaluated - Math.min(touched, inEdit);
};

describe("each compile pass counts the rows it evaluated and reused (#3386)", () => {
  test("the reading names every pass a compile runs, and the fixture gives each of them rows to work on, also in a compiler started after another compiled the same project", () => {
    session();
    const { compiler } = session();
    const reading = compiler.validationWorkStats;
    expect(Object.keys(reading)).toEqual(expect.arrayContaining(COUNTED_PASSES));
    const idle = Object.entries(reading)
      .filter(([name, work]) => work.evaluated === 0 && name !== PICTURE_CYCLES.name)
      .map(([name]) => name);
    expect(idle).toEqual([]);
  });

  test("the fixture holds morphs, more looks on one picture than a root's derivation cache keeps, unresolved names and a definitions script", () => {
    const { compiler, compile } = session();
    const program = compile();
    expect(Object.keys(program.morphs?.speech ?? {})).toContain("talk");
    expect(Object.keys(compiler.validationWorkStats)).toContain("validateMorphs");
    const surface = buildPreviewFixture().files.get("scripts/surface.sd")!;
    const looks = new Set([...surface.matchAll(/\[\[hero_calm:([^\]]+)\]\]/g)].map(([, look]) => look));
    expect(looks.size).toBeGreaterThan(64);
    const messages = Object.values(program.diagnostics ?? {})
      .flat()
      .map((d) => (reportText(d)));
    expect(messages).toEqual(
      expect.arrayContaining([
        coded("unresolved-name", { type: "image", name: "hero_clam" }),
        coded("morph-clause-unknown", { name: "tlak" }),
        expect.stringMatching(/^unknown-(?:line|write)-target.*"target":"clok"/),
      ]),
    );
    expect(compiler.validationWorkStats["references"]!.evaluatedIn[DEFINITIONS]).toBeGreaterThan(0);
  });

  test.each(Object.keys(EDITS) as EditName[])("after %s, no pass does more work on untouched rows than its ceiling", (name) => {
    const edit = EDITS[name];
    const run = session();
    const passes = Object.keys(run.compiler.validationWorkStats).sort();
    run.apply(edit);
    const reading = run.compiler.validationWorkStats;
    expect(Object.keys(reading).sort()).toEqual(passes);
    const over: string[] = [];
    for (const [pass, work] of Object.entries(reading)) {
      if (EDITED_SCRIPT_ONLY.has(pass)) continue;
      const untouched = untouchedRows(pass, work, edit);
      const ceiling = (OPAQUE_PASS_CEILINGS[pass]?.[name] ?? 0) + (edit.readers?.[pass] ?? 0);
      if (untouched > ceiling) {
        over.push(`${pass} evaluated ${untouched} untouched ${work.unit} (ceiling ${ceiling}) in ${JSON.stringify(work.evaluatedIn)}`);
      }
    }
    expect(over).toEqual([]);
  });

  test.each(Object.keys(EDITS) as EditName[])(
    "after %s, a script the edit did not touch costs no script rule, structural index or copied mark",
    (name) => {
      const edit = EDITS[name];
      const run = session();
      run.apply(edit);
      const reading = run.compiler.validationWorkStats;
      const elsewhere: string[] = [];
      for (const pass of EDITED_SCRIPT_ONLY) {
        const work = reading[pass];
        expect(work, pass).toBeDefined();
        const attributed = Object.values(work!.evaluatedIn).reduce((sum, rows) => sum + rows, 0);
        const outside = Object.entries(work!.evaluatedIn).filter(([uri, rows]) => uri !== edit.uri && rows > 0);
        if (outside.length > 0 || work!.evaluated !== attributed) {
          elsewhere.push(`${pass} evaluated ${work!.evaluated} ${work!.unit} in ${JSON.stringify(work!.evaluatedIn)}`);
        }
      }
      expect(elsewhere).toEqual([]);
    },
  );

  test.each(Object.keys(EDITS) as EditName[])("after %s, the project's files are listed from the last compile", (name) => {
    const run = session();
    const listed = run.compiler.validationWorkStats["populateFiles"]!.evaluated;
    const before = run.compile().files;
    run.apply(EDITS[name]);
    expect(run.compiler.validationWorkStats["populateFiles"]).toMatchObject({ evaluated: 0, reused: listed });
    expect(run.compile().files).toEqual(before);
    run.compiler.addFile({
      file: { uri: `${ROOT}added.png`, type: "image", name: "added", ext: "png", src: "/src/added.png", version: 1 },
    } as never);
    expect(Object.keys(run.compile().files)).toEqual([...Object.keys(before), "/src/added.png"]);
  });

  test.each(Object.keys(EDITS) as EditName[])(
    "after %s, the language server's thread lowers the statements at the edit and no other one (#3402)",
    (name) => {
      const edit = EDITS[name];
      const { languageServer, linesAt } = onLanguageServer(edit.uri);
      const nested = languageServer.documents.memoStats(edit.uri)!.lowered;
      applyTo(languageServer, edit);
      languageServer.diagnostics(edit.uri);
      const { topLevelAt, loweredAt, served } = languageServer.documents.memoStats(edit.uri)!;
      expect({ topLevel: linesAt(topLevelAt), nested: linesAt(loweredAt) }).toEqual(edit.lowered);
      if (edit.uri === MAIN) {
        expect(served).toBeGreaterThan(300);
        expect(served).toBeGreaterThanOrEqual(nested - edit.lowered.nested.length);
      }
    },
  );

  test("the language server's thread lowers again a statement whose recorded reads an edit changes, and serves its other siblings (#3402)", () => {
    const body = Array.from({ length: 26 }, (_, i) => `  print("line ${i}")`);
    body.splice(14, 0, "  inner()");
    const text = ["function host()", ...body, "end", ""].join("\n");
    const { languageServer, linesAt } = onLanguageServer(MAIN, text);
    const loweredBy = (find: string, by: string) => {
      applyTo(languageServer, { uri: MAIN, find, by });
      languageServer.diagnostics(MAIN);
      const stats = languageServer.documents.memoStats(MAIN)!;
      expect(linesAt(stats.loweredAt)).toContain(by);
      return loweredOutsideRebuilt(stats, languageServer.documents.get(MAIN)!.getText());
    };
    expect(loweredBy('print("line 4")', 'print("line four")')).toEqual([]);
    expect(loweredBy('print("line 1")', "function inner() return 2 end")).toEqual(["inner()"]);
  });

  test("after an unread definition, every flow run of the scripts the edit did not touch is reused and none is constructed (#3399)", () => {
    const run = session();
    const cold = run.compiler.validationWorkStats[FLOW_RUNS]!;
    expect(cold.evaluatedIn[MAIN]).toBeGreaterThan(0);
    run.apply(EDITS["unread definition"]);
    const after = run.compiler.validationWorkStats[FLOW_RUNS]!;
    expect({ evaluated: after.evaluated, evaluatedIn: after.evaluatedIn, reused: after.reused }).toEqual({
      evaluated: 0,
      evaluatedIn: {},
      reused: cold.evaluated,
    });
  });

  test("after a morph is renamed, no picture line outside the edit is checked again and only the renamed morph is (#3663)", () => {
    const run = session();
    run.apply(TALK_RENAMED);
    const reading = run.compiler.validationWorkStats;
    const outside = (pass: string) =>
      Object.entries(reading[pass]!.evaluatedIn).filter(([uri, rows]) => uri !== DEFINITIONS && rows > 0);
    expect(outside("picture-references")).toEqual([]);
    expect(outside("picture-defines")).toEqual([]);
    expect(reading["validateMorphs"]).toMatchObject({ evaluated: 1, evaluatedIn: { [DEFINITIONS]: 1 } });
  });

  test.each([...(Object.keys(EDITS) as EditName[]), "morph rename" as const])(
    "after %s, the diagnostics equal a cold compile of the same text (#3663)",
    (name) => {
      const run = session();
      const program = run.apply(name === "morph rename" ? TALK_RENAMED : EDITS[name]);
      expect(diagnosticsOf(program)).toEqual(diagnosticsOf(run.cold()));
    },
  );

  test("every ceiling names a pass the compiler reports", () => {
    const { compiler } = session();
    const reported = Object.keys(compiler.validationWorkStats);
    const named = [
      ...Object.keys(OPAQUE_PASS_CEILINGS),
      ...Object.values(EDITS).flatMap((edit) => Object.keys(edit.readers ?? {})),
      ...SCENE_KEYED,
      ...DECLARATION_KEYED,
    ];
    expect(named.filter((pass) => !reported.includes(pass))).toEqual([]);
  });

  test("a close match several references ask for is computed once a compile, and kept by the next one", () => {
    const lines = Array.from({ length: 5 }, () => "  [[show backdrop backdrp]]");
    const text = `define image.backdrop {\n}\n\ndefine image.backyard {\n}\n\nscene start\n${lines.join("\n")}\nend\n`;
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] as never });
    quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
    expect(compiler.validationWorkStats["nameCloseMatch"]).toMatchObject({ unit: "keys", evaluated: 1, reused: 0 });
    compiler.updateDocument({
      textDocument: { uri: MAIN, version: 2 },
      contentChanges: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, text: "\n" }],
    } as never);
    quiet(() => compiler.compile({ textDocument: { uri: MAIN } }));
    expect(compiler.validationWorkStats["nameCloseMatch"]).toMatchObject({ evaluated: 0 });
  });

  test("a preview compile leaves the reading of the last compile in place", () => {
    const run = session();
    const before = run.compiler.validationWorkStats;
    quiet(() =>
      run.compiler.previewCompile({
        root: { uri: MAIN },
        textDocument: { uri: MAIN, version: 1 },
        contentChanges: [run.changeOf(EDITS["story word"])],
      } as never),
    );
    expect(run.compiler.validationWorkStats).toEqual(before);
  });
});
