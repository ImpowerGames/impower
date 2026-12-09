import { afterEach, expect, it, vi } from "vitest";
import { MessageProtocol, sendProtocolMessage } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import {
  ApplyDefinitionEdit,
  ConfigureDefinitionPreview,
  type ApplyDefinitionEditParams,
} from "@impower/spark-editor-protocol/src/protocols/preview/DefinitionPreviewMessages";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { CompileProgramMessage } from "@impower/sparkdown/src/compiler/classes/messages/CompileProgramMessage";
import type { DefinitionTarget } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import { defineDeclarationAt } from "@impower/sparkdown/src/compiler/utils/definitionDeclarationAt";
import { defineNodeAt, definitionFieldSources } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import { registerDefinitionInspection } from "@impower/sparkdown/src/compiler/utils/definitionInspections";
import { DefinitionPreviewController, type DefinitionPreviewState } from "../../src/inspector/DefinitionPreviewController";
import { setField } from "../../src/inspector/fieldOperations";
import { registerDefinitionInspector } from "../../src/inspector/inspectorRegistry";
import { createPlayerHarness, MAIN_URI, settle } from "./playerHarness";
import { installWorkspaceAdapter } from "./workspaceAdapter";

vi.mock("../../src/main/workers/workspace.worker", () => ({ default: "" }));

type StubTarget = DefinitionTarget & { value?: Record<string, unknown> };

const STUB = "stub";
const story = "scene start\n  Hello.\nend\n";
const start = { file: MAIN_URI, line: 1 };
const declaration = 3;

const registerStub = () => [
  registerDefinitionInspector<DefinitionPreviewState<StubTarget>, DefinitionPreviewController<StubTarget>>({
    type: STUB,
    create: (context) => new DefinitionPreviewController<StubTarget>(context, (target) => target.value),
    Panel: () => null,
  }),
  registerDefinitionInspection(STUB, {
    noun: STUB,
    inspect: ({ uri, line, sourceVersion }, { documents, declarationId }) => {
      const document = documents.get(uri);
      const tree = documents.tree(uri);
      if (!document || !tree || (sourceVersion != null && document.version !== sourceVersion)) return { target: null };
      const found = defineDeclarationAt(document, tree, line);
      const define = found && defineNodeAt(tree, document, found.range.start.line);
      if (!found || found.parent !== STUB || !define) return { target: null };
      const fields = definitionFieldSources(document, define);
      const value = Object.fromEntries(Object.entries(fields)
        .filter(([, source]) => source.kind === "literal")
        .map(([path, source]) => [path, source.value]));
      const target: StubTarget = {
        ...found,
        declarationId: declarationId(uri, found.range.start, true),
        fields,
        value,
        scripts: { [uri]: document.version },
      };
      return { target };
    },
  }),
];

const unregister: (() => void)[] = [];

afterEach(() => {
  for (const release of unregister.splice(0)) release();
});

async function open(text: string) {
  unregister.push(...registerStub());
  const player = await createPlayerHarness({ files: [{ uri: MAIN_URI, text }], startFrom: start });
  window.requestAnimationFrame ??= (callback) => window.setTimeout(() => callback(performance.now()), 0);
  const controller = player.controller;
  const { adapter, versions } = installWorkspaceAdapter(player);
  versions.set(MAIN_URI, 1);
  const compile = async () => {
    const params = await player.page.sendRequest(CompileProgramMessage.type, { textDocument: { uri: MAIN_URI }, startFrom: start });
    params.program.version = player.version();
    await controller.handleCompiledProgram({ params });
    await settle();
  };
  Object.assign(player.workspace, {
    inspectDefinition: adapter.inspectDefinition.bind(adapter),
    editDefinition: adapter.editDefinition.bind(adapter),
    sourceVersion: adapter.sourceVersion.bind(adapter),
    sourceGeneration: adapter.sourceGeneration.bind(adapter),
    compileTextDocument: compile,
  });
  const edit = async (contentChanges: { range: { start: { line: number; character: number }; end: { line: number; character: number } }; text: string }[]) => {
    const version = await player.edit(contentChanges);
    versions.set(MAIN_URI, version);
    sendProtocolMessage(DidChangeTextDocumentMessage.type.notification({ textDocument: { uri: MAIN_URI, version }, contentChanges }));
    return version;
  };
  const applied: ApplyDefinitionEditParams[] = [];
  const answer = async (event: Event) => {
    const message = (event as CustomEvent).detail;
    if (!ApplyDefinitionEdit.isRequest(message)) return;
    applied.push(message.params);
    const version = await edit(message.params.edits.map(({ range, newText }) => ({ range, text: newText })));
    window.dispatchEvent(new CustomEvent(MessageProtocol.event, {
      detail: ApplyDefinitionEdit.response(message.id, { applied: true, version }),
    }));
  };
  controller.host.addEventListener(MessageProtocol.event, answer);
  controller.registerProtocolHandlers();
  await compile();
  sendProtocolMessage(ConfigureDefinitionPreview.notification({
    visible: true, followsCursor: true, playInspectorAudio: true, caret: { uri: MAIN_URI, line: 1 },
  }));
  const close = async () => {
    controller.host.removeEventListener(MessageProtocol.event, answer);
    await settle(60);
    player.dispose();
  };
  return { player, controller, compile, edit, applied, close, stub: () => controller._inspectors.get(STUB) };
}

it("opens a registered second definition type on the caret, applies one edit as one host transaction and follows its source version", async () => {
  const f = await open(story + "define panel as stub with\n  level = 1\nend\n");
  try {
    await f.player.select(declaration + 1);
    await vi.waitFor(() => expect(f.stub().state?.target).toMatchObject({ name: "panel", parent: STUB, version: 1, value: { level: 1 } }));
    expect(f.controller._inspectors.get("synth").showing).toBe(false);
    expect(f.controller.getGameState().inspectingDefinition).toBe(true);
    expect(f.controller._previewOutputIntent).toMatchObject({ kind: "inspector", type: STUB, point: { uri: MAIN_URI, line: declaration + 1 } });

    expect(await f.stub().commit(setField("level", 2))).toBe(true);
    expect(f.applied).toEqual([{
      label: "Change level",
      textDocument: { uri: MAIN_URI, version: 1 },
      edits: [expect.objectContaining({ newText: "2" })],
    }]);

    await f.compile();
    await vi.waitFor(() => expect(f.stub().state?.target).toMatchObject({ name: "panel", version: 2, value: { level: 2 } }));
    expect(f.applied).toHaveLength(1);
  } finally {
    await f.close();
  }
}, 120_000);

it("moves a declaration retyped from synth to a registered type to that type's inspector", async () => {
  const f = await open(story + "define panel as synth with\n  volume = 0.5\nend\n");
  try {
    await f.player.select(declaration + 1);
    await vi.waitFor(() => expect(f.controller._inspectors.get("synth").state?.target).toMatchObject({ name: "panel", version: 1 }));
    await f.edit([{ range: { start: { line: declaration, character: 16 }, end: { line: declaration, character: 21 } }, text: STUB }]);
    await f.compile();
    await f.player.select(declaration + 1);
    await vi.waitFor(() => expect(f.stub().state?.target).toMatchObject({ name: "panel", parent: STUB, version: 2 }));
    expect(f.controller._inspectors.get("synth").showing).toBe(false);
  } finally {
    await f.close();
  }
}, 120_000);
