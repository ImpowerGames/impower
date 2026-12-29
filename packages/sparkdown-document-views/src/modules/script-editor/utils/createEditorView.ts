import { historyField } from "@codemirror/commands";
import { synthScrubbing, type SynthScrubEvent } from "../../../cm-synth-scrub/synthScrub";
import {
  syntaxParserRunning,
  syntaxTreeAvailable,
} from "@codemirror/language";
import {
  Compartment,
  EditorSelection,
  EditorState,
  Range,
  RangeSet,
  Text,
  Transaction,
  TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  GutterMarker,
  ViewPlugin,
  ViewUpdate,
} from "@codemirror/view";
import {
  type ColorPickerPresenter,
  completionPreview,
  type CompletionPreviewEvent,
  type ContextMenuPresenter,
  type HoverValueSource,
  hoverExpressions,
  hoverValues,
  editorToolCommands,
  type EditorToolCommands,
  type ShortcutCombos,
  LSPClient,
  onPasteRefused,
  presentColorPicker,
  presentContextMenu,
  Workspace,
} from "@impower/codemirror-vscode-lsp-client/src";
import {
  InitializeParams,
  InitializeResult,
  MessageConnection,
} from "@impower/spark-editor-protocol/src/types";
import {
  breakpointMarker,
  breakpointsChanged,
  breakpointsField,
  breakpointStatesSet,
  getBreakpointLineNumbers,
} from "../../../cm-breakpoints/breakpoints";
import { breakpointMenu } from "../../../cm-breakpoints/breakpointMenu";
import { foldedField } from "../../../cm-folded/foldedField";
import {
  getHighlightLineNumbers,
  highlightDeco,
  highlightsChanged,
  highlightsField,
} from "../../../cm-highlight-lines/highlightLines";
import {
  getPinpointLineNumbers,
  pinpointDeco,
  pinpointsChanged,
  pinpointsField,
} from "../../../cm-pinpoints/pinpoints";
import {
  choiceMarkerActions,
  type ChoiceMarkerHandler,
} from "../../../cm-choice-markers/choiceMarkers";
import {
  diagnosticFixHandler,
  type DiagnosticFixHandler,
} from "@impower/codemirror-vscode-lsp-client/src";
import {
  getPlayedChoices,
  getRoutePins,
  playedChoices,
  routePins,
  setsRoutePins,
  type DocumentRoutePin,
} from "../../../cm-route-pins/routePins";
import { scriptAppearance } from "../../../cm-script-appearance/scriptAppearance";
import type { ScriptAppearance } from "../../../cm-script-appearance/scriptAppearanceOptions";
import {
  lineAnchorMoves,
  lineAnchors,
} from "../../../cm-line-anchors/lineAnchors";
import debounce from "../../../utils/debounce";
import EDITOR_EXTENSIONS from "../constants/EDITOR_EXTENSIONS";
import EDITOR_THEME from "../constants/EDITOR_THEME";
import {
  SerializableEditorSelection,
  SerializableEditorState,
  SerializableFoldedState,
  SerializableHistoryState,
} from "../types/editor";
import { customGotoLinePanel } from "./extensions/gotoLinePanel";
import {
  keyboardToolbar,
  type KeyboardToolbarHold,
  type KeyboardToolbarTool,
} from "./extensions/keyboardToolbar";
import { scriptEditorShortcuts } from "./extensions/scriptEditorShortcuts";
import {
  scriptMode,
  type ScriptModeValue,
} from "./extensions/scriptMode";
import { selectionClassManager } from "./extensions/selectionClassManager";
import { sparkdownLanguageExtension } from "./extensions/sparkdownLanguageExtension";
import { caretScrollMargin } from "./extensions/caretScrollMargin";
import { statusPanel } from "./extensions/statusPanel";
import { scriptLabel } from "./extensions/scriptLabel";
import { touchAffordances } from "./extensions/touchAffordances";
import { evaluatableExpressionRange } from "@impower/sparkdown/src/compiler/syntax";

const NEWLINE_REGEX = /\r\n|\r|\n/g;

export const readOnlyConfig = new Compartment();

export const editableConfig = new Compartment();

export const scrollMarginsConfig = new Compartment();

interface EditorConfig {
  serverWorker: Worker;
  serverConnection: MessageConnection;
  serverInitializeParams: InitializeParams;
  serverInitializeResult: InitializeResult;
  serverWorkspace: (client: LSPClient) => Workspace;
  textDocument: { uri: string; version: number; text: string };
  scrollMargin?: {
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
  };
  defaultState?: SerializableEditorState;
  stabilizationDuration?: number;
  breakpointLineNumbers?: number[];
  pinpointLineNumbers?: number[];
  highlightLineNumbers?: number[];
  startingValueLines?: number[];
  routePins?: DocumentRoutePin[];
  playedChoices?: DocumentRoutePin[];
  coarsePointer: boolean;
  readonly?: boolean;
  scriptMode?: ScriptModeValue | null;
  keyboardHold?: KeyboardToolbarHold;
  onToolbarTool?: (tool: KeyboardToolbarTool) => void;
  appearance: ScriptAppearance;
  shortcuts?: ShortcutCombos;
  onContextMenu?: ContextMenuPresenter;
  tools?: EditorToolCommands;
  onChangeColor?: ColorPickerPresenter;
  onScrubSynthField?: (event: SynthScrubEvent) => void;
  onPasteRefused?: () => void;
  scrollToLineNumber?: number;
  getEditorState?: () => SerializableEditorState;
  setEditorState?: (value: SerializableEditorState) => void;
  onReady?: () => void;
  onViewUpdate?: (update: ViewUpdate) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onIdle?: () => void;
  onViewportParsed?: () => void;
  onSelectionChanged?: (
    update: ViewUpdate,
    anchor: number,
    head: number,
  ) => void;
  onBreakpointsChanged?: (update: ViewUpdate, lineNumbers: number[]) => void;
  onPinpointsChanged?: (update: ViewUpdate, lineNumbers: number[]) => void;
  onStartingValueLinesChanged?: (
    update: ViewUpdate,
    moves: [from: number, to: number | null][],
  ) => void;
  onHighlightsChanged?: (update: ViewUpdate, lineNumbers: number[]) => void;
  onRoutePinsChanged?: (
    update: ViewUpdate,
    pins: DocumentRoutePin[],
    played: DocumentRoutePin[],
  ) => void;
  onChoiceMark?: ChoiceMarkerHandler;
  onFix?: DiagnosticFixHandler;
  onHeightChanged?: () => void;
  hoverValue?: HoverValueSource;
  onCompletionPreview?: (
    event: CompletionPreviewEvent,
    state: EditorState,
  ) => void;
  changeFilter?: (tr: Transaction) => boolean | readonly number[];
  transactionFilter?: (
    tr: Transaction,
  ) => TransactionSpec | readonly TransactionSpec[];
  transactionExtender?: (
    tr: Transaction,
  ) => Pick<TransactionSpec, "effects" | "annotations"> | null;
}

const createEditorView = (
  parent: HTMLElement,
  config: EditorConfig,
): [EditorView, { dispose: () => void }] => {
  const textDocument = config.textDocument;
  const serverWorker = config.serverWorker;
  const serverConnection = config.serverConnection;
  const serverInitializeParams = config.serverInitializeParams;
  const serverInitializeResult = config.serverInitializeResult;
  const serverWorkspace = config.serverWorkspace;
  const scrollMargin = config?.scrollMargin;
  const defaultState = config?.defaultState;
  const stabilizationDuration = config?.stabilizationDuration ?? 50;
  const breakpointLineNumbers = config?.breakpointLineNumbers;
  const pinpointLineNumbers = config?.pinpointLineNumbers;
  const highlightLineNumbers = config?.highlightLineNumbers;
  const scrollToLineNumber = config?.scrollToLineNumber;
  const onReady = config?.onReady;
  const onViewUpdate = config?.onViewUpdate;
  const onBlur = config?.onBlur;
  const onFocus = config?.onFocus;
  const onIdle = config?.onIdle ?? (() => {});
  const onViewportParsed = config?.onViewportParsed;
  const onSelectionChanged = config?.onSelectionChanged;
  const onBreakpointsChanged = config?.onBreakpointsChanged;
  const onPinpointsChanged = config?.onPinpointsChanged;
  const onStartingValueLinesChanged = config?.onStartingValueLinesChanged;
  const onHighlightsChanged = config?.onHighlightsChanged;
  const onRoutePinsChanged = config?.onRoutePinsChanged;
  const onHeightChanged = config?.onHeightChanged;
  const onCompletionPreview = config?.onCompletionPreview;
  const debouncedIdle = debounce(onIdle, stabilizationDuration);
  const setEditorState = config?.setEditorState;
  const changeFilter = config?.changeFilter;
  const transactionFilter = config?.transactionFilter;
  const transactionExtender = config?.transactionExtender;
  const doc = config?.textDocument.text ?? "";
  const selection =
    defaultState?.selection != null
      ? EditorSelection.fromJSON(defaultState?.selection)
      : { anchor: 0, head: 0 };

  let restoredState: EditorState | undefined;
  if (defaultState?.selection) {
    const selection = defaultState?.selection;
    const history = defaultState?.history;
    const folded = defaultState?.folded;
    restoredState = EditorState.fromJSON(
      {
        doc,
        selection,
        history,
        folded,
      },
      {},
      { history: historyField, folded: foldedField },
    );
  }
  const restoredExtensions = restoredState
    ? [
        historyField.init(() => restoredState?.field(historyField)),
        foldedField.init(
          () => restoredState?.field(foldedField) as DecorationSet,
        ),
      ]
    : [];

  let prevBreakpointLineNumbers = breakpointLineNumbers;
  let prevPinpointLineNumbers = pinpointLineNumbers;
  let prevHighlightLineNumbers = highlightLineNumbers;
  let prevRoutePins = [config?.routePins ?? [], config?.playedChoices ?? []];
  let notifiedViewportParsed = false;

  const lines = doc.replace(NEWLINE_REGEX, "\n").split("\n");
  const initialText = Text.of(lines);
  const scrollToLine =
    scrollToLineNumber != null &&
    scrollToLineNumber >= 1 &&
    scrollToLineNumber <= initialText.lines
      ? initialText.line(scrollToLineNumber)
      : undefined;
  const scrollTo = scrollToLine
    ? EditorView.scrollIntoView(
        EditorSelection.range(scrollToLine.from, scrollToLine.to),
        { y: "start" },
      )
    : undefined;

  const root = parent.getRootNode() as Document | ShadowRoot;

  const view: EditorView = new EditorView({
    parent,
    root,
    scrollTo,
    state: EditorState.create({
      doc,
      selection,
      extensions: [
        ...restoredExtensions,
        EDITOR_EXTENSIONS,
        scriptEditorShortcuts(config.shortcuts),
        scriptAppearance(config.appearance),
        customGotoLinePanel(),
        statusPanel(),
        scriptLabel(textDocument.uri),
        scriptMode(config.scriptMode ?? null),
        keyboardToolbar({
          onTool: config.onToolbarTool,
          hold: config.keyboardHold,
        }),
        readOnlyConfig.of(EditorState.readOnly.of(!!config.readonly)),
        editableConfig.of(EditorView.editable.of(!config.readonly)),
        breakpointsField.init(() => {
          const gutterMarkers: Range<GutterMarker>[] =
            breakpointLineNumbers
              ?.map((lineNumber) => {
                try {
                  return breakpointMarker.range(
                    initialText.line(lineNumber).from,
                  ) as Range<GutterMarker>;
                } catch {
                  return null;
                }
              })
              .filter((r): r is Range<GutterMarker> => Boolean(r)) ?? [];
          return RangeSet.of(gutterMarkers, true);
        }),
        lineAnchors(initialText, config?.startingValueLines),
        pinpointsField.init(() => {
          let decorations = RangeSet.empty;
          if (pinpointLineNumbers) {
            decorations = decorations.update({
              add: pinpointLineNumbers
                .map((lineNumber) => {
                  try {
                    return pinpointDeco.range(
                      initialText.line(lineNumber).from,
                    );
                  } catch {
                    return null;
                  }
                })
                .filter((r): r is Range<Decoration> => Boolean(r)),
              sort: true,
            });
          }
          return decorations;
        }),
        highlightsField.init(() => {
          let decorations = RangeSet.empty;
          if (highlightLineNumbers) {
            decorations = decorations.update({
              add: highlightLineNumbers
                .map((lineNumber) => {
                  try {
                    return highlightDeco.range(
                      initialText.line(lineNumber).from,
                    );
                  } catch {
                    return null;
                  }
                })
                .filter((r): r is Range<Decoration> => Boolean(r)),
              sort: true,
            });
          }
          return decorations;
        }),
        routePins(config?.routePins ?? [], initialText),
        playedChoices(config?.playedChoices ?? [], initialText),
        config.onChoiceMark ? choiceMarkerActions.of(config.onChoiceMark) : [],
        config.onFix ? diagnosticFixHandler.of(config.onFix) : [],
        sparkdownLanguageExtension({
          textDocument,
          serverWorker,
          serverConnection,
          serverInitializeParams,
          serverInitializeResult,
          serverWorkspace,
        }),
        onCompletionPreview ? completionPreview(onCompletionPreview) : [],
        config.hoverValue
          ? [hoverValues.of(config.hoverValue), hoverExpressions.of(evaluatableExpressionRange)]
          : [],
        EditorState.changeFilter.of(
          (tr: Transaction): boolean | readonly number[] => {
            if (changeFilter) {
              return changeFilter(tr);
            }
            return true;
          },
        ),
        EditorState.transactionFilter.of(
          (tr: Transaction): TransactionSpec | readonly TransactionSpec[] => {
            if (transactionFilter) {
              return transactionFilter(tr);
            }
            return tr;
          },
        ),
        EditorState.transactionExtender.of(
          (
            tr: Transaction,
          ): Pick<TransactionSpec, "effects" | "annotations"> | null => {
            if (transactionExtender) {
              return transactionExtender(tr);
            }
            return null;
          },
        ),
        ViewPlugin.define(() => ({ destroy: debouncedIdle.cancel })),
        EditorView.updateListener.of((u) => {
          const parsing = syntaxParserRunning(u.view);
          if (!parsing) {
            onReady?.();
            debouncedIdle();
          } else if (!notifiedViewportParsed && onViewportParsed) {
            const target = Math.max(
              u.view.viewport.to,
              scrollToLine ? scrollToLine.to : 0,
            );
            if (syntaxTreeAvailable(u.view.state, target)) {
              notifiedViewportParsed = true;
              onViewportParsed();
            }
          }
          if (u.heightChanged) {
            onHeightChanged?.();
          }
          if (u.selectionSet) {
            const cursorRange = u.state.selection.main;
            const anchor = cursorRange?.anchor;
            const head = cursorRange?.head;
            onSelectionChanged?.(u, anchor, head);
          }
          if (breakpointStatesSet(u)) {
            prevBreakpointLineNumbers = getBreakpointLineNumbers(u.view);
          } else if (u.docChanged || breakpointsChanged(u)) {
            const currentBreakpointLineNumbers = getBreakpointLineNumbers(
              u.view,
            );
            if (
              JSON.stringify(currentBreakpointLineNumbers) !==
              JSON.stringify(prevBreakpointLineNumbers)
            ) {
              prevBreakpointLineNumbers = currentBreakpointLineNumbers;
              onBreakpointsChanged?.(u, currentBreakpointLineNumbers);
            }
          }
          const startingValueMoves = lineAnchorMoves(u);
          if (startingValueMoves.length > 0) {
            onStartingValueLinesChanged?.(u, startingValueMoves);
          }
          if (u.docChanged || pinpointsChanged(u)) {
            const currentPinpointLineNumbers = getPinpointLineNumbers(u.view);
            if (
              JSON.stringify(currentPinpointLineNumbers) !==
              JSON.stringify(prevPinpointLineNumbers)
            ) {
              prevPinpointLineNumbers = currentPinpointLineNumbers;
              onPinpointsChanged?.(u, currentPinpointLineNumbers);
            }
          }
          if (u.docChanged || highlightsChanged(u)) {
            const currentHighlightLineNumbers = getHighlightLineNumbers(u.view);
            if (
              JSON.stringify(currentHighlightLineNumbers) !==
              JSON.stringify(prevHighlightLineNumbers)
            ) {
              prevHighlightLineNumbers = currentHighlightLineNumbers;
              onHighlightsChanged?.(u, currentHighlightLineNumbers);
            }
          }
          if (u.transactions.some(setsRoutePins)) {
            prevRoutePins = [getRoutePins(u.state), getPlayedChoices(u.state)];
          } else if (u.docChanged) {
            const pins = getRoutePins(u.state);
            const played = getPlayedChoices(u.state);
            if (
              JSON.stringify([pins, played]) !== JSON.stringify(prevRoutePins)
            ) {
              prevRoutePins = [pins, played];
              onRoutePinsChanged?.(u, pins, played);
            }
          }
          onViewUpdate?.(u);
          const snippet = Boolean(parent.querySelector(".cm-snippetField"));
          if (parent) {
            if (snippet) {
              parent.classList.add("cm-snippet");
            } else {
              parent.classList.remove("cm-snippet");
            }
          }
          if (setEditorState) {
            const json: {
              history: SerializableHistoryState;
              folded: SerializableFoldedState;
            } = u.state.toJSON({
              history: historyField,
              folded: foldedField,
            });
            const selection =
              u.view.state.selection.toJSON() as SerializableEditorSelection;
            const history = json?.history;
            const folded = json?.folded;
            const transaction = u.transactions?.[0];
            const userEvent = transaction?.isUserEvent("undo")
              ? "undo"
              : transaction?.isUserEvent("redo")
                ? "redo"
                : undefined;
            const focused = u.view.hasFocus;
            const selected =
              selection?.ranges?.[selection.main]?.head !==
              selection?.ranges?.[selection.main]?.anchor;
            const editorState = {
              doc,
              selection,
              history,
              userEvent,
              focused,
              selected,
              snippet,
              folded,
            };
            setEditorState(editorState);
          }
          if (u.focusChanged) {
            if (u.view.hasFocus) {
              onFocus?.();
            } else {
              onBlur?.();
            }
          }
        }),
        scrollMarginsConfig.of(caretScrollMargin(scrollMargin)),
        selectionClassManager(),
        touchAffordances(config.coarsePointer),
        breakpointMenu(),
        config.onContextMenu ? presentContextMenu(config.onContextMenu) : [],
        config.tools ? editorToolCommands.of(config.tools) : [],
        config.onChangeColor ? presentColorPicker(config.onChangeColor) : [],
        config.onScrubSynthField ? synthScrubbing(config.onScrubSynthField) : [],
        config.onPasteRefused ? onPasteRefused(config.onPasteRefused) : [],
        EditorView.theme(EDITOR_THEME, { dark: true }),
      ],
    }),
  });

  const disposable = {
    dispose: () => {},
  };
  return [view, disposable];
};

export default createEditorView;
