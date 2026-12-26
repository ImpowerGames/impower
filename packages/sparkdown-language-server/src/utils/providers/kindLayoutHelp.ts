import { own } from "@impower/sparkdown/src/morph/own";
import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { holdsElement, layoutListsOf, layoutPathsTo } from "@impower/sparkdown/src/compiler/syntax";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import { MarkupKind, type Hover, type Position } from "vscode-languageserver";

const LAYOUTS_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Layouts.md#61-the-main-layout";

const BUILT_IN_KINDS: ReadonlyMap<string, string> = new Map([
  ["dialogue", "A dialogue line"],
  ["action", "An action line"],
  ["title", "A title (`^:`)"],
  ["heading", "A scene heading (`$:`)"],
  ["transitional", "A transition (`%:`)"],
  ["choices", "A menu"],
]);

const MENU_LAYOUT = "choices";

const TEXT_BOX = "textbox";

const namedAfterKind = (program: SparkProgram | undefined, name: string): boolean => {
  if (BUILT_IN_KINDS.has(name)) {
    return true;
  }
  const layout = own(program?.sparkle?.layouts, name);
  if (!program || !layout || name === "main") {
    return false;
  }
  return holdsElement(program.sparkle, name, new Set([name]));
};

const layoutAround = (program: SparkProgram | undefined, name: string): string | undefined => {
  const lists = layoutListsOf(program);
  const paths = lists.screenOf(name) ? [] : layoutPathsTo(name, lists);
  const path = paths.find((names) => names.slice(0, -1).includes(TEXT_BOX)) ?? paths[0];
  return path?.slice(0, -1).find((outer) => lists.order.includes(outer));
};

export const kindLayoutDocumentation = (name: string, around?: string): string => {
  const opened = around ?? name;
  const keeps = `\`[[open ${opened}]]\` keeps it open until \`[[close ${opened}]]\``;
  if (name === MENU_LAYOUT) {
    return [
      `\`choices\` opens by itself${around ? `, inside \`${around}\`,` : ""} when a menu comes up and no open layout holds its option buttons, the elements named \`choice\`. The line that asks the question stays in its own layout.`,
      `${around ? `\`${around}\`` : "It"} closes when an option is picked. ${keeps}, and the next menu opens it again after that.`,
      `[Layouts](${LAYOUTS_GUIDE})`,
    ].join("\n\n");
  }
  const line = BUILT_IN_KINDS.get(name) ?? `A line written with \`@${name}:\``;
  return [
    `\`${name}\` is named after a kind of text, so it opens by itself. ${line} goes to every open layout that holds an element named \`${name}\` or lists \`${name}\` in its \`slot\`, and the \`slot\` turns to \`${name}\`. When no open layout does, the line opens ${around ? `\`${around}\` with \`${name}\` in it` : `\`${name}\``}.`,
    `${around ? `\`${around}\` then` : "It then"} closes when the next line goes to a different layout, or at a beat that shows no text. ${keeps}, and the next line opens it again after that.`,
    `[Layouts](${LAYOUTS_GUIDE})`,
  ].join("\n\n");
};

export const kindLayoutText = (program: SparkProgram | undefined, name: string): string | undefined =>
  namedAfterKind(program, name) ? kindLayoutDocumentation(name, layoutAround(program, name)) : undefined;

export const getKindLayoutHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program: SparkProgram | undefined,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const name = stack.find((node) => node.name === "LuauDefineName");
  if (!name || !stack.some((node) => node.name === "LuauLayoutNameAndInheritance")) {
    return null;
  }
  const value = kindLayoutText(program, document.read(name.from, name.to).trim());
  if (!value) {
    return null;
  }
  return {
    contents: { kind: MarkupKind.Markdown, value },
    range: document.range(name.from, name.to),
  };
};
