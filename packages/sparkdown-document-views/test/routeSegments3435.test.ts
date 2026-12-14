import { EditorState, type Line } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { highlightLines, setHighlights } from "../src/cm-highlight-lines/highlightLines";
import { getRouteLineRuns, getRouteRuleSegments, lineBands, setForcedLines } from "../src/cm-line-bands/lineBands";
import { isExecutionGap } from "../src/modules/script-editor/constants/EDITOR_EXTENSIONS";

const SCRIPT = [
  "scene interrogation",
  "  choose",
  "    * [Tell the truth.]",
  "      trust += 2",
  "",
  "    * [Lie.]",
  "      trust -= 1",
  "  end",
  "",
  "  if trust > 3 then",
  "    I believe you.",
  "",
  "    You found {clues} clues.",
  "  end",
  "end",
].join("\n");

let view: EditorView | undefined;
let gapChecks = 0;

const mount = () => {
  const parent = document.body.appendChild(document.createElement("div"));
  view = new EditorView({
    state: EditorState.create({
      doc: SCRIPT,
      extensions: [
        highlightLines({
          isGap: (line: Line, state: EditorState) => {
            gapChecks += 1;
            return isExecutionGap(line, state);
          },
        }),
        lineBands(),
      ],
    }),
    parent,
  });
  setHighlights(view, Array.from({ length: view.state.doc.lines }, (_, index) => index + 1));
  return view;
};

const ownedBy = (state: EditorState, forced: number[]) => {
  const segments: { first: number; last: number; forced: boolean }[] = [];
  for (const [first, last] of getRouteLineRuns(state)) {
    for (let line = first; line <= last; line++) {
      let owner = line;
      while (owner < last && isExecutionGap(state.doc.line(owner), state)) owner += 1;
      const isForced = forced.includes(owner);
      const previous = segments.at(-1);
      if (previous && previous.last === line - 1 && previous.forced === isForced) previous.last = line;
      else segments.push({ first: line, last: line, forced: isForced });
    }
  }
  return segments;
};

afterEach(() => {
  view?.destroy();
  view = undefined;
  document.body.replaceChildren();
});

describe("the route rule's segments (I-3435)", () => {
  it("are found without checking any line for a gap when no line is forced", () => {
    const view = mount();
    gapChecks = 0;
    const segments = getRouteRuleSegments(view.state);
    expect(gapChecks).toBe(0);
    expect(segments).toEqual([{ first: 1, last: SCRIPT.split("\n").length, forced: false }]);
  });

  it("give each forced line the gap lines just above it, as a line-by-line search for each line's owner does", () => {
    const view = mount();
    for (const forced of [[6], [10], [5, 13], [4, 9, 15], [1, 2, 3]]) {
      setForcedLines(view, forced);
      expect(getRouteRuleSegments(view.state)).toEqual(ownedBy(view.state, forced));
    }
  });
});
