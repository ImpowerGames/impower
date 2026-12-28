import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { highlightTree } from "@lezer/highlight";
import { ROLE_SYNTAX_VARIABLES } from "../../cm-script-appearance/scriptAppearance";
import type { ScriptAppearance } from "../../cm-script-appearance/scriptAppearanceOptions";
import { DIALOGUE_ROLE, roleRanges, SPEAKER_ROLE, SPOKEN_OPTION_ROLE } from "../../cm-script-roles/scriptRoles";
import EDITOR_HIGHLIGHTS from "../script-editor/constants/EDITOR_HIGHLIGHTS";

const VARIABLE_REFERENCE = /^var\((--syntax-[a-z-]+)\)$/;

export const TEXT_SYNTAX_VARIABLE = "--syntax-text";

const classVariables = new Map<string, { variable: string; order: number }>();
EDITOR_HIGHLIGHTS.specs.forEach((spec, order) => {
  const variable = typeof spec["color"] === "string" ? VARIABLE_REFERENCE.exec(spec["color"])?.[1] : undefined;
  const className = EDITOR_HIGHLIGHTS.style(Array.isArray(spec.tag) ? spec.tag : [spec.tag]);
  if (variable && className) {
    classVariables.set(className, { variable, order });
  }
});

export const HIGHLIGHT_SYNTAX_VARIABLES: readonly string[] = [
  ...new Set([...classVariables.values()].map(({ variable }) => variable)),
];

export const ROLE_VARIABLES: readonly string[] = Object.values(ROLE_SYNTAX_VARIABLES);

const variableOfClasses = (classes: string) => {
  let winner: { variable: string; order: number } | undefined;
  for (const className of classes.split(" ")) {
    const candidate = classVariables.get(className);
    if (candidate && (!winner || candidate.order > winner.order)) {
      winner = candidate;
    }
  }
  return winner?.variable;
};

export const scriptSampleSyntaxVariables = (
  state: EditorState,
  appearance: Pick<ScriptAppearance, "tintedDialogue">,
): ReadonlySet<string> => {
  const doc = state.doc;
  const tree = ensureSyntaxTree(state, doc.length, 5000);
  const rendered = new Set<string>();
  if (!tree) {
    return rendered;
  }
  const visible = (from: number, to: number) =>
    from < to && /\S/.test(doc.sliceString(from, to));
  const painted: { from: number; to: number }[] = [];
  const dialogue = appearance.tintedDialogue
    ? ROLE_SYNTAX_VARIABLES.tintedDialogue
    : ROLE_SYNTAX_VARIABLES.dialogue;
  const roles = [
    { role: SPEAKER_ROLE, variable: ROLE_SYNTAX_VARIABLES.speaker },
    { role: DIALOGUE_ROLE, variable: dialogue },
    { role: SPOKEN_OPTION_ROLE, variable: dialogue },
  ];
  tree.iterate({
    enter: (ref) => {
      for (const { role, variable } of roles) {
        for (const range of roleRanges(ref, role)) {
          painted.push(range);
          if (visible(range.from, range.to)) {
            rendered.add(variable);
          }
        }
      }
    },
  });
  painted.sort((a, b) => a.from - b.from);
  const visibleOutsideRoles = (from: number, to: number) => {
    let at = from;
    for (const range of painted) {
      if (range.from >= to) {
        break;
      }
      if (range.to > at) {
        if (visible(at, range.from)) {
          return true;
        }
        at = range.to;
      }
    }
    return visible(at, to);
  };
  let covered = 0;
  const addText = (from: number, to: number) => {
    if (visibleOutsideRoles(from, to)) {
      rendered.add(TEXT_SYNTAX_VARIABLE);
    }
  };
  highlightTree(tree, EDITOR_HIGHLIGHTS, (from, to, classes) => {
    addText(covered, from);
    covered = to;
    if (!visibleOutsideRoles(from, to)) {
      return;
    }
    rendered.add(variableOfClasses(classes) ?? TEXT_SYNTAX_VARIABLE);
  });
  addText(covered, doc.length);
  return rendered;
};
