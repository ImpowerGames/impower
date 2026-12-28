import {
  acceptCompletion,
  autocompletion,
  Completion,
  CompletionContext,
  CompletionResult,
  CompletionSource,
  completionStatus,
  insertCompletionText,
  pickedCompletion,
  selectedCompletion,
  snippet,
  startCompletion,
} from "@codemirror/autocomplete";
import {
  ChangeDesc,
  ChangeSet,
  ChangeSpec,
  EditorState,
  Extension,
  Text,
  Transaction,
  TransactionSpec,
} from "@codemirror/state";
import {
  Command,
  Direction,
  EditorView,
  Rect,
  ViewPlugin,
  ViewUpdate,
} from "@codemirror/view";
import type * as lsp from "vscode-languageserver-protocol";
import { LSPClientExtension } from "./client";
import { LSPPlugin } from "./plugin";
import { convertFromPosition } from "./pos";
import { snippetTemplate } from "./snippetTemplate";
import {
  registerCompletionDocs,
  trackExplicitRequest,
  suggestions,
  TYPED_SUGGESTION_CLASS,
} from "./suggestions";

const completionTheme = EditorView.baseTheme({
  "& .cm-tooltip": {
    fontFamily: `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto`,
    fontSize: "0.96em",
    border: "solid 1px var(--edge)",
    borderRadius: "var(--radius)",
    boxShadow: "var(--float-shadow)",
  },
});

export const enum Info {
  Margin = 30,
  Width = 400,
}

const positionInfo = (
  view: EditorView,
  list: Rect,
  _option: Rect,
  info: Rect,
  space: Rect,
) => {
  let offset = 0;
  let maxWidth = 0;
  const rtl = view.textDirection == Direction.RTL;
  let left = rtl;
  let narrow = false;
  let side = "top";
  let vertical = "";
  let spaceLeft = list.left - space.left;
  const spaceRight = space.right - list.right;
  const infoWidth = info.right - info.left;
  const infoHeight = info.bottom - info.top;
  if (left && spaceLeft < Math.min(infoWidth, spaceRight)) left = false;
  else if (!left && spaceRight < Math.min(infoWidth, spaceLeft)) left = true;
  if (infoWidth <= (left ? spaceLeft : spaceRight)) {
    offset =
      Math.max(space.top, Math.min(list.top, space.bottom - infoHeight)) -
      list.top;
    maxWidth = Math.min(Info.Width, left ? spaceLeft : spaceRight);
  } else {
    narrow = true;
    maxWidth = Math.min(
      Info.Width,
      (rtl ? list.right : space.right - list.left) - Info.Margin,
    );
    let spaceBelow = space.bottom - list.bottom;
    if (spaceBelow >= infoHeight || spaceBelow > list.top) {
      vertical = "below";
      offset = list.bottom - list.top;
    } else {
      vertical = "above";
      side = "bottom";
      offset = list.bottom - list.top;
    }
  }
  return {
    style: `${side}: ${offset}px; max-width: ${maxWidth}px`,
    class:
      "cm-completionInfo-" +
      (narrow
        ? rtl
          ? `left-${vertical}`
          : `right-${vertical}`
        : left
          ? "left"
          : "right"),
  };
};

export const getValidFor = (triggerCharacters: string[] | undefined) => {
  const chars = triggerCharacters
    ? triggerCharacters.join("").replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&")
    : "";
  return new RegExp(`[^${chars}]*$`);
};

export const getServerCompletionContext = (
  triggerCharacters: string[] | undefined,
  context: Pick<CompletionContext, "state" | "pos" | "explicit">,
): lsp.CompletionContext | null => {
  const line = context.state.doc.lineAt(context.pos);
  let triggerKind: lsp.CompletionTriggerKind =
    1 satisfies typeof lsp.CompletionTriggerKind.Invoked;
  let triggerCharacter = line.text[context.pos - line.from - 1];
  if (
    !context.explicit &&
    triggerCharacter &&
    triggerCharacters?.includes(triggerCharacter)
  ) {
    triggerKind = 2 satisfies typeof lsp.CompletionTriggerKind.TriggerCharacter;
  }
  if (triggerKind === (1 satisfies typeof lsp.CompletionTriggerKind.Invoked)) {
    triggerCharacter = undefined;
  }
  return { triggerKind, triggerCharacter };
};

export interface ServerCompletionsConfig {
  override?: boolean;
}

export function serverCompletions(
  config: ServerCompletionsConfig = {},
): LSPClientExtension {
  let editorExtension: Extension[];
  const autocompletionConfig = {
    positionInfo,
    filterStrict: true,
    defaultKeymap: false,
    tooltipClass: (state: EditorState) =>
      isAlreadyTyped(state) ? TYPED_SUGGESTION_CLASS : "",
  };
  if (config.override) {
    editorExtension = [
      completionTheme,
      suggestions(),
      forgetClosedList,
      autocompletion({
        ...autocompletionConfig,
        override: [serverCompletionSource],
      }),
    ];
  } else {
    let data = [{ autocomplete: serverCompletionSource }];
    editorExtension = [
      completionTheme,
      suggestions(),
      forgetClosedList,
      autocompletion({ ...autocompletionConfig }),
      EditorState.languageData.of(() => data),
    ];
  }
  return {
    clientCapabilities: {
      textDocument: {
        completion: {
          completionItem: {
            snippetSupport: true,
            documentationFormat: ["plaintext", "markdown"],
            insertReplaceSupport: false,
            resolveSupport: { properties: ["documentation"] },
          },
          completionList: {
            itemDefaults: ["commitCharacters", "editRange", "insertTextFormat"],
          },
          completionItemKind: { valueSet: [] },
          contextSupport: true,
        },
      },
    },
    editorExtension,
    notificationListeners: {
      "$/sparkdown/didCheckTypes": (
        client,
        { uri }: lsp.TextDocumentIdentifier,
      ): boolean => {
        const view = client.workspace.getFile(uri)?.getView();
        if (view) {
          askAgain(view);
        }
        return true;
      },
    },
  };
}

interface OpenList {
  doc: Text;
  requested: boolean;
}

const openLists = new WeakMap<EditorView, OpenList>();

const forgetClosedList = EditorView.updateListener.of(({ state, view }) => {
  if (completionStatus(state) === null) {
    openLists.delete(view);
  }
});

function isRequestedList(
  view: EditorView,
  doc: Text,
  explicit: boolean,
  afterTrigger: boolean,
) {
  const open = openLists.get(view);
  const requested = open
    ? open.requested && !(afterTrigger && open.doc !== doc)
    : explicit;
  openLists.set(view, { doc, requested });
  return requested;
}

interface EmptyAnswer {
  doc: Text;
  pos: number;
  askedAgain: boolean;
}

const emptyAnswers = new WeakMap<EditorView, EmptyAnswer>();

const isAt = ({ doc, pos }: EmptyAnswer, state: EditorState) =>
  state.doc === doc &&
  state.selection.main.empty &&
  state.selection.main.head === pos;

function askAgain(view: EditorView) {
  const answer = emptyAnswers.get(view);
  if (!answer || answer.askedAgain) {
    return;
  }
  if (
    view.hasFocus &&
    isAt(answer, view.state) &&
    completionStatus(view.state) === null
  ) {
    answer.askedAgain = true;
    startCompletion(view);
  } else {
    emptyAnswers.delete(view);
  }
}

function getCompletions(
  plugin: LSPPlugin,
  pos: number,
  context: lsp.CompletionContext,
  abort?: CompletionContext,
): Promise<lsp.CompletionList | lsp.CompletionItem[] | null> {
  if (plugin.client.hasCapability("completionProvider") === false)
    return Promise.resolve(null);
  plugin.client.sync();
  let params: lsp.CompletionParams = {
    position: plugin.toPosition(pos),
    textDocument: { uri: plugin.uri },
    context,
  };
  const cancellationToken = Symbol();
  if (abort)
    abort.addEventListener("abort", () =>
      plugin.client.cancelRequest(cancellationToken),
    );
  return plugin.client.request<
    lsp.CompletionParams,
    lsp.CompletionItem[] | lsp.CompletionList | null,
    typeof lsp.CompletionRequest.method
  >("textDocument/completion", params);
}

export const serverCompletionSource: CompletionSource = (context) => {
  const plugin = context.view && LSPPlugin.get(context.view);
  if (!plugin) return null;
  const triggerCharacters =
    plugin.client.serverCapabilities?.completionProvider?.triggerCharacters;
  const { state, pos, view } = context;
  const earlier = view && emptyAnswers.get(view);
  const isSecond = !!earlier?.askedAgain && isAt(earlier, state);
  const explicit = context.explicit && !isSecond;
  const serverContext = getServerCompletionContext(triggerCharacters, {
    state,
    pos,
    explicit,
  });
  if (!serverContext) {
    return null;
  }
  const validFor = getValidFor(triggerCharacters);
  const active = context.matchBefore(validFor);
  if (view) {
    emptyAnswers.delete(view);
  }
  const afterTrigger = !!triggerCharacters?.includes(
    state.sliceDoc(pos - 1, pos),
  );
  const requested =
    !!view && isRequestedList(view, state.doc, explicit, afterTrigger);
  const answered =
    explicit && view ? trackExplicitRequest(view, pos) : () => {};
  return getCompletions(plugin, pos, serverContext, context).then(
    (result) => {
      answered();
      if (!result) return null;
      const items = Array.isArray(result) ? result : result.items;
      const itemDefaults = Array.isArray(result) ? {} : result.itemDefaults;
      const isIncomplete = !Array.isArray(result) && result.isIncomplete;
      items.sort((a, b) => {
        if (a.sortText != null && b.sortText != null) {
          const aSortText = a.sortText;
          const bSortText = b.sortText;
          if (aSortText < bSortText) {
            return -1;
          }
          if (aSortText > bSortText) {
            return 1;
          }
        }
        return 0;
      });
      if (items.length === 0) {
        const empty = { doc: state.doc, pos, askedAgain: false };
        if (isIncomplete && view && !context.explicit && !context.aborted && isAt(empty, view.state)) {
          emptyAnswers.set(view, empty);
        }
        return null;
      }
      const ranges = items.map((item) =>
        getEditRange(item, itemDefaults, state.doc, pos),
      );
      const first = ranges.find((r) => r != null);
      const range = { from: first?.from ?? active?.from ?? pos, to: pos };
      const options = items.map((item, index) =>
        serverCompletionOption(item, index, itemDefaults, validFor, plugin, {
          result: range,
          item: ranges[index] ?? range,
          before: additionalChanges(item, state.doc),
          requested,
        }),
      );
      const floor = Math.max(
        range.from,
        ...ranges.map((r) => r?.from ?? range.from),
      );
      const listResult = (end: number): CompletionResult => ({
        from: range.from,
        ...(isIncomplete
          ? {}
          : { validFor: keepsWord(state.sliceDoc(range.from, pos), triggerCharacters) }),
        options,
        commitCharacters: itemDefaults?.commitCharacters,
        map: (current, changes) =>
          keepsRanges(floor, end, changes)
            ? {
                ...listResult(changes.mapPos(end, 1)),
                from: changes.mapPos(current.from),
              }
            : null,
      });
      return listResult(pos);
    },
    (err): null => {
      if (
        "code" in err &&
        (err as lsp.ResponseError).code == -32800
      )
        return null;
      throw err;
    },
  );
};

interface OffsetRange {
  from: number;
  to: number;
}

interface CompletionRequestRange {
  result: OffsetRange;
  item: OffsetRange;
  before?: ChangeSpec[];
  requested?: boolean;
}

const additionalChanges = (
  item: lsp.CompletionItem,
  doc: Text,
): ChangeSpec[] | undefined =>
  item.additionalTextEdits?.map(({ range, newText }) => ({
    from: convertFromPosition(doc, range.start),
    to: convertFromPosition(doc, range.end),
    insert: newText,
  }));

function keepsRanges(floor: number, end: number, changes: ChangeDesc) {
  let kept = true;
  changes.iterChangedRanges((fromA, toA) => {
    if (toA !== end || fromA < floor) {
      kept = false;
    }
  });
  return kept;
}

function getEditRange(
  item: lsp.CompletionItem,
  itemDefaults: lsp.CompletionList["itemDefaults"],
  doc: Text,
  pos: number,
): OffsetRange | null {
  const edit = item.textEdit ?? itemDefaults?.editRange;
  if (!edit) {
    return null;
  }
  const range: lsp.Range =
    "range" in edit ? edit.range : "replace" in edit ? edit.replace : edit;
  if (range.start.line !== range.end.line) {
    return null;
  }
  const from = convertFromPosition(doc, range.start);
  const to = convertFromPosition(doc, range.end);
  return from <= pos && pos <= to ? { from, to } : null;
}

function keepsWord(typed: string, triggerCharacters: string[] | undefined) {
  const triggers = new Set(triggerCharacters ?? []);
  return (_text: string, from: number, _to: number, state: EditorState) => {
    const now = state.sliceDoc(from, state.selection.main.head);
    const change = now.startsWith(typed)
      ? now.slice(typed.length)
      : typed.startsWith(now)
        ? typed.slice(now.length)
        : null;
    return change != null && ![...change].some((c) => triggers.has(c));
  };
}

export function serverCompletionOption(
  item: lsp.CompletionItem,
  index: number,
  itemDefaults: lsp.CompletionList["itemDefaults"],
  validFor: RegExp,
  plugin?: LSPPlugin,
  request?: CompletionRequestRange,
): Completion {
  const insertTextFormat =
    item.insertTextFormat ?? itemDefaults?.insertTextFormat;
  const commitCharacters =
    item.commitCharacters ?? itemDefaults?.commitCharacters;
  const applyText = item.textEdit?.newText || item.insertText || item.label;
  let option: Completion & {
    command?: {
      title: string;
      command: string;
    };
  } = {
    label: item.filterText || item.label,
    ...(item.filterText ? { displayLabel: item.label } : {}),
    detail: item.labelDetails?.description,
    type: item.kind && kindToType[item.kind],
    boost: -index,
    commitCharacters,
    command: item.command,
  };
  if (plugin && item.documentation) {
    const html = plugin.docToHTML(item.documentation);
    option.info = () => renderDocInfo(html, item.detail);
    registerCompletionDocs(option, () => Promise.resolve(html));
  } else if (plugin && item.data && canResolveCompletions(plugin)) {
    let resolving: Promise<string | null> | undefined;
    const docs = () =>
      (resolving ??= resolveCompletionItem(plugin, item).then((resolved) => {
        if (!resolved?.documentation) {
          resolving = undefined;
          return null;
        }
        return plugin.docToHTML(resolved.documentation);
      }));
    registerCompletionDocs(option, docs);
    option.info = () => {
      const elt = renderDocInfo("", item.detail);
      docs().then((html) => {
        if (html) {
          elt.insertAdjacentHTML("beforeend", html);
          plugin.view.requestMeasure();
        }
      });
      return elt;
    };
  } else if (item.detail) {
    option.info = () => renderDocInfo("", item.detail);
  }
  const isSnippet =
    insertTextFormat === (2 satisfies typeof lsp.InsertTextFormat.Snippet);
  const edit: CompletionEdit = (view, completion, listFrom, listTo) => {
    const from =
      listFrom + (request ? request.item.from - request.result.from : 0);
    const to = listTo + (request ? request.item.to - request.result.to : 0);
    if (isSnippet) {
      snippet(snippetTemplate(applyText))(
        view as EditorView,
        completion,
        from,
        to,
      );
    } else {
      view.dispatch({
        ...insertCompletionText(view.state, applyText, from, to),
        annotations: pickedCompletion.of(completion),
      });
    }
  };
  option.apply = (
    view: EditorView,
    completion: Completion,
    from: number,
    to: number,
  ) => {
    if (request?.before) {
      const spec = recordedEdit(view.state, (recorder) => edit(recorder, completion, from, to));
      if (spec) {
        view.dispatch(
          {
            changes: spec.changes,
            selection: spec.selection,
            effects: spec.effects,
            scrollIntoView: true,
            userEvent: "input.complete",
            annotations: pickedCompletion.of(completion),
          },
          { changes: request.before },
        );
      }
    } else {
      edit(view, completion, from, to);
    }
    if (item.command?.command === "editor.action.triggerSuggest") {
      openLists.set(view, { doc: view.state.doc, requested: false });
      startCompletion(view);
    }
  };
  previewableCompletions.set(option, {
    validFor,
    edit,
    request,
    plainText: isSnippet || request?.before ? undefined : applyText,
  });
  return option;
}

type EditedView = Pick<EditorView, "state" | "dispatch">;

type CompletionEdit = (
  view: EditedView,
  completion: Completion,
  from: number,
  to: number,
) => void;

const recordedEdit = (
  state: EditorState,
  edit: (recorder: EditedView) => void,
): TransactionSpec | undefined => {
  let recorded: TransactionSpec | undefined;
  const unapplied = {};
  const recordingState = new Proxy(state, {
    get(target, property) {
      if (property === "update") {
        return (...specs: TransactionSpec[]) => {
          recorded ??= specs[0];
          return unapplied;
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  edit({
    state: recordingState,
    dispatch: (...specs: (Transaction | TransactionSpec)[]) => {
      const spec = specs[0];
      if (spec !== unapplied && !(spec instanceof Transaction)) {
        recorded ??= spec;
      }
    },
  } as EditedView);
  return recorded;
};

const previewableCompletions = new WeakMap<
  Completion,
  {
    validFor: RegExp;
    edit: CompletionEdit;
    request?: CompletionRequestRange;
    plainText?: string;
  }
>();

function isAlreadyTyped(state: EditorState) {
  const highlighted = selectedCompletion(state);
  const { request, plainText } =
    (highlighted && previewableCompletions.get(highlighted)) || {};
  return (
    !!request &&
    !request.requested &&
    state.sliceDoc(request.item.from, state.selection.main.head) === plainText
  );
}

export const chooseCompletion: Command = (view) =>
  !isAlreadyTyped(view.state) && acceptCompletion(view);

export function completionChanges(
  state: EditorState,
  completion: Completion,
): ChangeSet | null {
  const previewable = previewableCompletions.get(completion);
  if (!previewable) {
    return null;
  }
  const { request } = previewable;
  const head = state.selection.main.head;
  const from = request
    ? request.result.from
    : (new CompletionContext(state, head, false).matchBefore(
        previewable.validFor,
      )?.from ?? head);
  const to = head;
  const changes = recordedEdit(state, (recorder) => previewable.edit(recorder, completion, from, to))?.changes;
  if (!changes) {
    return null;
  }
  const inserted = changes instanceof ChangeSet ? changes : state.changes(changes);
  if (!request?.before) {
    return inserted;
  }
  const before = state.changes(request.before);
  return before.compose(inserted.map(before));
}

export interface CompletionPreviewEvent {
  state: "focus" | "close";
  session: number;
  changes?: ChangeSet | null;
  accepted?: Transaction;
}

export function completionPreview(
  listener: (event: CompletionPreviewEvent, state: EditorState) => void,
): Extension {
  let session = 0;
  return ViewPlugin.fromClass(
    class {
      open = false;
      highlighted: Completion | null = null;
      constructor(readonly view: EditorView) {}
      update(update: ViewUpdate) {
        if (completionStatus(update.state) == null) {
          if (this.open) {
            this.open = false;
            this.highlighted = null;
            listener(
              {
                state: "close",
                session,
                accepted: update.transactions.find(
                  (tr) => tr.annotation(pickedCompletion) != null,
                ),
              },
              update.state,
            );
          }
          return;
        }
        if (!this.open) {
          this.open = true;
          this.highlighted = null;
          session++;
        }
        const highlighted = selectedCompletion(update.state);
        if (
          !highlighted ||
          (highlighted === this.highlighted && !update.docChanged)
        ) {
          return;
        }
        this.highlighted = highlighted;
        listener(
          {
            state: "focus",
            session,
            changes: completionChanges(update.state, highlighted),
          },
          update.state,
        );
      }
      destroy() {
        if (this.open) {
          this.open = false;
          this.highlighted = null;
          listener({ state: "close", session }, this.view.state);
        }
      }
    },
  );
}

function canResolveCompletions(plugin: LSPPlugin) {
  const provider = plugin.client.serverCapabilities?.completionProvider;
  return provider?.resolveProvider === true;
}

function resolveCompletionItem(
  plugin: LSPPlugin,
  item: lsp.CompletionItem,
): Promise<lsp.CompletionItem | null> {
  return plugin.client
    .request<
      lsp.CompletionItem,
      lsp.CompletionItem | null,
      typeof lsp.CompletionResolveRequest.method
    >("completionItem/resolve", item)
    .catch((): null => null);
}

function renderDocInfo(html: string, detail?: string) {
  const elt = document.createElement("div");
  elt.className = "cm-lsp-documentation cm-lsp-completion-documentation";
  elt.innerHTML = html;
  if (detail) {
    const line = document.createElement("div");
    line.className = "cm-lsp-completion-type";
    line.textContent = detail;
    elt.prepend(line);
  }
  return elt;
}

const kindToType: { [kind: number]: string } = {
  1: "text",
  2: "method",
  3: "function",
  4: "constructor",
  5: "field",
  6: "variable",
  7: "class",
  8: "interface",
  9: "module",
  10: "property",
  11: "unit",
  12: "value",
  13: "enum",
  14: "keyword",
  15: "snippet",
  16: "color",
  17: "file",
  18: "reference",
  19: "folder",
  20: "enumMember",
  21: "constant",
  22: "struct",
  23: "event",
  24: "operator",
  25: "typeParameter",
};
