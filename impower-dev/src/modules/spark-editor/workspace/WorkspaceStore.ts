import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
  type Signal,
} from "@preact/signals";
import type {
  SyncStatus,
  WorkspaceCache,
} from "@impower/spark-editor-protocol/src/types";
import type { EditorBreakpoint } from "@impower/spark-editor-protocol/src/protocols/editor/SetEditorBreakpointsMessage";
import type { GameState as PreviewGameState } from "@impower/spark-editor-protocol/src/protocols/preview/GameStateMessage";
import type { PreviewLine } from "@impower/spark-editor-protocol/src/protocols/textDocument/PreviewLineMessage";
import { MessageProtocol } from "@impower/spark-editor-protocol/src/protocols/MessageProtocol";
import {
  advanceQueuedSynthPoints,
  currentQueuedSynthPoints,
  queueSynthPoint,
  SynthSourceGenerations,
  type QueuedSynthPoint,
  type SynthPreviewPoint,
} from "@impower/spark-editor-protocol/src/protocols/preview/SynthPreviewMessages";
import type { FileChangeType } from "@impower/spark-editor-protocol/src/enums/FileChangeType";
import { DidChangeWatchedFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidChangeWatchedFilesMessage";
import { DidCreateFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidCreateFilesMessage";
import { DidDeleteFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidDeleteFilesMessage";
import { DidRenameFilesMessage } from "@impower/spark-editor-protocol/src/protocols/workspace/DidRenameFilesMessage";
import { DidChangeTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidChangeTextDocumentMessage";
import { DidCloseTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidCloseTextDocumentMessage";
import { DidOpenTextDocumentMessage } from "@impower/spark-editor-protocol/src/protocols/textDocument/DidOpenTextDocumentMessage";
import type { DebugVariableNode } from "@impower/spark-web-player/src/components/DebugVariables/DebugVariables";
import type { GameHistory } from "@impower/spark-engine/src/game/core/types/RunHistory";
import type { DebugProtocol } from "@vscode/debugprotocol";
import type { MissingAsset } from "@impower/sparkdown/src/compiler/utils/missingAsset";
import type { SparkStoppedEventBody } from "@impower/spark-debug-adapter/src/SparkDebugSession";
import { layoutState, type Layout } from "@impower/impower-ui/layout";
import type {
  Diagnostic,
  DocumentSymbol,
} from "vscode-languageserver-protocol";
import type { InstallOffer, StorageProbe } from "../utils/storagePersistence";
import type { ReplaceProjectRequest } from "./replaceProject";
import { takeImportOutcome } from "./projectImport";
import type { AccountInfo } from "./types/AccountInfo";
import type { AssetListing } from "./assetsListing";
import type { AssetUsage } from "./assetUsage";
import type { ImageSize } from "@impower/sparkdown/src/workspace/utils/imageSize";
import type { ScriptListing } from "./scriptsListing";
import type { UploadRow } from "./uploadSession";
import type { Reference } from "../utils/fileListModel";
import type { FileMove } from "../utils/fileMoves";
import {
  INITIAL_SEARCH,
  INITIAL_SEARCH_POSITION,
  type SearchPosition,
  type SearchSnapshot,
} from "./searchState";
import { WorkspaceConstants } from "./WorkspaceConstants";

export type ScriptMode = "reading" | "editing";

export interface DeviceStorage extends StorageProbe {
  install: InstallOffer;
}

export interface KeyboardPanel {
  heading: boolean;
}

export interface OutlineSnapshot {
  uri: string;
  symbols: readonly DocumentSymbol[];
  diagnostics: readonly Diagnostic[];
  firstContentLine: number | undefined;
}

export type ShownBeatDescription = PreviewGameState["shownBeatDescription"];

export interface PreviewLineSnapshot {
  uri: string;
  line: number;
  preview: PreviewLine | NonNullable<ShownBeatDescription>;
}

export interface DebugSessionState {
  stopped: SparkStoppedEventBody | null;
  stackTrace: DebugProtocol.StackTraceResponse["body"] | null;
  history: GameHistory | null;
  breakpoints: Record<string, EditorBreakpoint[]>;
}

export const IDLE_DEBUG_SESSION: DebugSessionState = {
  stopped: null,
  stackTrace: null,
  history: null,
  breakpoints: {},
};

export interface InspectedFrame {
  id: number;
  name: string;
  uri: string;
  line: number;
  character: number;
  path: string;
  inProject: boolean;
}

export type WatchResult = { value: string } | { error: string };

export interface DebugInspectionState {
  status: "none" | "running" | "paused";
  frames: readonly InspectedFrame[];
  frameId: number | null;
  variables: readonly DebugVariableNode[];
  editing: string | null;
  watch: ReadonlyMap<string, WatchResult>;
  watchEditing: number | null;
}

export const IDLE_DEBUG_INSPECTION: DebugInspectionState = {
  status: "none",
  frames: [],
  frameId: null,
  variables: [],
  editing: null,
  watch: new Map(),
  watchEditing: null,
};

const defaults: WorkspaceCache = {
  project: { id: "" },
  pane: "logic",
  panes: {
    logic: {
      view: "list",
      panel: "main",
      panels: {
        main: {
          scrollIndex: 0,
          activeEditor: {
            open: true,
            filename: "main.sd",
          },
        },
        scripts: {
          scrollIndex: 0,
          activeEditor: {},
        },
      },
    },
    assets: {
      panel: "files",
      panels: {
        files: {
          activeEditor: {},
        },
        urls: {
          activeEditor: {},
        },
      },
    },
    share: {
      panel: "game",
      panels: {
        game: {
          activeEditor: {},
        },
        screenplay: {
          activeEditor: {},
        },
      },
    },
  },
  preview: {
    modes: {
      page: {},
      game: {},
      screenplay: {},
      file: {},
    },
  },
  screen: {},
  sync: {},
  debug: {},
};

export const cacheableWorkspaceState = (
  store: WorkspaceCache,
): WorkspaceCache => {
  const copy = structuredClone(store);
  copy.screen = {};
  copy.sync = {};
  copy.debug.pinpoints = {};
  copy.debug.highlights = {};
  copy.preview.modes.game = {};
  delete copy.preview.revealed;
  return copy;
};

export const loadedProjectId = (): string =>
  localStorage.getItem(WorkspaceConstants.LOADED_PROJECT_STORAGE_KEY) ||
  WorkspaceConstants.LOCAL_PROJECT_ID;

export const savedWorkspaceState = (): WorkspaceCache => {
  if (typeof window === "undefined") {
    return defaults;
  }
  const id = loadedProjectId();
  const saved = localStorage.getItem(
    WorkspaceConstants.WORKSPACE_STATE_STORAGE_KEY_PREFIX + id,
  );
  if (!saved) {
    return { ...defaults, project: { ...defaults.project, id } };
  }
  return cacheableWorkspaceState(JSON.parse(saved) as WorkspaceCache);
};

const withKeptImportOutcome = (state: WorkspaceCache): WorkspaceCache => {
  const importOutcome = takeImportOutcome();
  return importOutcome
    ? { ...state, sync: { ...state.sync, importOutcome } }
    : state;
};

class WorkspaceStore {
  readonly state = signal<WorkspaceCache>(withKeptImportOutcome(savedWorkspaceState()));

  readonly account = signal<AccountInfo | null>(null);

  readonly importProgress = signal<{ loaded: number; total: number } | null>(
    null,
  );

  readonly uploads = signal<readonly UploadRow[]>([]);

  readonly assetsReveal = signal<readonly string[] | null>(null);

  readonly assetsInspect = signal<string | null>(null);

  readonly assetsAdd = signal<MissingAsset | null>(null);

  readonly movesReplayed = signal<{ moves: readonly FileMove[]; settled: boolean } | null>(null);

  readonly uploadBatches = signal(0);

  readonly uploadsFound = signal<number | null>(null);

  readonly replacing = signal(false);

  readonly trashOpen = signal<boolean>(false);

  readonly scriptListing = signal<ScriptListing | null>(null);

  readonly scriptReferences = signal<readonly Reference[]>([]);

  readonly assetListing = signal<AssetListing | null>(null);

  readonly assetSizes = signal<Readonly<Record<string, ImageSize | null>>>({});

  readonly assetPictures = signal<Readonly<Record<string, string | null>>>({});

  readonly assetUsage = signal<AssetUsage | null>(null);

  readonly assetUsageFailed = signal<string | null>(null);

  readonly assetDurations = signal<Readonly<Record<string, number | null>>>({});

  readonly search = signal<SearchSnapshot>(INITIAL_SEARCH);

  readonly searchPosition = signal<SearchPosition>(INITIAL_SEARCH_POSITION);

  readonly scriptMode = signal<ScriptMode>("reading");

  private _layout: Signal<Layout> | undefined;

  get layout(): Signal<Layout> {
    if (!this._layout) {
      const layout = signal<Layout>(layoutState.current());
      layoutState.subscribe((next) => {
        layout.value = next;
      });
      this._layout = layout;
    }
    return this._layout;
  }

  readonly effectiveScriptMode = computed<ScriptMode | undefined>(() =>
    this.layout.value === "desktop" ? undefined : this.scriptMode.value,
  );

  readonly keyboardPanels = signal<readonly KeyboardPanel[]>([]);

  addKeyboardPanel(panel: KeyboardPanel): () => void {
    this.keyboardPanels.value = [...this.keyboardPanels.peek(), panel];
    return () => {
      this.keyboardPanels.value = this.keyboardPanels
        .peek()
        .filter((entry) => entry !== panel);
    };
  }

  readonly editorHistory = signal<
    Record<string, { canUndo: boolean; canRedo: boolean }>
  >({});

  readonly outline = signal<OutlineSnapshot | null>(null);

  readonly previewLine = signal<PreviewLineSnapshot | null>(null);

  readonly requestedSynthPreviews = signal<readonly QueuedSynthPoint[]>([]);
  readonly previewInspectingSynth = signal(false);

  readonly previewShownBeatDescription = signal<ShownBeatDescription>(null);

  readonly syncConflictOpen = signal<boolean>(false);

  readonly syncedAt = signal<number | null>(null);

  readonly deviceStorage = signal<DeviceStorage | null>(null);

  readonly replaceProject = signal<ReplaceProjectRequest | null>(null);

  readonly storyFrontMatter = signal<Readonly<Record<string, readonly string[]>>>({});

  readonly debugSession = signal<DebugSessionState>(IDLE_DEBUG_SESSION);

  readonly debugInspection = signal<DebugInspectionState>(IDLE_DEBUG_INSPECTION);

  readonly watchExpressions = computed<readonly string[]>(
    () => this.state.value.debug?.watch ?? [],
  );

  readonly signals = {
    pane: computed(() => this.state.value.pane ?? "logic"),
    projectId: computed(() => this.state.value.project?.id ?? ""),
    syncStatus: computed(() => this.state.value.sync?.status),
    importOutcome: computed(() => this.state.value.sync?.importOutcome),
    account: computed<AccountInfo | null>(() => {
      const info = this.account.value;
      return info && info.uid && info.consented ? info : null;
    }),
    signinLabel: computed(() => {
      const info = this.account.value;
      return info && info.uid && !info.consented
        ? "Grant access to Google Drive"
        : "Sync with Google Drive";
    }),
  } as const satisfies Record<string, ReadonlySignal<unknown>>;

  constructor() {
    let previous: SyncStatus | undefined;
    effect(() => {
      const status = this.signals.syncStatus.value;
      if (status === previous) {
        return;
      }
      previous = status;
      if (status === "synced") {
        this.syncedAt.value = Date.now();
      }
      this.syncConflictOpen.value = status === "sync_conflict";
    });
  }

  get current(): WorkspaceCache {
    return this.state.peek();
  }
  set current(v: WorkspaceCache) {
    this.state.value = v;
  }
}

const workspace = new WorkspaceStore();

const synthSourceGenerations = new SynthSourceGenerations();

export const requestSynthPreview = (point: SynthPreviewPoint) => {
  workspace.requestedSynthPreviews.value = queueSynthPoint(workspace.requestedSynthPreviews.peek(), point, synthSourceGenerations);
};

export const takeRequestedSynthPreviews = () => {
  const requested = workspace.requestedSynthPreviews.peek();
  if (requested.length) workspace.requestedSynthPreviews.value = [];
  return currentQueuedSynthPoints(requested, synthSourceGenerations);
};

const openSynthSources = new Set<string>();

const deletedChange: number = 3 satisfies typeof FileChangeType.Deleted;

export const advanceRequestedSynthPreviews = (message: unknown) => {
  if (DidOpenTextDocumentMessage.type.isNotification(message)) {
    openSynthSources.add(message.params.textDocument.uri);
    return;
  }
  if (DidCloseTextDocumentMessage.type.isNotification(message)) {
    openSynthSources.delete(message.params.textDocument.uri);
    synthSourceGenerations.replace(message.params.textDocument.uri);
    return;
  }
  const closed = (uri: string) => !openSynthSources.has(uri);
  const replaced = DidDeleteFilesMessage.type.isNotification(message)
    ? message.params.files.map(({ uri }) => uri)
    : DidCreateFilesMessage.type.isNotification(message)
      ? message.params.files.map(({ uri }) => uri).filter(closed)
      : DidRenameFilesMessage.type.isNotification(message)
        ? message.params.files.flatMap(({ oldUri, newUri }) => closed(newUri) ? [oldUri, newUri] : [oldUri])
        : DidChangeWatchedFilesMessage.type.isNotification(message)
          ? message.params.changes.filter(({ type, uri }) => type === deletedChange || closed(uri)).map(({ uri }) => uri)
          : [];
  synthSourceGenerations.replace(...replaced);
  if (!DidChangeTextDocumentMessage.type.isNotification(message)) return;
  const { textDocument, contentChanges } = message.params;
  const requested = workspace.requestedSynthPreviews.peek();
  if (!requested.some(({ point }) => point.uri === textDocument.uri)) return;
  workspace.requestedSynthPreviews.value = advanceQueuedSynthPoints(requested, textDocument, contentChanges);
};

if (typeof window !== "undefined") {
  window.addEventListener(MessageProtocol.event, (event) => {
    if (event instanceof CustomEvent) advanceRequestedSynthPreviews(event.detail);
  });
}

export default workspace;
