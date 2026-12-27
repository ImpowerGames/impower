import { syntaxTree } from "@codemirror/language";
import { Facet, Prec, Range } from "@codemirror/state";
import {
  Decoration,
  DecorationSet,
  EditorView,
  ViewPlugin,
  ViewUpdate,
} from "@codemirror/view";
import type { SyntaxNode, SyntaxNodeRef } from "@lezer/common";
import { getStyleTags, tags, type Tag } from "@lezer/highlight";

interface ScriptRole {
  readonly className: string;
  readonly nodes: readonly string[];
  readonly within?: readonly string[];
  readonly except?: readonly { readonly node: string; readonly tag?: Tag }[];
}

export const SPEAKER_ROLE: ScriptRole = {
  className: "cm-role-speaker",
  nodes: ["DialogueCharacterName"],
};

export const DIALOGUE_ROLE: ScriptRole = {
  className: "cm-role-dialogue",
  nodes: ["TextChunk", "LuauSparkdownInlineGluedAlternatorArm"],
  within: ["BlockDialogue", "InlineDialogue"],
  except: [
    { node: "TextDirective", tag: tags.escape },
    { node: "LuauInterpolatedStringExpression" },
    { node: "LuauFunctionCallShorthand" },
    { node: "ArmDivert" },
    { node: "ArmTag" },
  ],
};

export const DECLARED_NAME_ROLE: ScriptRole = {
  className: "cm-role-declared",
  nodes: [
    "SceneDeclarationName",
    "BranchDeclarationName",
    "LabelDeclarationName",
    "LuauDefineName",
    "LuauFunctionDeclarationName",
  ],
};

export const scriptRole = Facet.define<ScriptRole>();

const isWithin = (node: SyntaxNode, names: readonly string[]) => {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (names.includes(parent.name)) {
      return true;
    }
  }
  return false;
};

export const roleRanges = (ref: SyntaxNodeRef, role: ScriptRole) => {
  const { nodes, within, except } = role;
  if (!nodes.includes(ref.name) || (within && !isWithin(ref.node, within))) {
    return [];
  }
  const node = ref.node;
  const ranges: { from: number; to: number }[] = [];
  let from = node.from;
  const add = (to: number) => {
    if (from < to) {
      ranges.push({ from, to });
    }
  };
  if (except) {
    node.cursor().iterate((inner) => {
      const excluded = except.some(
        ({ node: name, tag }) =>
          inner.name === name &&
          (!tag || getStyleTags(inner)?.tags.includes(tag)),
      );
      if (excluded) {
        add(inner.from);
        from = inner.to;
        return false;
      }
      return undefined;
    });
  }
  add(node.to);
  return ranges;
};

const buildRoleMarks = (view: EditorView): DecorationSet => {
  const roles = view.state.facet(scriptRole);
  if (roles.length === 0) {
    return Decoration.none;
  }
  const rolesByNode = new Map<string, { role: ScriptRole; mark: Decoration }[]>();
  for (const role of roles) {
    const mark = Decoration.mark({ class: role.className });
    for (const name of role.nodes) {
      const entries = rolesByNode.get(name) ?? [];
      entries.push({ role, mark });
      rolesByNode.set(name, entries);
    }
  }
  const tree = syntaxTree(view.state);
  const marks: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter: (ref) => {
        const entries = rolesByNode.get(ref.name);
        if (!entries) {
          return;
        }
        for (const { role, mark } of entries) {
          for (const range of roleRanges(ref, role)) {
            const start = Math.max(range.from, from);
            const end = Math.min(range.to, to);
            if (start < end) {
              marks.push(mark.range(start, end));
            }
          }
        }
      },
    });
  }
  return Decoration.set(marks, true);
};

const scriptRoleMarks = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildRoleMarks(view);
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state) ||
        update.startState.facet(scriptRole) !== update.state.facet(scriptRole)
      ) {
        this.decorations = buildRoleMarks(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  },
);

export const scriptRoles = () => [
  scriptRole.of(SPEAKER_ROLE),
  scriptRole.of(DIALOGUE_ROLE),
  Prec.highest(scriptRoleMarks),
];
