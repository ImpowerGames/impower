import { defineLanguageFacet, Language, LanguageSupport, syntaxTree } from "@codemirror/language";
import { Compartment, EditorState, type Extension, type Line, type StateEffectType, type StateField } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { NodeSet, NodeType, Parser, Tree, type Input } from "@lezer/common";
import { afterEach, describe, expect, it } from "vitest";
import { highlightLines, highlightsConfig, highlightsField, setHighlights } from "../src/cm-highlight-lines/highlightLines";
import {
  FORCED_ROUTE_CLASS_NAME,
  getRouteLineRuns,
  getRouteRuleSegments,
  lineBands,
  ROUTE_CLASS_NAME,
  setForcedLines,
} from "../src/cm-line-bands/lineBands";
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

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

const drawnRules = (view: EditorView) =>
  [...view.dom.querySelectorAll<HTMLElement>(`.cm-line-bands .${ROUTE_CLASS_NAME}`)].map((rule) =>
    rule.classList.contains(FORCED_ROUTE_CLASS_NAME) ? "forced" : "plain",
  );

const mountRoute = async (doc: string, extensions: Extension[]) => {
  const parent = document.body.appendChild(document.createElement("div"));
  view = new EditorView({ state: EditorState.create({ doc, extensions: [...extensions, highlightsField, lineBands()] }), parent });
  setHighlights(view, [1, 2]);
  setForcedLines(view, [2]);
  await nextFrame();
  return view;
};

const nodes = new NodeSet([NodeType.define({ id: 0, name: "Document", top: true }), NodeType.define({ id: 1, name: "LuauEndKeyword" })]);

class EndParser extends Parser {
  ends = false;
  createParse(input: Input) {
    const length = input.length;
    const tree = Tree.build({ buffer: this.ends ? [1, 0, 3, 4, 0, 0, length, 8] : [0, 0, length, 4], nodeSet: nodes, topID: 0 });
    return { parsedPos: length, stoppedAt: null, advance: () => tree, stopAt: () => {} };
  }
}

describe("the drawn route rule (I-3435)", () => {
  it("is drawn again when the gap rule is reconfigured", async () => {
    const gaps = new Compartment();
    const view = await mountRoute("end\nline two", [gaps.of(highlightsConfig.of({ isGap: () => false }))]);
    expect(drawnRules(view)).toEqual(["plain", "forced"]);
    view.dispatch({ effects: gaps.reconfigure(highlightsConfig.of({ isGap: (line) => line.text === "end" })) });
    await nextFrame();
    expect(drawnRules(view)).toEqual(["forced"]);
  });

  it("is drawn again when only the syntax tree changes", async () => {
    const parser = new EndParser();
    const language = new Language(defineLanguageFacet(), parser, [], "route-test");
    const view = await mountRoute("end\nline two", [new LanguageSupport(language), highlightsConfig.of({ isGap: isExecutionGap })]);
    expect(drawnRules(view)).toEqual(["plain", "forced"]);
    parser.ends = true;
    const before = syntaxTree(view.state);
    const parsed = parser.parse(view.state.doc.toString());
    const parsing = Language as unknown as { state: StateField<{ context: object }>; setState: StateEffectType<object> };
    const state = view.state.field(parsing.state);
    const context = Object.assign(Object.create(Object.getPrototypeOf(state.context)), state.context, { tree: parsed });
    view.dispatch({ effects: parsing.setState.of(Object.assign(Object.create(Object.getPrototypeOf(state)), state, { tree: parsed, context })) });
    await nextFrame();
    expect(syntaxTree(view.state)).not.toBe(before);
    expect(drawnRules(view)).toEqual(["forced"]);
  });
});
