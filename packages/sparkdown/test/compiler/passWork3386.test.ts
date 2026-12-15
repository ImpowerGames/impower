import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import { FAST_TIER_COPY } from "../../src/compiler/classes/FastTierCopy";
import type { PassWork, PassWorkUnit } from "../../src/compiler/utils/passWork";
import { SCRIPT_RULES } from "../../src/compiler/validators/registry";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const DEFINITIONS = `${ROOT}scripts/definitions.sd`;

type EditName = "story word" | "unread definition" | "scene heading" | "function" | "portrait look";

interface Edit {
  uri: string;
  find: string;
  by: string;
  touched: Record<PassWorkUnit, number>;
}

const EDITS: Record<EditName, Edit> = {
  "story word": {
    uri: MAIN,
    find: "A CRASH of thunder.",
    by: "A CRASH of lightning.",
    touched: { statements: 1, "top-level nodes": 1, marks: 0, keys: 0, files: 1, "distance computations": 0 },
  },
  "unread definition": {
    uri: DEFINITIONS,
    find: '  height = "100%"',
    by: '  height = "90%"',
    touched: { statements: 1, "top-level nodes": 1, marks: 0, keys: 1, files: 1, "distance computations": 0 },
  },
  "scene heading": {
    uri: MAIN,
    find: "  end\nend\n",
    by: "  end\nend\n\nscene EXTRA\n  The house is quiet.\nend\n",
    touched: { statements: 3, "top-level nodes": 7, marks: 2, keys: 1, files: 1, "distance computations": 0 },
  },
  function: {
    uri: MAIN,
    find: "  end\nend\n",
    by: "  end\nend\n\nfunction tally_up()\n  return 1\nend\n",
    touched: { statements: 1, "top-level nodes": 3, marks: 1, keys: 1, files: 1, "distance computations": 0 },
  },
  "portrait look": {
    uri: MAIN,
    find: "[[hero_concerned:gloves]]",
    by: "[[hero_tired:gloves]]",
    touched: { statements: 1, "top-level nodes": 1, marks: 0, keys: 1, files: 1, "distance computations": 0 },
  },
};

const CEILINGS: Record<string, Partial<Record<EditName, number>>> = {
  validateSceneStructure: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  warnSharedLuauNames: { "story word": 1, "unread definition": 1, "scene heading": 1, function: 1, "portrait look": 1 },
  sceneAssetCaptures: { "story word": 1 },
  populateSceneAssets: { "story word": 3, "unread definition": 2, "scene heading": 3, function: 3, "portrait look": 2 },
  buildContext: { "unread definition": 658 },
  populateImplicitDefs: { "story word": 302, "unread definition": 302, "scene heading": 300, function: 301, "portrait look": 302 },
  populateEngineChannels: { "story word": 308, "unread definition": 517, "scene heading": 307, function: 307, "portrait look": 307 },
  populateImageThings: { "story word": 334, "unread definition": 333, "scene heading": 333, function: 333, "portrait look": 333 },
  populateStyleImages: { "story word": 179, "unread definition": 178, "scene heading": 178, function: 178, "portrait look": 178 },
  morphSources: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  declaredParentTypes: { "unread definition": 1, "scene heading": 1, function: 1 },
  resolvedSelector: { "unread definition": 308 },
  imageOwner: { "unread definition": 307 },
  structLayerNames: { "unread definition": 14 },
  expectedSelectorTypes: { "unread definition": 27 },
  expectedPropertyValue: { "unread definition": 27 },
  assignedValueType: { "unread definition": 27 },
  closeMatch: { "story word": 4, "unread definition": 20, "scene heading": 20, function: 20, "portrait look": 4 },
  validateDefineKinds: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  "validateImageAttributes:vocabularies": { "story word": 25, "unread definition": 24, "scene heading": 24, function: 24, "portrait look": 24 },
  validateImageAttributes: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  "validateImageAttributes:cycles": { "story word": 308, "unread definition": 307, "scene heading": 307, function: 307, "portrait look": 307 },
  writeTargets: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  layoutElementNames: { "story word": 64, "unread definition": 63, "scene heading": 63, function: 63, "portrait look": 63 },
  validateWriteTargets: { "story word": 2, "unread definition": 2, "scene heading": 2, function: 2, "portrait look": 2 },
  showingNames: { "story word": 55, "unread definition": 54, "scene heading": 54, function: 54, "portrait look": 54 },
  validateShowingNames: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  imageHolders: { "story word": 111, "unread definition": 110, "scene heading": 110, function: 110, "portrait look": 110 },
  validateStyleImages: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  validateAtRuleLists: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  validateClearTargets: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  layoutNames: { "story word": 13, "unread definition": 12, "scene heading": 12, function: 12, "portrait look": 12 },
  validateStreamLayouts: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  validateVariantLayouts: { "story word": 13, "unread definition": 12, "scene heading": 12, function: 12, "portrait look": 12 },
  validateSpeakerNames: { "story word": 14, "unread definition": 13, "scene heading": 13, function: 13, "portrait look": 13 },
  validateEntryTemplates: { "story word": 14, "unread definition": 13, "scene heading": 13, function: 13, "portrait look": 13 },
  validateLints: { "story word": 817, "unread definition": 25, "scene heading": 818, function: 818, "portrait look": 817 },
  "validateLints:names": { "story word": 13, "unread definition": 12, "scene heading": 12, function: 13, "portrait look": 12 },
  typecheckGlobalNames: { "story word": 853, "unread definition": 852, "scene heading": 853, function: 853, "portrait look": 852 },
  validateTypes: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  validateStores: { "story word": 1051, "unread definition": 1051, "scene heading": 1052, function: 1052, "portrait look": 1051 },
  validateSynthFields: { "story word": 12, "unread definition": 11, "scene heading": 11, function: 11, "portrait look": 11 },
  uiSpans: { "story word": 817, "unread definition": 25, "scene heading": 818, function: 818, "portrait look": 817 },
  validateMorphs: { "portrait look": 3 },
};

const EDITED_SCRIPT_ONLY: ReadonlySet<string> = new Set([
  ...SCRIPT_RULES.map((rule) => rule.name),
  "topLevelStatements",
  "sceneStatementsAfterBranches",
  "validateStartScene",
  "populateDeclarationLocations",
  FAST_TIER_COPY,
]);

const COUNTED_PASSES = [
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
  "sceneAssetTexts",
  "sceneAssetCaptures",
  "uiSpans",
  "references",
  "declaredParentTypes",
  "validateDefineKinds",
  "validateImageAttributes",
  "validateMorphs",
  "validateWriteTargets",
  "validateShowingNames",
  "validateStyleImages",
  "validateAtRuleLists",
  "validateClearTargets",
  "validateStreamLayouts",
  "validateVariantLayouts",
  "validateSpeakerNames",
  "validateEntryTemplates",
  "validateLints",
  "validateTypes",
  "validateStores",
  "validateSynthFields",
  "validateStartScene",
  "topLevelStatements",
  "sceneStatementsAfterBranches",
  "validateSceneStructure",
  "closeMatch",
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

const fixtureFiles = () =>
  [...buildPreviewFixture().files].map(([path, text]) => {
    const leaf = path.slice(path.lastIndexOf("/") + 1);
    const name = leaf.slice(0, leaf.lastIndexOf("."));
    const ext = leaf.slice(leaf.lastIndexOf(".") + 1);
    return ext === "svg"
      ? { uri: `${ROOT}${path}`, type: "image", name, ext, src: `/src/${path}`, data: text, version: 1 }
      : { uri: `${ROOT}${path}`, type: "script", name, ext, text, version: 1, languageId: "sparkdown" };
  });

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const session = () => {
  const files = fixtureFiles();
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: files as never });
  const compile = () => quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);
  compile();
  const changeOf = (edit: Edit) => {
    const text = (files.find((file) => file.uri === edit.uri) as { text: string }).text;
    const from = text.lastIndexOf(edit.find);
    expect(from).toBeGreaterThanOrEqual(0);
    return { range: { start: positionOf(text, from), end: positionOf(text, from + edit.find.length) }, text: edit.by };
  };
  return {
    compiler,
    compile,
    changeOf,
    apply(edit: Edit) {
      compiler.updateDocument({ textDocument: { uri: edit.uri, version: 2 }, contentChanges: [changeOf(edit)] } as never);
      compile();
    },
  };
};

const untouchedRows = (work: PassWork, edit: Edit) => {
  const attributed = Object.values(work.evaluatedIn).reduce((sum, rows) => sum + rows, 0);
  const inEdit = (work.evaluatedIn[edit.uri] ?? 0) + work.evaluated - attributed;
  return work.evaluated - Math.min(edit.touched[work.unit], inEdit);
};

describe("each compile pass counts the rows it evaluated and reused (#3386)", () => {
  test("the reading names every pass a compile runs, and the fixture gives each of them rows to work on, also in a compiler started after another compiled the same project", () => {
    session();
    const { compiler } = session();
    const reading = compiler.validationWorkStats;
    expect(Object.keys(reading)).toEqual(expect.arrayContaining(COUNTED_PASSES));
    const idle = Object.entries(reading).filter(([, work]) => work.evaluated === 0).map(([name]) => name);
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
      .map((d) => (typeof d.message === "string" ? d.message : d.message.value));
    expect(messages).toEqual(
      expect.arrayContaining([
        "Cannot find image named `hero_clam`",
        expect.stringContaining("No morph named `tlak`"),
        expect.stringContaining("No layout element is named `clok`"),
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
      const untouched = untouchedRows(work, edit);
      const ceiling = CEILINGS[pass]?.[name] ?? 0;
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

  test("every ceiling names a pass the compiler reports", () => {
    const { compiler } = session();
    const reported = Object.keys(compiler.validationWorkStats);
    expect(Object.keys(CEILINGS).filter((pass) => !reported.includes(pass))).toEqual([]);
  });

  test("a close match several references ask for is computed once a compile, and kept by the next one", () => {
    const lines = Array.from({ length: 5 }, () => "  [[show backdrop backdrp]]");
    const text = `define backdrop as image with\nend\n\ndefine backyard as image with\nend\n\nscene start\n${lines.join("\n")}\nend\n`;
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
