import { language, syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parityEditor } from "@impower/sparkdown/test/program/coldParity";
import { treeNodes } from "@impower/sparkdown/test/program/treeNodes";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SCREENPLAY_LANGUAGE_SUPPORT,
  default as screenplayFormatting,
} from "../src/modules/screenplay-preview/utils/screenplayFormatting";
import { LARGE_SCREENPLAY } from "./fixtures/largeScreenplay";
import { completeTree, settleParse } from "./helpers/parseSettle";

const CARET_LINE = "Would'ya QUIT Bunny-ing me??";
const TITLE = "Episode 01-A";
const TYPED = " extra";

const stateOf = (doc: string) =>
  EditorState.create({
    doc,
    extensions: [language.of(SCREENPLAY_LANGUAGE_SUPPORT.language), screenplayFormatting()],
  });

const views: EditorView[] = [];

const letWorkerReport = () => new Promise((resolve) => setTimeout(resolve));

afterEach(async () => {
  vi.restoreAllMocks();
  for (const view of views.splice(0)) {
    const parent = view.dom.parentElement;
    view.destroy();
    parent?.remove();
  }
  await letWorkerReport();
});

const mount = (doc: string) => {
  const parent = document.body.appendChild(document.createElement("div"));
  parent.style.width = "800px";
  parent.style.height = "600px";
  const view = new EditorView({ state: stateOf(doc), parent });
  views.push(view);
  return view;
};

const slowClock = (step: number) => {
  let now = Date.now();
  return vi.spyOn(Date, "now").mockImplementation(() => (now += step));
};

describe("typing into a long screenplay while its parse is cut into time slices (I-2040)", () => {
  const at = LARGE_SCREENPLAY.indexOf(TITLE) + TITLE.length;
  const typed = LARGE_SCREENPLAY.slice(0, at) + TYPED + LARGE_SCREENPLAY.slice(at);
  let fresh: string[] | undefined;

  it.each([
    [1, "finishes"],
    [3, "finishes"],
    [7, "is cut"],
    [13, "is cut"],
    [29, "is cut"],
  ])(
    "leaves the tree of a fresh parse when the clock moves %i ms at each reading, so that a letter's parse %s",
    (step, parse) => {
      const view = mount(LARGE_SCREENPLAY);
      settleParse(view);
      view.dispatch({ selection: EditorSelection.single(LARGE_SCREENPLAY.indexOf(CARET_LINE)) });
      settleParse(view);

      const parsedTo: number[] = [];
      const clock = slowClock(step);
      [...TYPED].forEach((letter, i) => {
        view.dispatch({ changes: { from: at + i, insert: letter } });
        parsedTo.push(syntaxTree(view.state).length);
      });
      clock.mockRestore();
      expect(parsedTo.some((end, i) => end < LARGE_SCREENPLAY.length + i + 1)).toBe(parse === "is cut");

      settleParse(view);
      view.dispatch({});
      expect(view.state.doc.toString()).toBe(typed);
      fresh ??= treeNodes(completeTree(stateOf(typed)));
      expect(treeNodes(completeTree(view.state))).toEqual(fresh);
    },
    600_000,
  );

  it("compiles the start of the screenplay as a cold compile does after each letter", () => {
    const start = LARGE_SCREENPLAY.split("\n").slice(0, 150).join("\n");
    const editor = parityEditor(start);
    [...TYPED].forEach((insert, i) => {
      const { chunks } = editor.edit([{ from: at + i, to: at + i, insert }]);
      expect(chunks).not.toBeNull();
    });
  }, 600_000);
});
