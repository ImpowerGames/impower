import {
  type Action,
  forEachDiagnostic,
  setDiagnosticsEffect,
} from "@codemirror/lint";
import {
  type EditorState,
  StateEffect,
  StateField,
  type Transaction,
} from "@codemirror/state";
import {
  type Command,
  EditorView,
  layer,
  type LayerMarker,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { coarsePointer } from "@impower/codemirror-vscode-lsp-client/src";
import {
  DropdownContent,
  DropdownItem,
  DropdownRoot,
  DropdownTrigger,
} from "@impower/impower-ui/dropdown";
import { iconMasks } from "@impower/impower-ui/icon-masks";
import { h, render } from "preact";
import {
  claimsChanged,
  createGutterButton,
  type GutterButtonMark,
  gutterButtons,
  linesClaimedBefore,
  MARK_COLUMN_RANK,
  markColumnTargetLeft,
  mountMarkLayer,
  updateGutterButton,
} from "../cm-gutter-button/gutterButton";
import { isCaretOnScreen } from "../modules/script-editor/utils/caretOnScreen";
import { scriptModeField } from "../modules/script-editor/utils/extensions/scriptMode";

export const QUICK_FIXES_LABEL = "Quick fixes";

export const NO_QUICK_FIXES = "No quick fixes available";

interface PlacedFix {
  action: Action;
  from: number;
  to: number;
}

const takesFixes = (state: EditorState) =>
  !state.readOnly || state.field(scriptModeField, false) === "reading";

const caretFixes = (state: EditorState): PlacedFix[] => {
  const fixes: PlacedFix[] = [];
  if (!takesFixes(state)) {
    return fixes;
  }
  const caret = state.selection.main;
  forEachDiagnostic(state, ({ actions = [] }, from, to) => {
    if (from <= caret.to && caret.from <= to) {
      fixes.push(...actions.map((action) => ({ action, from, to })));
    }
  });
  return fixes;
};

const nearestFixesOnLine = (state: EditorState): PlacedFix[] => {
  let nearest: PlacedFix[] = [];
  if (!takesFixes(state)) {
    return nearest;
  }
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  let least = Infinity;
  forEachDiagnostic(state, ({ actions = [] }, from, to) => {
    const distance = head < from ? from - head : head - to;
    if (
      actions.length &&
      from <= line.to &&
      to >= line.from &&
      distance < least
    ) {
      least = distance;
      nearest = actions.map((action) => ({ action, from, to }));
    }
  });
  return nearest;
};

const quickFixesAt = (state: EditorState): PlacedFix[] => {
  const fixes = caretFixes(state);
  return fixes.length ? fixes : nearestFixesOnLine(state);
};

const listedAt = (state: EditorState, [fix]: readonly PlacedFix[]): number => {
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head);
  return fix && fix.from >= line.from && fix.from <= line.to ? fix.from : head;
};

const revealCaret = (view: EditorView) => {
  if (!isCaretOnScreen(view)) {
    const { head } = view.state.selection.main;
    view.dispatch({
      effects: EditorView.scrollIntoView(head, { y: "center" }),
    });
    view.coordsAtPos(head);
  }
};

const sameNames = (a: readonly PlacedFix[], b: readonly PlacedFix[]) =>
  a.length === b.length &&
  a.every(({ action }, index) => action.name === b[index]!.action.name);

type Shown = readonly PlacedFix[] | "none";

const showEffect = StateEffect.define<Shown | null>();

const changesDiagnostics = (tr: Transaction) =>
  tr.effects.some((effect) => effect.is(setDiagnosticsEffect));

const noFixesTooltip = (pos: number): Tooltip => ({
  pos,
  above: true,
  create: () => {
    const dom = document.createElement("div");
    dom.className = "cm-quick-fix-notice";
    dom.textContent = NO_QUICK_FIXES;
    return { dom };
  },
});

const shownField = StateField.define<Shown | null>({
  create: () => null,
  update(shown, tr) {
    for (const effect of tr.effects) {
      if (effect.is(showEffect)) {
        return effect.value;
      }
    }
    if (!shown || tr.docChanged || tr.selection) {
      return null;
    }
    if (!changesDiagnostics(tr)) {
      return shown;
    }
    const fixes = quickFixesAt(tr.state);
    return shown !== "none" && sameNames(shown, fixes) ? fixes : null;
  },
  provide: (field) =>
    showTooltip.compute([field], (state) =>
      state.field(field) === "none"
        ? noFixesTooltip(state.selection.main.head)
        : null,
    ),
});

const openFixes = (state: EditorState): readonly PlacedFix[] | null => {
  const shown = state.field(shownField, false);
  return shown && shown !== "none" ? shown : null;
};

export const showQuickFixes: Command = (view) => {
  const fixes = quickFixesAt(view.state);
  revealCaret(view);
  view.dispatch({
    effects: fixes.length
      ? showEffect.of(fixes)
      : [
          showEffect.of("none"),
          EditorView.announce.of(view.state.phrase(NO_QUICK_FIXES)),
        ],
  });
  return true;
};

const quickFixMenu = ViewPlugin.fromClass(
  class {
    host: HTMLElement | null = null;
    fixes: readonly PlacedFix[] = [];
    opener: Element | null = null;
    chosen: PlacedFix | null = null;

    constructor(readonly view: EditorView) {}

    update(update: ViewUpdate) {
      const before = openFixes(update.startState);
      const after = openFixes(update.state);
      if (before === after) {
        return;
      }
      if (after) {
        this.fixes = after;
        if (!before) {
          this.opener = document.activeElement;
          this.chosen = null;
        }
        this.place();
      } else {
        this.draw(false);
      }
    }

    place() {
      this.view.requestMeasure({
        key: this,
        read: (view) => view.coordsAtPos(listedAt(view.state, this.fixes)),
        write: (at) => {
          if (!openFixes(this.view.state)) {
            return;
          }
          this.host ??= document.body.appendChild(
            document.createElement("div"),
          );
          Object.assign(this.host.style, {
            position: "fixed",
            left: `${at?.left ?? 0}px`,
            top: `${at?.top ?? 0}px`,
            height: `${at ? at.bottom - at.top : 0}px`,
            width: "0",
            overflow: "hidden",
          });
          this.draw(true);
        },
      });
    }

    draw(open: boolean) {
      if (!this.host) {
        return;
      }
      render(
        h(
          DropdownRoot,
          { open, onOpenChange: (next) => !next && this.close() },
          h(
            DropdownTrigger,
            { asChild: true },
            h(
              "span",
              { style: { display: "block", height: "100%" } },
              QUICK_FIXES_LABEL,
            ),
          ),
          h(
            DropdownContent,
            {
              align: "start",
              side: "bottom",
              opensAt: "top",
              "aria-label": QUICK_FIXES_LABEL,
              "data-action-sheet": "",
              onCloseAutoFocus: this.returnFocus,
            },
            this.fixes.map((fix, index) =>
              h(
                DropdownItem,
                {
                  key: index,
                  onSelect: () => {
                    this.chosen = fix;
                  },
                },
                fix.action.name,
              ),
            ),
          ),
        ),
        this.host,
      );
    }

    close() {
      if (!openFixes(this.view.state)) {
        return;
      }
      this.view.dispatch({ effects: showEffect.of(null) });
      const { chosen } = this;
      chosen?.action.apply(this.view, chosen.from, chosen.to);
    }

    returnFocus = (event: Event) => {
      event.preventDefault();
      if (this.chosen || this.opener === this.view.contentDOM) {
        this.view.focus();
      } else if (this.opener instanceof HTMLElement) {
        this.opener.focus({ preventScroll: true });
      }
      if (!openFixes(this.view.state)) {
        this.unmount();
      }
    };

    unmount() {
      if (this.host) {
        render(null, this.host);
        this.host.remove();
        this.host = null;
      }
    }

    destroy() {
      this.unmount();
    }
  },
);

const lightbulb = (line: number): GutterButtonMark => ({
  icon: iconMasks["lightbulb"],
  color: "var(--editor-problem-warning)",
  label: `${QUICK_FIXES_LABEL} for line ${line}`,
  className: "cm-quick-fix-marker",
});

class LightbulbElement implements LayerMarker {
  constructor(
    readonly line: number,
    readonly open: boolean,
    readonly left: number,
    readonly top: number,
  ) {}

  draw() {
    const el = createGutterButton(lightbulb(this.line));
    el.setAttribute("aria-haspopup", "menu");
    this.adjust(el);
    return el;
  }

  update(el: HTMLElement) {
    this.adjust(el);
    return true;
  }

  adjust(el: HTMLElement) {
    updateGutterButton(el, lightbulb(this.line));
    el.setAttribute("aria-expanded", String(this.open));
    el.style.left = `${this.left}px`;
    el.style.top = `${this.top}px`;
  }

  eq(other: LightbulbElement) {
    return (
      this.line === other.line &&
      this.open === other.open &&
      this.left === other.left &&
      this.top === other.top
    );
  }
}

const lightbulbElements = (view: EditorView): LightbulbElement[] => {
  const { state } = view;
  const { head } = state.selection.main;
  const line = state.doc.lineAt(head).number;
  if (
    head < view.viewport.from ||
    head > view.viewport.to ||
    !caretFixes(state).length ||
    linesClaimedBefore(state, MARK_COLUMN_RANK.lightbulb).has(line)
  ) {
    return [];
  }
  const scroller = view.scrollDOM;
  const offsetTop =
    (view.documentTop - scroller.getBoundingClientRect().top) / view.scaleY +
    scroller.scrollTop;
  const block = view.lineBlockAt(head);

  return [
    new LightbulbElement(
      line,
      !!openFixes(state),
      markColumnTargetLeft(view),
      offsetTop + block.top + block.height / 2,
    ),
  ];
};

const lightbulbLayer = layer({
  above: true,
  class: "cm-quick-fix-markers",
  mount: mountMarkLayer,
  markers: lightbulbElements,
  update: (update) =>
    update.docChanged ||
    update.selectionSet ||
    update.viewportChanged ||
    update.geometryChanged ||
    update.transactions.some(changesDiagnostics) ||
    takesFixes(update.startState) !== takesFixes(update.state) ||
    update.startState.facet(coarsePointer) !==
      update.state.facet(coarsePointer) ||
    openFixes(update.startState) !== openFixes(update.state) ||
    claimsChanged(update.startState, update.state, MARK_COLUMN_RANK.lightbulb),
});

const onLightbulb = (event: Event) =>
  event.target instanceof Element &&
  !!event.target.closest(".cm-quick-fix-marker");

const lightbulbPresses = ViewPlugin.define((view) => {
  const keepFocus = (event: MouseEvent) => {
    if (onLightbulb(event)) {
      event.preventDefault();
    }
  };
  const press = (event: MouseEvent) => {
    if (onLightbulb(event)) {
      event.preventDefault();
      showQuickFixes(view);
    }
  };
  view.scrollDOM.addEventListener("mousedown", keepFocus);
  view.scrollDOM.addEventListener("click", press);
  return {
    destroy() {
      view.scrollDOM.removeEventListener("mousedown", keepFocus);
      view.scrollDOM.removeEventListener("click", press);
    },
  };
});

const noticeEscape = EditorView.domEventHandlers({
  keydown(event, view) {
    if (event.key !== "Escape" || view.state.field(shownField) !== "none") {
      return false;
    }
    view.dispatch({ effects: showEffect.of(null) });
    return true;
  },
});

const quickFixesTheme = EditorView.baseTheme({
  ".cm-quick-fix-markers": {
    zIndex: "201",
    pointerEvents: "none",
  },
  ".cm-quick-fix-markers .cm-quick-fix-marker": {
    position: "absolute",
    transform: "translateY(-50%)",
    pointerEvents: "auto",
  },
  ".cm-quick-fix-notice": {
    padding: "6px 10px",
    font: "400 13px / 1.5 var(--font-ui, inherit)",
  },
});

export const quickFixes = () => [
  shownField,
  quickFixMenu,
  lightbulbLayer,
  lightbulbPresses,
  noticeEscape,
  quickFixesTheme,
  gutterButtons(),
];
