import {
  flowBlockHolding,
  isWhitespaceOrComment,
  nodeBefore,
  sharedSparkdownParser,
  statementsFrom,
  topLevelNodes,
} from "@impower/sparkdown/src/compiler/syntax";
import { START_FLOW_NAME } from "@impower/sparkdown/src/compiler/types";
import { parseSpeculatively } from "@impower/textmate-grammar-tree/src/tree/utils/parseSpeculatively";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode, Tree } from "@lezer/common";
import type { TextEdit } from "vscode-languageserver";
import type { TextDocument } from "vscode-languageserver-textdocument";

export const START_SCENE_FIX_TITLE = "Add scene start";

export const START_SCENE_FIX_DONE = "Added scene start.";

const PROBE = "store a = 1";

export const startSceneFixOf = (document: TextDocument, tree: Tree): TextEdit | undefined => {
  const text = document.getText();
  const scenes = topLevelNodes(tree).filter((node) => node.name === "Scene");
  const names = scenes.map((scene) => {
    const name = getDescendent("SceneDeclarationName", scene);
    return name && text.slice(name.from, name.to);
  });
  if (names.includes(START_FLOW_NAME)) {
    return undefined;
  }
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const [first] = scenes;
  const at = first ? placeAbove(first, text) : text.length;
  if (at === undefined) {
    return undefined;
  }
  const lead = first ? "" : blankLineAfter(text, eol);
  if (!standsAtTopLevel(document.uri, tree, text, at, `${lead}${PROBE}${eol}`, at + lead.length)) {
    return undefined;
  }
  const jump = first && names[0] && !takesParameters(first) ? `-> ${names[0]}` : "";
  const scene = [`scene ${START_FLOW_NAME}`, indentOf(text.split(/\r?\n/)) + jump, "end"].join(eol);
  const tail = first ? eol + eol : !text || text.endsWith("\n") ? eol : "";
  const position = document.positionAt(at);
  return { range: { start: position, end: position }, newText: lead + scene + tail };
};

const standsAtTopLevel = (
  uri: string,
  tree: Tree,
  text: string,
  at: number,
  inserted: string,
  statement: number,
): boolean =>
  parseSpeculatively(
    sharedSparkdownParser(uri),
    tree,
    { fromA: at, toA: at, fromB: at, toB: at + inserted.length },
    text.slice(0, at) + inserted + text.slice(at),
    (placed) => {
      const node = statementsFrom(placed, statement + 1).next().value;
      return node?.from === statement && !flowBlockHolding(node);
    },
  );

const placeAbove = (scene: SyntaxNode, text: string): number | undefined => {
  let at = lineStartOf(scene.from, text);
  if (text.slice(at, scene.from).trim()) {
    return undefined;
  }
  let above = nodeBefore(scene);
  while (above?.name === "Newline" && above.to === at) {
    const ending = nodeBefore(above);
    const comment = ending?.name.endsWith("Whitespace") ? nodeBefore(ending) : ending;
    if (!comment?.name.endsWith("Comment")) {
      break;
    }
    const start = lineStartOf(comment.from, text);
    if (text.slice(start, comment.from).trim()) {
      break;
    }
    at = start;
    above = nodeBefore(comment);
  }
  return at;
};

const lineStartOf = (offset: number, text: string): number => text.lastIndexOf("\n", offset - 1) + 1;

const blankLineAfter = (text: string, eol: string): string => {
  const lines = text.split(/\r?\n/);
  const last = lines.pop()!;
  if (last.trim()) {
    return eol + eol;
  }
  return last || lines.at(-1)?.trim() ? eol : "";
};

const takesParameters = (scene: SyntaxNode): boolean => {
  const parameters = getDescendent("LuauFunctionParameters", scene);
  if (!parameters) {
    return false;
  }
  const end = parameters.getChild("LuauFunctionParameters_end");
  if (!end || end.from === end.to) {
    return true;
  }
  const content = parameters.getChild("LuauFunctionParameters_content");
  for (let child = content?.firstChild; child; child = child.nextSibling) {
    if (child.name !== "Newline" && !isWhitespaceOrComment(child)) {
      return true;
    }
  }
  return false;
};

const indentOf = (lines: readonly string[]): string => {
  let spaces = 0;
  for (const line of lines) {
    const leading = /^[ \t]*/.exec(line)![0];
    if (!leading || !line.trim()) {
      continue;
    }
    if (leading.startsWith("\t")) {
      return "\t";
    }
    if (spaces === 0 || leading.length < spaces) {
      spaces = leading.length;
    }
  }
  return " ".repeat(spaces || 2);
};
