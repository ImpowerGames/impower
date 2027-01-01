import { describe, expect, it } from "vitest";
import { PRELUDE_PROVIDER } from "../../src/compiler/compiledPrelude";
import { IncrementalContextBuilder } from "../../src/compiler/context/IncrementalContextBuilder";
import { PassWorkCounter } from "../../src/compiler/diagnostics/passWork";
import { ProgramMaterializer } from "../../src/compiler/materialize/ProgramMaterializer";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { StoryAssembler } from "../../src/compiler/story/StoryAssembler";
import { StoryChunkBuilder } from "../../src/compiler/story/StoryChunkBuilder";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import {
  ProjectValidationRunner,
  type ValidationSession,
} from "../../src/compiler/validators/ProjectValidationRunner";
import { CompilerWorkspace } from "../../src/compiler/workspace/CompilerWorkspace";
import { vmBackendUnderTest } from "../vmUnderTest";
import { describeRoot } from "../program/describeRoot";

const MAIN = "inmemory:///project/main.sd";
const CHAPTER = "inmemory:///project/chapter.sd";
const HELPER = "inmemory:///project/helper.sdm";

const MAIN_TEXT = [
  "---",
  "title: Workspace Unit Test",
  "---",
  "",
  "define style.hud {",
  '  color = "#ffffff"',
  "}",
  "",
  "function helper(x)",
  "  for i = 1, x do",
  "    local y = i",
  "  end",
  "  return x",
  "end",
  "",
  "scene opening",
  "  branch left",
  "    Left line.",
  "  end",
  "  Opening line.",
  "end",
  "",
  "scene closing",
  "  Closing line.",
  "end",
  "",
].join("\n");

describe("CompilerWorkspace", () => {
  it("owns files, documents, configuration, project membership and structure queries", () => {
    const workspace = new CompilerWorkspace(PRELUDE_PROVIDER, new PassWorkCounter());
    workspace.configure({
      files: [
        { uri: MAIN, type: "script", name: "main", ext: "sd", text: MAIN_TEXT, version: 1, languageId: "sparkdown" },
        { uri: CHAPTER, type: "script", name: "chapter", ext: "sd", text: "scene extra\n  Extra.\nend\n", version: 1, languageId: "sparkdown" },
        { uri: HELPER, type: "script", name: "helper", ext: "sdm", text: "local x = 1\n", version: 1, languageId: "luau" },
      ],
    } as never);

    expect(workspace.projectScriptsOf(MAIN)).toEqual([CHAPTER]);
    expect(workspace.projectLuauFilesOf(MAIN)).toEqual([HELPER]);
    expect(workspace.resolveFile(MAIN, "chapter")).toBe(CHAPTER);
    expect(workspace.frontMatterOf(MAIN)).toEqual({ title: ["Workspace Unit Test"] });

    const flowEnds = workspace.flowEndsOf(MAIN);
    expect(flowEnds.length).toBeGreaterThanOrEqual(3);
    const sceneSpans = workspace.sceneSpansOf(MAIN);
    expect(sceneSpans).toHaveLength(2);
    expect(workspace.uiSpansOf(MAIN).length).toBeGreaterThanOrEqual(1);

    const structure = workspace.structureOf(MAIN);
    expect(structure.loops).toHaveLength(1);
    expect(structure.bodies).toHaveLength(1);

    const epochBefore = workspace.filesEpoch;
    workspace.removeFile({ file: { uri: CHAPTER } } as never);
    expect(workspace.filesEpoch).toBe(epochBefore + 1);
    expect(workspace.projectScriptsOf(MAIN)).toEqual([]);
  });
});

describe("the loops of a script's structure", () => {
  it.each([
    ["conditional", "  while x do", "  end"],
    ["conditional", "  for i = 1, 2 do", "  end"],
    ["forIn", "  for _, v in {1, 2} do", "  end"],
    ["repeat", "  repeat", "  until x"],
  ])("reads a %s loop from `%s`", (kind, header, close) => {
    const workspace = new CompilerWorkspace(PRELUDE_PROVIDER, new PassWorkCounter());
    const text = ["store x = true", "scene start", header, "    & x = true", close, "end", ""].join("\n");
    workspace.configure({
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as never);
    expect(workspace.structureOf(MAIN).loops).toEqual([{ header: 2, end: 4, kind }]);
  });

  it.each([
    ["conditional", "  & while x do x = false end"],
    ["conditional", "  & for i = 1, 2 do x = false end"],
    ["forIn", "  & for _, v in {1, 2} do x = false end"],
  ])("reads a %s loop from the code line `%s`", (kind, line) => {
    const workspace = new CompilerWorkspace(PRELUDE_PROVIDER, new PassWorkCounter());
    const text = ["store x = true", "scene start", line, "end", ""].join("\n");
    workspace.configure({
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as never);
    expect(workspace.structureOf(MAIN).loops).toEqual([{ header: 2, end: 2, kind }]);
  });

  it.each([
    ["conditional", "  while no do", "  end"],
    ["conditional", "  for i = 1, 2 do", "  end"],
    ["repeat", "  repeat", "  until no"],
  ])("keeps a %s loop's kind when a layout below it loops over items", (kind, header, close) => {
    const workspace = new CompilerWorkspace(PRELUDE_PROVIDER, new PassWorkCounter());
    const text = [
      "store no = false",
      "store bag = {1, 2}",
      "scene start",
      header,
      "    Hi.",
      close,
      "end",
      "",
      "layout panel {",
      "  for item in bag do",
      '    text "{item}"',
      "  end",
      "}",
      "",
    ].join("\n");
    workspace.configure({
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as never);
    expect(workspace.structureOf(MAIN).loops).toEqual([{ header: 3, end: 5, kind }]);
  });

  it("reads each loop's kind from its own header, past a loop held by a function in it", () => {
    const workspace = new CompilerWorkspace(PRELUDE_PROVIDER, new PassWorkCounter());
    const text = [
      "scene start",
      "  while (function()",
      "    for _, v in {1, 2} do",
      "      return false",
      "    end",
      "    return false",
      "  end)() do",
      "    Hi.",
      "  end",
      "end",
      "",
    ].join("\n");
    workspace.configure({
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as never);
    expect(workspace.structureOf(MAIN).loops.map(({ header, kind }) => [header, kind])).toEqual([
      [1, "conditional"],
      [2, "forIn"],
    ]);
  });

  it("keeps the kind of each nested loop", () => {
    const workspace = new CompilerWorkspace(PRELUDE_PROVIDER, new PassWorkCounter());
    const text = ["scene start", "  for _, v in {1, 2} do", "    for i = 1, 2 do", "      Hi.", "    end", "  end", "end", ""].join("\n");
    workspace.configure({
      files: [{ uri: MAIN, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as never);
    expect(workspace.structureOf(MAIN).loops.map(({ header, kind }) => [header, kind])).toEqual([
      [1, "forIn"],
      [2, "conditional"],
    ]);
  });
});

describe("StoryAssembler", () => {
  it("runs transactional { commit: false } assembly without mutating canonical chunk store or flow runs", () => {
    const passWork = new PassWorkCounter();
    const workspace = new CompilerWorkspace(PRELUDE_PROVIDER, passWork);
    const story = new StoryAssembler(workspace.createStoryHost(), PRELUDE_PROVIDER, new StoryChunkBuilder(vmBackendUnderTest));
    workspace.configure(
      {
        files: [
          { uri: MAIN, type: "script", name: "main", ext: "sd", text: MAIN_TEXT, version: 1, languageId: "sparkdown" },
        ],
      } as never,
      { statementMemo: story.memoHost },
    );

    const makeProgram = (): SparkProgram => ({
      uri: MAIN,
      scripts: { [MAIN]: workspace.documents.get(MAIN)?.version ?? -1 },
      files: {},
      filesEpoch: workspace.filesEpoch,
    });

    const canonicalProgram = makeProgram();
    const first = story.assemble(MAIN, canonicalProgram, {
      commit: true,
      passWork,
    });
    expect(first.produced).toBe(true);
    expect(first.contributions.context.length).toBeGreaterThanOrEqual(1);
    const canonicalRoot = canonicalProgram.chunks!;
    expect(story.chunkStore?.current).toBe(canonicalRoot);
    const canonicalCaptures = story.capturedSceneAssets;

    const snapshot = workspace.snapshotForPreview(MAIN, [
      { range: { start: { line: 17, character: 2 }, end: { line: 17, character: 15 } }, text: "Preview line." },
    ]);
    let previewProgram: SparkProgram;
    try {
      previewProgram = story.withProvisionalMemos(() => {
        workspace.documents.update({
          textDocument: { uri: MAIN, version: -1 },
          contentChanges: [
            { range: { start: { line: 17, character: 2 }, end: { line: 17, character: 15 } }, text: "Preview line." },
          ],
        });
        const p = makeProgram();
        const result = story.assemble(MAIN, p, {
          commit: false,
          lastCanonicalUri: MAIN,
          lastCanonicalFilesEpoch: workspace.filesEpoch,
          passWork,
        });
        expect(result.produced).toBe(true);
        return p;
      });
    } finally {
      if (snapshot) workspace.restorePreviewSnapshot(snapshot);
    }

    expect(previewProgram.chunks).toBeDefined();
    expect(previewProgram.chunks).not.toBe(canonicalRoot);
    expect(story.chunkStore?.current).toBe(canonicalRoot);
    expect(story.capturedSceneAssets).toBe(canonicalCaptures);

    const afterProgram = makeProgram();
    const second = story.assemble(MAIN, afterProgram, {
      commit: true,
      lastCanonicalUri: MAIN,
      lastCanonicalFilesEpoch: workspace.filesEpoch,
      passWork,
    });
    expect(second.produced).toBe(true);
    expect(describeRoot(afterProgram.chunks!)).toEqual(describeRoot(canonicalRoot));
    expect("finalizeDiagnostics" in story).toBe(false);
    expect(second.deferredDiagnostics).toEqual([]);
  });
});

describe("ProgramMaterializer and unidirectional SparkdownCompiler pipeline (#3724)", () => {
  it("materializes workspace, context, channel and playRefusal fields unidirectionally from StoryAssembleResult", () => {
    const runner = new ProjectValidationRunner();
    const workspace = new CompilerWorkspace(PRELUDE_PROVIDER, runner.work);
    const context = new IncrementalContextBuilder();
    const story = new StoryAssembler(workspace.createStoryHost(), PRELUDE_PROVIDER, new StoryChunkBuilder(vmBackendUnderTest));
    const materializer = new ProgramMaterializer<ValidationSession>(
      workspace.createMaterializeHost(),
      context,
      runner,
    );
    workspace.configure(
      {
        files: [
          { uri: MAIN, type: "script", name: "main", ext: "sd", text: MAIN_TEXT, version: 1, languageId: "sparkdown" },
        ],
      } as never,
      { statementMemo: story.memoHost },
    );

    const program: SparkProgram = {
      uri: MAIN,
      scripts: { [MAIN]: workspace.documents.get(MAIN)?.version ?? -1 },
      files: {},
      filesEpoch: workspace.filesEpoch,
    };
    const assembly = story.assemble(MAIN, program, {
      commit: true,
      passWork: runner.work,
    });
    expect(assembly.produced).toBe(true);
    expect(assembly.contributions.context.length).toBeGreaterThanOrEqual(1);

    const materialized = materializer.materialize({
      program,
      commit: true,
      story: assembly.story,
      compileThrew: assembly.compileThrew,
      contributions: assembly.contributions,
      structDefinitions: assembly.state.structDefinitions,
      flowAssetAccum: assembly.flowAssetAccum,
      capturedFlowUris: assembly.capturedSceneAssets?.flows,
      variableLiterals: assembly.variableLiterals,
      styleVariables: assembly.styleVariables,
    });
    expect(program.context?.["style"]?.["hud"]).toBeDefined();
    expect(program.styles?.["hud"]).toBeDefined();
    expect(program.sceneLocations?.["opening"]).toBeDefined();
    expect(program.sceneAssets?.["opening"]).toBeDefined();
    expect(program.playRefusal).toBeDefined();
    expect(materialized.passSummaries.map((p) => p.name)).toEqual([
      "populateFiles",
      "warnSharedLuauNames",
      "populateDeclarationLocations",
      "populateSceneAssets",
      "buildContext",
      "populateEngineChannels",
      "populateImageThings",
      "populateStyleImages",
      "populateMorphChannel",
      "playRefusal",
    ]);
  });

  it("emits one shared compiler/didCompile event with produced, preserves listener-populated fields on the returned result, and never mutates event.produced", () => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      files: [
        { uri: MAIN, type: "script", name: "main", ext: "sd", text: MAIN_TEXT, version: 1, languageId: "sparkdown" },
      ],
    } as never);
    let firstEvent: Record<string, unknown> | undefined;
    let secondEvent: Record<string, unknown> | undefined;
    let observedCheckpointInSecond: unknown;
    compiler.addEventListener("compiler/didCompile", (event) => {
      firstEvent = event as unknown as Record<string, unknown>;
      event.checkpoint = "cp-1";
      event.simulatedAddress = 42;
      event.simulatedProgramId = "prog-1";
      event.simulationErrors = [];
    });
    compiler.addEventListener("compiler/didCompile", (event) => {
      secondEvent = event as unknown as Record<string, unknown>;
      observedCheckpointInSecond = event.checkpoint;
    });
    const returned = compiler.compile({ textDocument: { uri: MAIN } });
    expect(firstEvent).toBeDefined();
    expect(secondEvent).toBe(firstEvent);
    expect(observedCheckpointInSecond).toBe("cp-1");
    expect(firstEvent?.["produced"]).toBe(true);
    expect(firstEvent?.["program"]).toBe(returned.program);
    expect(Object.prototype.hasOwnProperty.call(returned, "produced")).toBe(false);
    expect(returned).not.toBe(firstEvent);
    expect(returned.checkpoint).toBe("cp-1");
    expect(returned.simulatedAddress).toBe(42);
    expect(returned.simulatedProgramId).toBe("prog-1");
    expect(returned.simulationErrors).toEqual([]);
  });
});
