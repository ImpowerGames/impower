import { history, undo } from "@codemirror/commands";
import { type Diagnostic, setDiagnostics } from "@codemirror/lint";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import {
  diagnosticFixHandler,
  isCommandAction,
  type LSPPlugin,
} from "@impower/codemirror-vscode-lsp-client/src";
import { convertFromDiagnosticDataToActions } from "@impower/codemirror-vscode-lsp-client/src/diagnostics";
import { act } from "preact/test-utils";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  breakpoints,
  setBreakpointStates,
} from "../src/cm-breakpoints/breakpoints";
import {
  choiceMarkers,
  setChoiceMarkers,
} from "../src/cm-choice-markers/choiceMarkers";
import {
  NO_QUICK_FIXES,
  QUICK_FIXES_LABEL,
  quickFixes,
} from "../src/cm-quick-fixes/quickFixes";
import {
  applyEditorFix,
  editorFixes,
} from "../src/modules/script-editor/utils/extensions/editorFixes";
import { scriptEditorShortcuts } from "../src/modules/script-editor/utils/extensions/scriptEditorShortcuts";
import { scriptMode } from "../src/modules/script-editor/utils/extensions/scriptMode";
import { touchInputHandler } from "../src/modules/script-editor/utils/extensions/touchInputHandler";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: () => null }) as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
}

const URI = "file:///p/main.sd";

const SCRIPT = [
  "define hero as character with",
  '  nickname = "Al"',
  '  colr = "red"',
  "end",
  "",
].join("\n");

const NICKNAME = SCRIPT.indexOf("nickname");
const COLR = SCRIPT.indexOf("colr");

const plugin = {
  uri: URI,
  client: { workspace: { getFile: () => ({ version: 1 }) } },
} as unknown as LSPPlugin;

const problem = (
  from: number,
  name: string,
  data: unknown,
): Diagnostic => {
  const { number, from: start } = EditorState.create({ doc: SCRIPT }).doc.lineAt(from);
  const line = number - 1;
  const range = {
    start: { line, character: from - start },
    end: { line, character: from - start + name.length },
  };
  return {
    from,
    to: from + name.length,
    severity: "warning",
    message: "worded any way at all",
    actions: convertFromDiagnosticDataToActions(plugin, range, data),
  };
};

const insertion = (name: string, from: number, to: number, insert: string) => ({
  name,
  done: name,
  changes: [{ from, to, insert }],
});

const DECLARE = "Write `declare nickname`";
const COLOR = "Use color instead";
const COLOUR = "Use colour instead";

const problems = () => [
  problem(NICKNAME, "nickname", [
    insertion(DECLARE, NICKNAME, NICKNAME, "declare "),
  ]),
  problem(COLR, "colr", [
    insertion(COLOR, COLR, COLR + 4, "color"),
    insertion(COLOUR, COLR, COLR + 4, "colour"),
  ]),
];

let view: EditorView | undefined;

beforeAll(() => {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes("min-width"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList;
});

afterEach(async () => {
  await act(async () => view?.destroy());
  view = undefined;
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

const settle = () =>
  act(async () => {
    for (let frame = 0; frame < 3; frame += 1) {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => setTimeout(resolve)),
      );
    }
  });

const mount = async (
  caret: number,
  extensions: Extension = [],
  diagnostics = problems(),
) => {
  const v = new EditorView({
    state: EditorState.create({
      doc: SCRIPT,
      selection: { anchor: caret },
      extensions: [
        history(),
        editorFixes(),
        breakpoints(),
        quickFixes(),
        scriptEditorShortcuts(),
        diagnosticFixHandler.of(({ uri, version, range, action }) => {
          if (!isCommandAction(action)) {
            applyEditorFix(
              v,
              { uri, version, range, changes: action.changes },
              action.name,
              true,
            );
          }
        }),
        extensions,
      ],
    }),
    parent: document.body.appendChild(document.createElement("div")),
  });
  view = v;
  v.dispatch(setDiagnostics(v.state, diagnostics));
  v.focus();
  await settle();
  return v;
};

const pressQuickFix = async (v: EditorView) => {
  const event = new KeyboardEvent("keydown", {
    key: ".",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(async () => {
    v.contentDOM.dispatchEvent(event);
  });
  await settle();
  return event;
};

const marker = (v: EditorView) =>
  v.dom.querySelector<HTMLElement>(".cm-quick-fix-marker");

const pressMarker = async (v: EditorView) => {
  await act(async () => marker(v)!.click());
  await settle();
};

const menu = () => document.querySelector<HTMLElement>('[role="menu"]');

const menuClosed = () => vi.waitFor(() => expect(menu()).toBeNull());

const items = () => [
  ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
];

const offered = () => items().map((item) => item.textContent);

const choose = async (name: string) => {
  await act(async () =>
    items()
      .find((item) => item.textContent === name)!
      .click(),
  );
  await settle();
};

const place = async (v: EditorView, caret: number) => {
  v.dispatch({ selection: { anchor: caret } });
  await settle();
};

const notice = (v: EditorView) =>
  v.dom.querySelector(".cm-quick-fix-notice")?.textContent;

describe("quick fixes at the caret", () => {
  it("lists the caret's fixes on Ctrl+., the first one focused, and applies the chosen one as one undo", async () => {
    const v = await mount(COLR + 2);
    expect((await pressQuickFix(v)).defaultPrevented).toBe(true);
    expect(offered()).toEqual([COLOR, COLOUR]);
    expect(document.activeElement).toBe(items()[0]);
    await choose(COLOUR);
    await menuClosed();
    expect(v.state.doc.toString()).toBe(SCRIPT.replace("colr", "colour"));
    await vi.waitFor(() => expect(v.hasFocus).toBe(true));
    expect(undo(v)).toBe(true);
    expect(v.state.doc.toString()).toBe(SCRIPT);
    expect(undo(v)).toBe(false);
  });

  it("marks the caret's line while its problem has fixes, and a press lists and applies them", async () => {
    const v = await mount(NICKNAME);
    expect(marker(v)?.getAttribute("aria-label")).toBe(
      `${QUICK_FIXES_LABEL} for line 2`,
    );
    await pressMarker(v);
    expect(offered()).toEqual([DECLARE]);
    await choose(DECLARE);
    await menuClosed();
    expect(v.state.doc.toString()).toBe(
      SCRIPT.replace("nickname", "declare nickname"),
    );
    expect(undo(v)).toBe(true);
    expect(v.state.doc.toString()).toBe(SCRIPT);
  });

  it("moves the mark with the caret and drops it away from a problem or with its diagnostic", async () => {
    const v = await mount(NICKNAME);
    await place(v, COLR + 4);
    expect(marker(v)?.getAttribute("aria-label")).toBe(
      `${QUICK_FIXES_LABEL} for line 3`,
    );
    await place(v, 0);
    expect(marker(v)).toBeNull();
    await place(v, COLR);
    expect(marker(v)).not.toBeNull();
    v.dispatch(setDiagnostics(v.state, []));
    await settle();
    expect(marker(v)).toBeNull();
  });

  it("offers the nearest fixes on the caret's line, unmarked, when the caret touches a problem without any", async () => {
    const red = SCRIPT.indexOf('"red"');
    const v = await mount(red + 2, [], [...problems(), problem(red, '"red"', [])]);
    expect(marker(v)).toBeNull();
    await pressQuickFix(v);
    expect(offered()).toEqual([COLOR, COLOUR]);
  });

  it("offers the nearest fixes on the caret's line when the caret touches no problem", async () => {
    const v = await mount(SCRIPT.indexOf('"red"') + 2);
    expect(marker(v)).toBeNull();
    await pressQuickFix(v);
    expect(offered()).toEqual([COLOR, COLOUR]);
  });

  it("says there are none, until the caret moves", async () => {
    const v = await mount(0);
    expect((await pressQuickFix(v)).defaultPrevented).toBe(true);
    expect(menu()).toBeNull();
    expect(notice(v)).toBe(NO_QUICK_FIXES);
    await place(v, 1);
    expect(notice(v)).toBeUndefined();
  });

  it("puts the notice away on Escape", async () => {
    const v = await mount(0);
    await pressQuickFix(v);
    expect(notice(v)).toBe(NO_QUICK_FIXES);
    v.contentDOM.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await settle();
    expect(notice(v)).toBeUndefined();
  });

  it("opens the list at the caret when the fixes of a selection start on another line", async () => {
    const v = await mount(0);
    v.dispatch({ selection: { anchor: COLR + 2, head: 2 } });
    const asked = vi.spyOn(v, "coordsAtPos");
    await pressQuickFix(v);
    expect(offered()).toEqual([DECLARE, COLOR, COLOUR]);
    const placed = asked.mock.calls.map(([pos]) => pos);
    expect(placed).toContain(2);
    expect(placed).not.toContain(NICKNAME);
  });

  it("neither marks nor lists a problem without fixes", async () => {
    const v = await mount(NICKNAME, [], [problem(NICKNAME, "nickname", [])]);
    expect(marker(v)).toBeNull();
    await pressQuickFix(v);
    expect(notice(v)).toBe(NO_QUICK_FIXES);
  });

  it("changes nothing on Escape and gives the editor its focus back", async () => {
    const v = await mount(COLR);
    await pressQuickFix(v);
    await act(async () => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await menuClosed();
    await vi.waitFor(() => expect(v.hasFocus).toBe(true));
    expect(v.state.doc.toString()).toBe(SCRIPT);
  });

  it("closes the list when the script changes under it or its problems offer other fixes", async () => {
    const v = await mount(COLR);
    await pressQuickFix(v);
    v.dispatch(setDiagnostics(v.state, problems()));
    await settle();
    expect(offered()).toEqual([COLOR, COLOUR]);
    v.dispatch(setDiagnostics(v.state, problems().slice(0, 1)));
    await menuClosed();
    v.dispatch(setDiagnostics(v.state, problems()));
    await pressQuickFix(v);
    expect(menu()).not.toBeNull();
    v.dispatch({ changes: { from: 0, insert: "x" } });
    await menuClosed();
  });

  it("leaves the gutter to a breakpoint on the same line and still lists on Ctrl+.", async () => {
    const v = await mount(COLR);
    setBreakpointStates(v, [{ line: 3, verified: true }]);
    await settle();
    expect(marker(v)).toBeNull();
    await pressQuickFix(v);
    expect(offered()).toEqual([COLOR, COLOUR]);
  });

  it("brings a caret scrolled out of sight back before it answers, and scrolls no other", async () => {
    const centred: unknown[] = [];
    const v = await mount(
      COLR,
      EditorView.updateListener.of(({ transactions }) => {
        for (const { value } of transactions.flatMap((tr) => tr.effects)) {
          const scroll = value as { y?: string; range?: { head: number } } | null;
          if (scroll?.y === "center") {
            centred.push(scroll.range?.head);
          }
        }
      }),
    );
    const caret = vi.spyOn(v, "coordsAtPos");
    caret.mockReturnValue({ left: 0, right: 0, top: 0, bottom: 0 });
    await pressQuickFix(v);
    expect(centred).toEqual([]);
    v.dispatch({ selection: { anchor: 0 } });
    await menuClosed();
    caret.mockReturnValue({ left: 0, right: 0, top: 9000, bottom: 9010 });
    await pressQuickFix(v);
    expect(notice(v)).toBe(NO_QUICK_FIXES);
    expect(centred).toEqual([0]);
  });

  it("leaves the gutter to a choice marker on the same line", async () => {
    const v = await mount(COLR, choiceMarkers());
    const taken = (line: number) => ({
      line,
      icon: "auto" as const,
      title: "Choice",
      text: "The preview chose this option.",
      options: [],
      unpin: false,
    });
    expect(marker(v)).not.toBeNull();
    setChoiceMarkers(v, [taken(3)]);
    await settle();
    expect(v.dom.querySelector(".cm-choice-marker")).not.toBeNull();
    expect(marker(v)).toBeNull();
    setChoiceMarkers(v, [taken(2)]);
    await settle();
    expect(marker(v)).not.toBeNull();
  });

  it("takes a tap on the mark from the touch selection, and lists on a surface that keeps a phone editing", async () => {
    const v = await mount(COLR + 2, [scriptMode("editing"), touchInputHandler()]);
    for (const type of ["touchstart", "touchend"]) {
      const touch = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(touch, "touches", {
        value: type === "touchend" ? [] : [{ clientX: 1, clientY: 1 }],
      });
      marker(v)!.dispatchEvent(touch);
      expect(touch.defaultPrevented, type).toBe(false);
    }
    expect(v.state.selection.main.head).toBe(COLR + 2);
    await pressMarker(v);
    expect(menu()!.matches("[data-action-sheet]")).toBe(true);
  });

  it("offers fixes while a phone's script is in reading mode, and none in a script that cannot change", async () => {
    const reading = await mount(COLR, [
      EditorState.readOnly.of(true),
      scriptMode("reading"),
    ]);
    expect(marker(reading)).not.toBeNull();
    await pressMarker(reading);
    await choose(COLOR);
    await menuClosed();
    expect(reading.state.doc.toString()).toBe(SCRIPT.replace("colr", "color"));
    await act(async () => reading.destroy());
    const fixed = await mount(COLR, EditorState.readOnly.of(true));
    expect(marker(fixed)).toBeNull();
    await pressQuickFix(fixed);
    expect(notice(fixed)).toBe(NO_QUICK_FIXES);
  });
});
