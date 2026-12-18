import { MessageConnection } from "@impower/jsonrpc/src/browser/classes/MessageConnection";
import { FileChangeType } from "@impower/spark-editor-protocol/src/enums/FileChangeType";
import { InitializeMessage } from "@impower/spark-editor-protocol/src/protocols/InitializeMessage";
import { MessageProtocol } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { DidCloseTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidCloseTextDocumentMessage";
import { DidOpenTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidOpenTextDocumentMessage";
import { DidSelectTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidSelectTextDocumentMessage";
import { DidChangeConfigurationMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeConfigurationMessage";
import { DidChangeWatchedFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeWatchedFilesMessage";
import { ExecuteCommandMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/ExecuteCommandMessage";
import type { File, Range } from "@impower/sparkdown/src/compiler";
import { InspectDefinitionMessage, definitionLookupResult, type DefinitionLookupResult, type DefinitionPoint, type DefinitionTarget } from "@impower/sparkdown/src/compiler/classes/messages/InspectDefinitionMessage";
import { EditDefinitionMessage, type DefinitionEdit } from "@impower/sparkdown/src/compiler/classes/messages/EditDefinitionMessage";
import type { DefinitionEditResult } from "@impower/sparkdown/src/compiler/utils/definitionFieldSources";
import { RemovedCompilerFileMessage } from "@impower/sparkdown/src/compiler/classes/messages/RemovedCompilerFileMessage";
import type { SelectCompilerDocumentResult } from "@impower/sparkdown/src/compiler/classes/messages/SelectCompilerDocumentMessage";
import { SparkdownWorkspace } from "@impower/sparkdown/src/workspace/classes/SparkdownWorkspace";
import { getSharedAssetCache } from "../assets/sharedAssetCache";
import {
  resolveDefinitionAt,
  waitForVersion,
  type DefinitionPreparation,
  type DefinitionSettleEdit,
  type DefinitionSettlement,
} from "../../inspector/resolveDefinitionAt";
import { applyPreviewHint } from "../utils/previewHint";
import type { WorkerBusyParams } from "./messages/WorkerBusyMessage";
import { PreviewHintMessage } from "./messages/PreviewHintMessage";
import { ProgramHeldMessage } from "./messages/ProgramHeldMessage";
import type {
  PreviewPoint,
  WorkerDisplayWorkspace,
  WorkerHang,
} from "./WorkerDisplayWorkspace";
import { respondToWorkerHang } from "./respondToWorkerHang";
import { SetAsidePoints } from "./SetAsidePoints";
import { WorkerGameLink } from "./WorkerGameLink";
import { WorkerWatchdog } from "./WorkerWatchdog";
import WORKSPACE_INLINE_WORKER_STRING from "./workspace.worker";

const ASSET_FILE_TYPES = new Set(["image", "audio", "font", "video"]);

const AUDITION_WAIT_MS = 3000;

export function installWorkspaceWorker(
  connection: MessageConnection,
  controllerListening: Promise<void>,
) {
  const cache = getSharedAssetCache();

  class SparkdownGameWorkspace
    extends SparkdownWorkspace
    implements WorkerDisplayWorkspace
  {
    readonly gameLink: WorkerGameLink;

    protected override _mirrorDocumentTexts = true;

    protected override publishesStoryOfStandaloneCompiles = true;

    protected override debouncesFromEdit = true;

    protected override _changeCompileDebounceDelay = 25;

    protected _watchdog!: WorkerWatchdog;

    protected _hangListeners = new Set<(hang: WorkerHang) => void>();

    protected _selectionListeners = new Set<(selecting: boolean) => void>();

    protected _documentsRevision = 0;

    protected _changeWaiters = new Set<() => void>();

    protected _setAside = new SetAsidePoints(() =>
      SetAsidePoints.revision(this._documentsRevision, this.filesRevision),
    );

    constructor(profilerId?: string) {
      super(WORKSPACE_INLINE_WORKER_STRING, profilerId);
      this.gameLink = new WorkerGameLink(this._compilerChannelConnection);
      this.listenToCompiler(this._compilerChannelConnection);
    }

    protected listenToCompiler(compiler: MessageConnection) {
      compiler.addEventListener("message", (e) => {
        const message = e.data;
        if (PreviewHintMessage.type.isNotification(message)) {
          try {
            applyPreviewHint(cache, message.params);
          } catch (e) {
            console.warn("Could not prefetch the selected scene's images:", e);
          }
        }
      });
      this._watchdog = new WorkerWatchdog(compiler, this.onWorkerHang);
    }

    protected override onCompilerRestarted(compiler: MessageConnection) {
      this.gameLink.reconnect(compiler);
      this.listenToCompiler(compiler);
    }

    protected onWorkerHang = (busy: WorkerBusyParams) => {
      this._watchdog.dispose();
      respondToWorkerHang(busy, {
        setAside: this._setAside,
        selected: this._documentSelected,
        listeners: this._hangListeners,
      });
      console.warn(
        `The player's worker ran a script for ${busy.busyMs} ms without yielding, so it was restarted`,
        JSON.stringify({
          running: busy.location
            ? `${busy.location.uri}:${busy.location.range.start.line}`
            : null,
          routingTo: busy.routingTo
            ? `${busy.routingTo.file}:${busy.routingTo.line}`
            : null,
        }),
      );
      this.restartCompiler().catch((e) => console.error(e));
    };

    addSelectionListener(listener: (selecting: boolean) => void) {
      this._selectionListeners.add(listener);
      return () => {
        this._selectionListeners.delete(listener);
      };
    }

    addWorkerHangListener(listener: (hang: WorkerHang) => void) {
      this._hangListeners.add(listener);
      return () => {
        this._hangListeners.delete(listener);
      };
    }

    isSetAside(point: PreviewPoint) {
      return this._setAside.has(point);
    }

    override onChangeTextDocument() {
      this._documentsRevision += 1;
      for (const wake of [...this._changeWaiters]) wake();
    }

    override async changeTextDocument(
      params: Parameters<SparkdownWorkspace["changeTextDocument"]>[0] & {
        selection?: { selectedRange: Range; userEvent?: boolean };
      },
    ) {
      const { selection, textDocument } = params;
      if (selection && this.movesCompilePoint(selection)) {
        this._documentSelected = {
          file: textDocument.uri,
          line: selection.selectedRange.start.line,
        };
      }
      return super.changeTextDocument(params);
    }

    protected override compileStartFrom() {
      const selected = super.compileStartFrom();
      return selected && !this.isSetAside(selected) ? selected : undefined;
    }

    protected override movesCompilePoint(params: { userEvent?: boolean }) {
      return Boolean(params.userEvent);
    }

    override async selectTextDocument(params: {
      textDocument: { uri: string };
      selectedRange: Range;
      docChanged: boolean;
      userEvent?: boolean;
    }) {
      if (!params.userEvent) {
        return this.selectPoint(params);
      }
      for (const listener of this._selectionListeners) listener(true);
      try {
        return await this.selectPoint(params);
      } finally {
        for (const listener of this._selectionListeners) listener(false);
      }
    }

    protected async selectPoint(params: {
      textDocument: { uri: string };
      selectedRange: Range;
      docChanged: boolean;
      userEvent?: boolean;
    }) {
      const point = {
        file: params.textDocument.uri,
        line: params.selectedRange.start.line,
      };
      if (!this.isSetAside(point)) {
        return super.selectTextDocument(params);
      }
      const received = this.receiveSelection();
      const movesCompilePoint = this.movesCompilePoint(params);
      if (movesCompilePoint) {
        this._documentSelected = point;
      }
      const result: SelectCompilerDocumentResult = { ...params };
      this.publishSelection(received, result, movesCompilePoint);
      return result;
    }

    async programHeld(program: string): Promise<void> {
      await this._compilerChannelConnection.sendRequest(
        ProgramHeldMessage.type,
        { program },
      );
    }

    sourceVersion(uri: string) {
      return this._documentVersions.get(uri) ?? this._watchedFiles.get(uri)?.version ?? undefined;
    }

    async inspectDefinition(type: string, point: DefinitionPoint): Promise<DefinitionLookupResult> {
      await this._documentUpdates;
      await this.compilerReady();
      const version = this._documentVersions.get(point.uri);
      while (this._documentVersions.get(point.uri) === version) {
        await this._documentUpdates;
        const filesRevision = this._filesRevision;
        await this._fileUpdates;
        const requested = new Map(this._documentVersions);
        const response = await this.gameLink.request(InspectDefinitionMessage, { type, ...point });
        if (this._documentVersions.get(point.uri) !== version || response.rejected) return;
        if (this._filesRevision !== filesRevision) continue;
        const { target } = response;
        const scripts = target && (target.scripts ?? { [target.uri]: target.version });
        if (scripts && !this.scriptsCurrent(scripts)) {
          if (Object.keys(scripts).some(uri => this._documentVersions.get(uri) !== requested.get(uri))) continue;
          return;
        }
        return definitionLookupResult(response);
      }
      return undefined;
    }

    async editDefinition(type: string, edit: DefinitionEdit): Promise<DefinitionEditResult> {
      await this._documentUpdates;
      await this.compilerReady();
      if (this._documentVersions.get(edit.uri) !== edit.version) {
        return { refused: "The script changed before the edit could be applied." };
      }
      return this.gameLink.request(EditDefinitionMessage, { type, ...edit });
    }

    settleDefinition<T extends DefinitionTarget, R>(
      type: string,
      edit: DefinitionSettleEdit,
      preparation: DefinitionPreparation<T, R>,
    ): Promise<DefinitionSettlement<T, R>> {
      const versions = {
        version: (uri: string) => this.sourceVersion(uri),
        generation: (uri: string) => this.sourceGeneration(uri),
      };
      return resolveDefinitionAt<T, R>({
        ...versions,
        settled: async () => {
          await this._documentUpdates;
          await this.compilerReady();
        },
        reached: (uri, version, generation) => waitForVersion(versions, (wake) => {
          this._changeWaiters.add(wake);
          return () => this._changeWaiters.delete(wake);
        }, { uri, version, generation }, AUDITION_WAIT_MS),
        inspect: (point) => this.inspectDefinition(type, point) as Promise<DefinitionLookupResult<T>>,
        compile: (uri) => this.compile(this.compileEntryFor(uri), false),
        ...preparation,
      }, edit);
    }

    override sendRequest<P, M extends string, R>(
      method: M,
      params: P,
    ): Promise<R> {
      const message = {
        jsonrpc: "2.0",
        method,
        params,
        id: crypto.randomUUID(),
      };
      return connection.request(message);
    }

    override async sendNotification<P>(
      method: string,
      params: P,
    ): Promise<void> {
      const message = {
        jsonrpc: "2.0",
        method,
        params,
      };
      window.dispatchEvent(
        new CustomEvent(MessageProtocol.event, {
          bubbles: true,
          cancelable: true,
          composed: true,
          detail: message,
        }),
      );
    }

    override async getFileSrc(uri: string): Promise<string> {
      return connection.sendRequest(ExecuteCommandMessage.type, {
        command: "sparkdown.getFileSrc",
        arguments: [uri],
      });
    }

    override async getFileText(uri: string): Promise<string> {
      return connection.sendRequest(ExecuteCommandMessage.type, {
        command: "sparkdown.getFileText",
        arguments: [uri],
      });
    }

    override async getFileImageSize(
      uri: string,
    ): Promise<{ width: number; height: number } | null | undefined> {
      return connection.sendRequest(ExecuteCommandMessage.type, {
        command: "sparkdown.getFileImageSize",
        arguments: [uri],
      });
    }

    override async getFileVersion(uri: string): Promise<number> {
      return connection.sendRequest(ExecuteCommandMessage.type, {
        command: "sparkdown.getFileVersion",
        arguments: [uri],
      });
    }

    override async getFileLanguageId(uri: string): Promise<string> {
      return connection.sendRequest(ExecuteCommandMessage.type, {
        command: "sparkdown.getFileLanguageId",
        arguments: [uri],
      });
    }

    override async onDeletedFile(file: File) {
      if (file?.type === "script") {
        await this.sendNotification(RemovedCompilerFileMessage.method, { textDocument: { uri: file.uri } });
      }
      if (ASSET_FILE_TYPES.has(file?.type) && file?.src) {
        cache.evictFile(file.src);
      }
      return file;
    }

    override async onChangedFile(file: File) {
      if (ASSET_FILE_TYPES.has(file?.type) && file?.src) {
        cache.evictFile(file.src);
      }
      return file;
    }
  }

  const state = { workspace: new SparkdownGameWorkspace("player") };

  connection.addEventListener("message", async (e) => {
    const message = e.data;
    if (InitializeMessage.type.is(message)) {
      connection.sendResponse(message, async () => {
        await controllerListening;
        await state.workspace.initialize(message.params);
        return {
          capabilities: {},
        };
      });
      return;
    }
    if (DidChangeConfigurationMessage.type.is(message)) {
      const { settings } = message.params;
      state.workspace.loadConfiguration(settings);
      return;
    }
    if (DidChangeWatchedFilesMessage.type.is(message)) {
      const { changes } = message.params;
      const results = await Promise.allSettled(changes.map((change) =>
        change.type == FileChangeType.Deleted ? state.workspace.deleteFile(change.uri)
          : change.type == FileChangeType.Created ? state.workspace.createFile(change.uri)
            : state.workspace.changeFile(change.uri)));
      for (const result of results) {
        if (result.status === "rejected") console.warn("Could not apply a watched file change", result.reason);
      }
      return;
    }
    if (DidOpenTextDocumentMessage.type.is(message)) {
      state.workspace.openTextDocument(message.params);
      return;
    }
    if (DidCloseTextDocumentMessage.type.is(message)) {
      state.workspace.closeTextDocument(message.params);
      return;
    }
    if (DidChangeTextDocumentMessage.type.is(message)) {
      await state.workspace.changeTextDocument(message.params);
      return;
    }
    if (DidSelectTextDocumentMessage.type.is(message)) {
      const { caret, ...selection } = message.params;
      if (caret) selection.selectedRange = { start: caret, end: caret };
      await state.workspace.selectTextDocument(selection);
      return;
    }
  });

  return state;
}
