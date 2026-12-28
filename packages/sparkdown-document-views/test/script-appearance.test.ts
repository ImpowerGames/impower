import {
  autocompletion,
  closeCompletion,
  completionStatus,
  type CompletionContext,
} from "@codemirror/autocomplete";
import {
  ensureSyntaxTree,
  foldEffect,
  foldedRanges,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import { setDiagnostics } from "@codemirror/lint";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import {
  autoCloseBrackets,
  vscodeLanguage,
} from "@impower/codemirror-vscode-language/src";
import {
  documentHighlights,
  hoverPreviews,
  serverFolding,
} from "@impower/codemirror-vscode-lsp-client/src";
import CONFIG_DEFINITION from "@impower/sparkdown/language/sparkdown.language-config.json";
import { sparkdownGrammarFor } from "@impower/sparkdown/src/compiler/syntax";
import { getStyleTags, tags, type Tag } from "@lezer/highlight";
import { afterEach, describe, expect, it } from "vitest";
import {
  highlightLines,
  setHighlights,
} from "../src/cm-highlight-lines/highlightLines";
import {
  CURRENT_LINE_CLASS_NAME,
  getRouteLineRuns,
  lineBands,
  ROUTE_CLASS_NAME,
} from "../src/cm-line-bands/lineBands";
import { foldedField } from "../src/cm-folded/foldedField";
import { problemMarks } from "../src/cm-problem-marks/problemMarks";
import {
  scriptAppearance,
  setScriptAppearance,
} from "../src/cm-script-appearance/scriptAppearance";
import type { ScriptAppearance } from "../src/cm-script-appearance/scriptAppearanceOptions";
import { isExecutionGap } from "../src/modules/script-editor/constants/EDITOR_EXTENSIONS";
import EDITOR_HIGHLIGHTS from "../src/modules/script-editor/constants/EDITOR_HIGHLIGHTS";
import EDITOR_THEME from "../src/modules/script-editor/constants/EDITOR_THEME";
import {
  ALL_OFF_APPEARANCE,
  ALL_ON_APPEARANCE,
} from "./fixtures/scriptAppearance";

const SCRIPT = [
  "scene intro",
  "  MAYA:",
  "    Hello there.",
  "  Then /slowly/, *firmly* _now_.",
  "  // a quiet note",
  "  function go()",
  '    local s = "str"',
  "  end",
  "end",
  "layout main {",
  "  divider_line",
  "}",
].join("\n");

const language = vscodeLanguage({
  name: "sparkdown",
  grammar: sparkdownGrammarFor("file:///main.sd"),
  configs: { sparkdown: CONFIG_DEFINITION as never },
});

let view: EditorView | undefined;

const mount = (
  appearance: ScriptAppearance,
  doc = SCRIPT,
  extra: Extension[] = [],
) => {
  const parent = document.body.appendChild(document.createElement("div"));
  view = new EditorView({
    state: EditorState.create({
      doc,
      extensions: [
        language,
        lineNumbers(),
        syntaxHighlighting(EDITOR_HIGHLIGHTS),
        scriptAppearance(appearance),
        highlightLines({ isGap: isExecutionGap }),
        lineBands(),
        problemMarks(),
        ...extra,
        EditorView.theme(EDITOR_THEME, { dark: true }),
      ],
    }),
    parent,
  });
  ensureSyntaxTree(view.state, view.state.doc.length, 5000);
  view.dispatch({});
  return view;
};

const toggle = (
  from: ScriptAppearance,
  changes: Partial<ScriptAppearance>,
): ScriptAppearance => {
  const next = { ...from, ...changes };
  setScriptAppearance(view!, from, next);
  return next;
};

afterEach(() => {
  view?.destroy();
  view = undefined;
  document.body.innerHTML = "";
});

const textOffset = (text: string, nth = 0) => {
  let at = -1;
  for (let i = 0; i <= nth; i++) {
    at = SCRIPT.indexOf(text, at + 1);
  }
  expect(at, text).toBeGreaterThanOrEqual(0);
  return at;
};

const innermostAt = (pos: number): Element => {
  const { node, offset } = view!.domAtPos(pos + 1);
  const el =
    node.nodeType === Node.TEXT_NODE
      ? node.parentElement
      : ((node.childNodes[offset] as Element | undefined) ?? (node as Element));
  expect(el).toBeTruthy();
  return el!;
};

const styleAt = (text: string, property: string, nth = 0) =>
  getComputedStyle(innermostAt(textOffset(text, nth))).getPropertyValue(
    property,
  );

const nodeWithTag = (tag: Tag) => {
  let found: { from: number; to: number } | undefined;
  syntaxTree(view!.state).iterate({
    enter: (node) => {
      if (found) return false;
      if (getStyleTags(node)?.tags.includes(tag)) {
        found = { from: node.from, to: node.to };
        return false;
      }
      return undefined;
    },
  });
  expect(found).toBeTruthy();
  return found!;
};

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 50));

describe("speaker names and dialogue", () => {
  it("draw a speaker in --syntax-speaker and a quoted string in --syntax-string", () => {
    mount(ALL_OFF_APPEARANCE);
    expect(styleAt("MAYA", "color")).toBe("var(--syntax-speaker)");
    expect(styleAt("str", "color")).toBe("var(--syntax-string)");
  });

  it("draw dialogue in the untinted colour, and the dialogue colour under Tinted dialogue", () => {
    mount(ALL_OFF_APPEARANCE);
    expect(styleAt("Hello", "color")).toBe("var(--syntax-dialogue-untinted)");
    toggle(ALL_OFF_APPEARANCE, { tintedDialogue: true });
    expect(view!.dom.classList.contains("cm-tinted-dialogue")).toBe(true);
    expect(styleAt("Hello", "color")).toBe("var(--syntax-dialogue)");
    expect(styleAt("MAYA", "color")).toBe("var(--syntax-speaker)");
  });

  it("draw the text after the `]` of an option with a cue as dialogue, and leave its menu text and code", () => {
    const doc = [
      "scene intro",
      "  choose",
      "    * MAYA: Wait[ now] outside *with* {count} .. queue | friends | others .. today /* aside */ again // note",
      "    * MAYA: Read .. queue | aloud | along .. [it]",
      "    * Leave[] without .. queue | words | sound ..",
      "  end",
      "end",
    ].join("\n");
    mount({ ...ALL_OFF_APPEARANCE, tintedDialogue: true }, doc);
    const colorOf = (text: string) => getComputedStyle(innermostAt(doc.indexOf(text))).getPropertyValue("color");
    for (const text of ["outside", "with*", "friends", "others", "today", "again"]) {
      expect(colorOf(text), text).toBe("var(--syntax-dialogue)");
    }
    for (const text of ["Wait", "now", "count", "queue", "aside", "note", "aloud", "it]", "without", "words"]) {
      expect(colorOf(text), text).not.toBe("var(--syntax-dialogue)");
    }
  });

  it.each([
    ["a dialogue line", (text: string) => `  MAYA: ${text}`],
    ["a dialogue block", (text: string) => `  MAYA:\n    ${text}`],
    ["an option with a cue, after the ']'", (text: string) => `  choose\n    * MAYA: Wait[] ${text}\n  end`],
  ])("give the marks and comments in %s the colours they have on a story line", (_place, place) => {
    const marksIn = (line: string, text: string) => {
      const doc = `scene intro\n${line}\nend`;
      mount({ ...ALL_OFF_APPEARANCE, tintedDialogue: true }, doc);
      const from = doc.indexOf(text);
      const colors = ["..", ">>", "#", "/*", "aside", "//"]
        .filter((mark) => text.includes(mark))
        .map((mark) => [mark, getComputedStyle(innermostAt(from + text.indexOf(mark))).getPropertyValue("color")]);
      view?.destroy();
      view = undefined;
      return colors;
    };
    for (const text of ["now..", "now ..", "now.. # calm", "now // note", "now >>", "now *in /* aside */ here* .."]) {
      const story = marksIn(`  ${text}`, text);
      expect(story.length, text).toBeGreaterThan(0);
      expect(marksIn(place(text), text), text).toEqual(story);
    }
  });
});

describe("each appearance option toggles its rendering", () => {
  it("Bold declaration names bolds the declared names of a scene, a function and a layout", () => {
    mount(ALL_OFF_APPEARANCE);
    expect(view!.dom.querySelectorAll(".cm-role-declared")).toHaveLength(0);
    toggle(ALL_OFF_APPEARANCE, { boldDeclarationNames: true });
    const declared = [...view!.dom.querySelectorAll(".cm-role-declared")].map(
      (el) => el.textContent,
    );
    expect(declared).toEqual(["intro", "go", "main"]);
    expect(styleAt("intro", "font-weight")).toBe("bold");
  });

  it("Bold speaker names bolds the speaker", () => {
    mount(ALL_OFF_APPEARANCE);
    expect(styleAt("MAYA", "font-weight")).not.toBe("bold");
    toggle(ALL_OFF_APPEARANCE, { boldSpeakerNames: true });
    expect(styleAt("MAYA", "font-weight")).toBe("bold");
  });

  it("Bold container names bolds a component name", () => {
    mount(ALL_OFF_APPEARANCE);
    const container = nodeWithTag(tags.className);
    const weight = () =>
      getComputedStyle(innermostAt(container.from)).getPropertyValue(
        "font-weight",
      );
    expect(weight()).not.toBe("bold");
    toggle(ALL_OFF_APPEARANCE, { boldContainerNames: true });
    expect(weight()).toBe("bold");
  });

  it("Italic comments italicizes a comment", () => {
    mount(ALL_OFF_APPEARANCE);
    expect(styleAt("quiet", "font-style")).not.toBe("italic");
    toggle(ALL_OFF_APPEARANCE, { italicComments: true });
    expect(styleAt("quiet", "font-style")).toBe("italic");
  });

  it("Emphasize markup renders italic, bold and underline as the reader sees them", () => {
    mount(ALL_OFF_APPEARANCE);
    expect(styleAt("slowly", "font-style")).not.toBe("italic");
    expect(styleAt("firmly", "font-weight")).not.toBe("bold");
    expect(styleAt("now", "text-decoration")).not.toContain("underline");
    toggle(ALL_OFF_APPEARANCE, { emphasizeMarkup: true });
    expect(styleAt("slowly", "font-style")).toBe("italic");
    expect(styleAt("firmly", "font-weight")).toBe("bold");
    expect(styleAt("now", "text-decoration")).toContain("underline");
  });

  it("Line numbers shows and hides the numbers while keeping the gutter", () => {
    mount(ALL_OFF_APPEARANCE);
    const opacities = () =>
      [
        ...view!.dom.querySelectorAll(".cm-lineNumbers .cm-gutterElement"),
      ].map((el) => getComputedStyle(el).getPropertyValue("opacity"));
    expect(opacities().length).toBeGreaterThan(1);
    expect(new Set(opacities())).toEqual(new Set(["0"]));
    toggle(ALL_OFF_APPEARANCE, { lineNumbers: true });
    expect(view!.dom.classList.contains("cm-line-numbers")).toBe(true);
    expect(new Set(opacities().slice(1))).toEqual(new Set(["0.65"]));
    expect(view!.dom.querySelector(".cm-lineNumbers")).toBeTruthy();
  });

  it("Show indentation guides draws nothing, the caret's block, or every level", () => {
    const doc = ["scene a", "  if x", "    one", "    two", "  end", "end"].join(
      "\n",
    );
    mount(ALL_OFF_APPEARANCE, doc);
    view!.dispatch({ selection: { anchor: doc.indexOf("one") } });
    const guides = () =>
      [...view!.dom.querySelectorAll<HTMLElement>(".cm-indent-guides")].map(
        (el) => el.getAttribute("style") ?? "",
      );
    expect(guides()).toEqual([]);

    let appearance = toggle(ALL_OFF_APPEARANCE, { indentGuides: "block" });
    const block = guides();
    expect(block.length).toBeGreaterThan(0);
    for (const style of block) {
      expect(style).toContain("--indent-marker-active-bg-color");
      expect(style).not.toMatch(/--indent-marker-bg-color\)/);
    }

    appearance = toggle(appearance, { indentGuides: "all" });
    const all = guides();
    expect(all.some((s) => s.includes("--indent-marker-bg-color)"))).toBe(
      true,
    );
    expect(all.some((s) => s.includes("--indent-marker-active-bg-color"))).toBe(
      true,
    );
  });

  it("Highlight matching symbols, Hover previews and Auto-close brackets switch their facets", () => {
    mount(ALL_OFF_APPEARANCE);
    const facets = () => ({
      highlights: view!.state.facet(documentHighlights),
      hovers: view!.state.facet(hoverPreviews),
      close: view!.state.facet(autoCloseBrackets),
    });
    expect(facets()).toEqual({ highlights: false, hovers: false, close: false });
    toggle(ALL_OFF_APPEARANCE, {
      highlightMatchingSymbols: true,
      hoverPreviews: true,
      autoCloseBrackets: true,
    });
    expect(facets()).toEqual({ highlights: true, hovers: true, close: true });
  });

  it("Auto-close brackets closes a typed bracket only while turned on", () => {
    const type = (text: string) => {
      const { from, to } = view!.state.selection.main;
      const insert = () =>
        view!.state.update({
          changes: { from, to, insert: text },
          selection: { anchor: from + text.length },
        });
      const handled = view!.state
        .facet(EditorView.inputHandler)
        .some((handler) => handler(view!, from, to, text, insert));
      if (!handled) view!.dispatch(insert());
    };
    mount(ALL_OFF_APPEARANCE, "scene a\n  \nend");
    const at = view!.state.doc.line(2).to;
    view!.dispatch({ selection: { anchor: at } });
    type("(");
    expect(view!.state.doc.line(2).text).toBe("  (");

    toggle(ALL_OFF_APPEARANCE, { autoCloseBrackets: true });
    view!.dispatch({
      changes: { from: at, to: at + 1 },
      selection: { anchor: at },
    });
    type("(");
    expect(view!.state.doc.line(2).text).toBe("  ()");
  });

  it("Suggest autocompletions opens suggestions as the writer types only while turned on", async () => {
    const source = (context: CompletionContext) => ({
      from: context.pos - 1,
      options: [{ label: "scene" }],
    });
    const typeAtEnd = () => {
      const at = view!.state.doc.length;
      view!.dispatch({
        changes: { from: at, insert: "s" },
        selection: { anchor: at + 1 },
        userEvent: "input.type",
      });
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

    mount(ALL_ON_APPEARANCE, "", [autocompletion({ override: [source] })]);
    typeAtEnd();
    await settle();
    expect(completionStatus(view!.state)).toBe("active");

    closeCompletion(view!);
    toggle(ALL_ON_APPEARANCE, { suggestAutocompletions: false });
    typeAtEnd();
    await settle();
    expect(completionStatus(view!.state)).toBeNull();
  });

  it("reconfigures only the options that changed", () => {
    mount(ALL_ON_APPEARANCE);
    let dispatched = 0;
    const original = view!.dispatch.bind(view!);
    view!.dispatch = ((...args: Parameters<EditorView["dispatch"]>) => {
      dispatched++;
      return original(...args);
    }) as EditorView["dispatch"];
    setScriptAppearance(view!, ALL_ON_APPEARANCE, { ...ALL_ON_APPEARANCE });
    expect(dispatched).toBe(0);
  });
});

describe("the route rule", () => {
  it("spans the lines it is given, joining blank and comment lines between them", async () => {
    const doc = [
      "scene a",
      "  one",
      "",
      "  // aside",
      "  two",
      "  three",
      "  four",
      "end",
    ].join("\n");
    mount(ALL_OFF_APPEARANCE, doc);
    setHighlights(view!, [2, 5, 6]);
    expect(getRouteLineRuns(view!.state)).toEqual([[2, 6]]);
    setHighlights(view!, [2, 6]);
    expect(getRouteLineRuns(view!.state)).toEqual([[2, 2], [6, 6]]);
    await nextFrame();
    const rules = view!.dom.querySelectorAll<HTMLElement>(
      `.cm-line-bands .${ROUTE_CLASS_NAME}`,
    );
    expect(rules).toHaveLength(2);
    for (const rule of rules) {
      expect(rule.style.width).toBe("3px");
    }
    const band = view!.dom.querySelector<HTMLElement>(
      `.cm-line-bands .${CURRENT_LINE_CLASS_NAME}`,
    );
    expect(band).toBeTruthy();
    expect(band!.compareDocumentPosition(rules[1]!)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
  });

  it("joins the lines of a block comment between two executed lines", () => {
    const doc = [
      "scene a",
      "  one",
      "  /* a note",
      "  across lines */",
      "  two",
      "  three /* trailing",
      "  still the note */",
      "  four",
      "end",
    ].join("\n");
    mount(ALL_OFF_APPEARANCE, doc);
    setHighlights(view!, [2, 5, 6, 8]);
    expect(getRouteLineRuns(view!.state)).toEqual([[2, 8]]);
  });

  it("runs unbroken from a scene's first executed line to dialogue under a speaker cue", () => {
    const doc = [
      "scene a",
      "  The room is cold.",
      "  INSPECTOR:",
      "    Where were you?",
      "  * [Lie.]",
      "    MAYA:",
      "      Home.",
      "end",
    ].join("\n");
    mount(ALL_OFF_APPEARANCE, doc);
    setHighlights(view!, [2, 4]);
    expect(getRouteLineRuns(view!.state)).toEqual([[2, 4]]);
    setHighlights(view!, [2, 4, 7]);
    expect(getRouteLineRuns(view!.state)).toEqual([
      [2, 4],
      [7, 7],
    ]);
  });

  it("bridges a block's end line between two executed lines and leaves a gap at the options the route did not take", () => {
    const doc = [
      "store trust = 0",
      "store clues = 0",
      "",
      "scene interrogation",
      "  INSPECTOR:",
      "    Where were you at nine?",
      "  choose",
      "    * [Tell the truth.]",
      "      trust += 2",
      "    * [Show the photograph.]",
      "      trust += 5",
      "    * [Lie.]",
      "      trust -= 1",
      "  end",
      "  if trust > 3 then",
      "    INSPECTOR:",
      "      I believe you.",
      "    for i = 1, 40000 do",
      "      clues += 1",
      "    end",
      "    You found {clues} clues.",
      "  end",
      "end",
    ].join("\n");
    mount(ALL_OFF_APPEARANCE, doc);
    setHighlights(view!, [6, 7, 10, 11, 15, 17, 18, 19, 21]);
    expect(getRouteLineRuns(view!.state)).toEqual([
      [6, 7],
      [10, 11],
      [15, 21],
    ]);
  });

  it("bridges a block's end line that carries a Luau comment", () => {
    const doc = [
      "scene start",
      "  for i = 1, 2 do",
      "    Before.",
      "  end -- closed",
      "  After.",
      "  if true then",
      "    Inside.",
      "  end --[[ closed ]]",
      "  Last.",
      "end",
    ].join("\n");
    mount(ALL_OFF_APPEARANCE, doc);
    setHighlights(view!, [2, 3, 5, 6, 7, 9]);
    expect(getRouteLineRuns(view!.state)).toEqual([[2, 9]]);
  });

  it("leaves a gap at an untaken option whose text ends in a colon", () => {
    const doc = [
      "scene start",
      "  choose",
      "    * Ask:",
      "    * Leave.",
      "      Left.",
      "  end",
      "end",
    ].join("\n");
    mount(ALL_OFF_APPEARANCE, doc);
    setHighlights(view!, [2, 4, 5]);
    expect(getRouteLineRuns(view!.state)).toEqual([
      [2, 2],
      [4, 5],
    ]);
  });

  it("is hidden in an empty script", () => {
    mount(ALL_OFF_APPEARANCE, "");
    setHighlights(view!, [1]);
    expect(getRouteLineRuns(view!.state)).toEqual([]);
  });
});

describe("problem marks", () => {
  it("mark each problem line with its worst severity, and colour its number while numbers show", () => {
    const doc = ["one", "two", "three"].join("\n");
    mount({ ...ALL_OFF_APPEARANCE, lineNumbers: true }, doc);
    view!.dispatch(
      setDiagnostics(view!.state, [
        { from: 0, to: 3, severity: "warning", message: "w" },
        { from: 1, to: 2, severity: "error", message: "e" },
        { from: 4, to: 7, severity: "info", message: "i" },
      ]),
    );
    const lines = view!.dom.querySelectorAll(".cm-line");
    expect(lines[0]!.classList.contains("cm-problem-line-error")).toBe(true);
    expect(lines[1]!.classList.contains("cm-problem-line-info")).toBe(true);
    expect(lines[2]!.classList.contains("cm-problem-line")).toBe(false);
    const numbered = view!.dom.querySelectorAll(
      ".cm-lineNumbers .cm-problem-gutter-error",
    );
    expect(numbered).toHaveLength(1);
    expect(getComputedStyle(numbered[0]!).getPropertyValue("color")).toBe(
      "var(--editor-problem-error)",
    );
    const range = view!.dom.querySelector(".cm-lintRange-error");
    expect(range).toBeTruthy();
    expect(getComputedStyle(range!).getPropertyValue("text-decoration-style")).toBe(
      "wavy",
    );
  });
});

describe("problem marks after an edit", () => {
  it("follow their problem onto the line an edit moves it to", () => {
    mount({ ...ALL_OFF_APPEARANCE, lineNumbers: true }, "good bad");
    view!.dispatch(
      setDiagnostics(view!.state, [
        { from: 5, to: 8, severity: "error", message: "e" },
      ]),
    );
    view!.dispatch({ changes: { from: 5, insert: "\n" } });
    const lines = view!.dom.querySelectorAll(".cm-line");
    expect(lines[1]!.querySelector(".cm-lintRange-error")?.textContent).toBe(
      "bad",
    );
    expect(lines[0]!.classList.contains("cm-problem-line")).toBe(false);
    expect(lines[1]!.classList.contains("cm-problem-line-error")).toBe(true);
    const numbered = [
      ...view!.dom.querySelectorAll(".cm-lineNumbers .cm-gutterElement"),
    ].filter((el) => el.classList.contains("cm-problem-gutter-error"));
    expect(numbered.map((el) => el.textContent)).toEqual(["2"]);
  });
});

describe("problem marks after a deletion", () => {
  it("leave the surviving text when the diagnosed text is deleted", () => {
    mount({ ...ALL_OFF_APPEARANCE, lineNumbers: true }, "good\nbad\ngood");
    view!.dispatch(
      setDiagnostics(view!.state, [
        { from: 5, to: 8, severity: "error", message: "e" },
      ]),
    );
    view!.dispatch({ changes: { from: 5, to: 9 } });
    expect(view!.state.doc.toString()).toBe("good\ngood");
    expect(view!.dom.querySelectorAll(".cm-lintRange-error")).toHaveLength(0);
    expect(view!.dom.querySelectorAll(".cm-problem-line")).toHaveLength(0);
    expect(
      view!.dom.querySelectorAll(".cm-lineNumbers .cm-problem-gutter-error"),
    ).toHaveLength(0);
  });

  const markedLines = () =>
    [...view!.dom.querySelectorAll(".cm-line")].flatMap((el, i) =>
      el.classList.contains("cm-problem-line") ? [i + 1] : [],
    );

  it("stay on the line of a point problem when a newline is typed at it", () => {
    mount(ALL_OFF_APPEARANCE, "good bad");
    view!.dispatch(
      setDiagnostics(view!.state, [
        { from: 5, to: 5, severity: "error", message: "point" },
      ]),
    );
    view!.dispatch({ changes: { from: 5, insert: "\n" } });
    expect(markedLines()).toEqual([1]);
  });

  it("keep a problem on a deleted newline where the editor keeps it", () => {
    mount(ALL_OFF_APPEARANCE, "good\nbad");
    view!.dispatch(
      setDiagnostics(view!.state, [
        { from: 4, to: 5, severity: "warning", message: "newline" },
      ]),
    );
    view!.dispatch({ changes: { from: 4, to: 5 } });
    expect(markedLines()).toEqual([1]);
  });

  it("stay on a problem whose text is only partly deleted", () => {
    mount(ALL_OFF_APPEARANCE, "good\nbad\ngood");
    view!.dispatch(
      setDiagnostics(view!.state, [
        { from: 5, to: 8, severity: "warning", message: "w" },
      ]),
    );
    view!.dispatch({ changes: { from: 5, to: 6 } });
    const lines = view!.dom.querySelectorAll(".cm-line");
    expect(lines[1]!.classList.contains("cm-problem-line-warning")).toBe(true);
  });
});

describe("the current block's guide", () => {
  const lit = () =>
    [...view!.dom.querySelectorAll<HTMLElement>(".cm-line")].map((el) =>
      (el.getAttribute("style") ?? "").includes(
        "--indent-marker-active-bg-color",
      ),
    );

  it("lights the block the caret is in, not the deeper block above it", () => {
    const doc = ["scene a", "  MAYA:", "    Hello.", "  Next line.", "end"].join(
      "\n",
    );
    mount({ ...ALL_OFF_APPEARANCE, indentGuides: "block" }, doc);
    view!.dispatch({ selection: { anchor: doc.indexOf("Next") } });
    expect(lit()).toEqual([false, true, true, true, false]);
  });

  it("lights the block a header opens, and the block an end closes", () => {
    const doc = [
      "scene a",
      "  if x",
      "    one",
      "    two",
      "  end",
      "  after",
      "end",
    ].join("\n");
    mount({ ...ALL_OFF_APPEARANCE, indentGuides: "block" }, doc);
    view!.dispatch({ selection: { anchor: doc.indexOf("if x") } });
    expect(lit()).toEqual([false, false, true, true, false, false, false]);
    view!.dispatch({ selection: { anchor: doc.indexOf("  end") + 2 } });
    expect(lit()).toEqual([false, false, true, true, false, false, false]);
  });

  it("runs through a blank line inside the block and stops at one before a dedent", () => {
    const doc = ["scene a", "  one", "", "  two", "", "end"].join("\n");
    mount({ ...ALL_OFF_APPEARANCE, indentGuides: "block" }, doc);
    view!.dispatch({ selection: { anchor: doc.indexOf("one") } });
    expect(lit()).toEqual([false, true, true, true, false, false]);
  });
});

describe("folded blocks", () => {
  it("show a chip titled with the hidden line count that unfolds on press", () => {
    const doc = ["scene a", "  one", "  two", "  three", "end"].join("\n");
    mount(ALL_OFF_APPEARANCE, doc, [serverFolding().editorExtension!]);
    const state = view!.state;
    view!.dispatch({
      effects: foldEffect.of({
        from: state.doc.line(1).to,
        to: state.doc.line(4).to,
      }),
    });
    const chip = view!.dom.querySelector<HTMLElement>(".cm-foldPlaceholder");
    expect(chip).toBeTruthy();
    expect(chip!.textContent).toBe("");
    expect(chip!.title).toBe("3 lines");
    expect(chip!.getAttribute("aria-label")).toContain("3 lines");
    chip!.click();
    expect(foldedRanges(view!.state).size).toBe(0);
  });

  it("show the same chip for a fold restored from saved state", () => {
    const doc = ["scene a", "  one", "  two", "  three", "end"].join("\n");
    const lines = EditorState.create({ doc }).doc;
    const restored = foldedField.spec.fromJSON([
      { from: lines.line(1).to, to: lines.line(4).to },
    ]);
    mount(ALL_OFF_APPEARANCE, doc, [
      foldedField.init(() => restored),
      serverFolding().editorExtension!,
    ]);
    const chip = view!.dom.querySelector<HTMLElement>(".cm-foldPlaceholder");
    expect(chip).toBeTruthy();
    expect(chip!.textContent).toBe("");
    expect(chip!.title).toBe("3 lines");
    expect(chip!.getAttribute("aria-label")).toContain("3 lines");
    chip!.click();
    expect(foldedRanges(view!.state).size).toBe(0);
  });
});
