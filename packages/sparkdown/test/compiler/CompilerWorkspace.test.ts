import { describe, expect, it } from "vitest";
import "../../src/compiler/SparkdownCompiler";
import { PRELUDE_PROVIDER } from "../../src/compiler/builtins/builtinsPrelude";
import { StoryAssembler } from "../../src/compiler/story/StoryAssembler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { PassWorkCounter } from "../../src/compiler/diagnostics/passWork";
import { CompilerWorkspace } from "../../src/compiler/workspace/CompilerWorkspace";
import { describeRoot } from "../program/describeRoot";

const MAIN = "inmemory:///project/main.sd";
const CHAPTER = "inmemory:///project/chapter.sd";
const HELPER = "inmemory:///project/helper.luau";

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
        { uri: HELPER, type: "script", name: "helper", ext: "luau", text: "local x = 1\n", version: 1, languageId: "luau" },
      ],
    } as never);

    expect(workspace.projectScriptsOf(MAIN)).toEqual([CHAPTER]);
    expect(workspace.projectLuauFilesOf(MAIN)).toEqual([HELPER]);
    expect(workspace.resolveFile(MAIN, "chapter")).toBe(CHAPTER);
    expect(workspace.frontMatterOf(MAIN)).toEqual({ title: ["Workspace Unit Test"] });

    const flowEnds = workspace.flowEndsOf(MAIN);
    expect(flowEnds.length).toBeGreaterThanOrEqual(3);
    const sceneSpans = workspace.sceneSpansOf(MAIN, flowEnds);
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

describe("StoryAssembler", () => {
  it("runs transactional { commit: false } assembly without mutating canonical chunk store or flow runs", () => {
    const passWork = new PassWorkCounter();
    const workspace = new CompilerWorkspace(PRELUDE_PROVIDER, passWork);
    const story = new StoryAssembler(workspace.createStoryHost(), PRELUDE_PROVIDER);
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
      onContextReset: () => {},
      onContextContribution: () => {},
    });
    expect(first.produced).toBe(true);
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
          onContextReset: () => {},
          onContextContribution: () => {},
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
      onContextReset: () => {},
      onContextContribution: () => {},
    });
    expect(second.produced).toBe(true);
    expect(describeRoot(afterProgram.chunks!)).toEqual(describeRoot(canonicalRoot));
  });
});
