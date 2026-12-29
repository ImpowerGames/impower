import { joinSparkleContinuations, sparkleElementParts } from "@impower/sparkdown/src/compiler/lower";
import { keywordBraceBody, nodeNameSet, STRUCT_KEYWORD_BLOCK_NAMES, type BraceBlockPath } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { type SyntaxNode, type Tree } from "@lezer/common";
import { CompletionItemKind, MarkupKind, type CompletionItem } from "vscode-languageserver";

const SLOTS_GUIDE = "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/Components.md#43-slots";

const CONTROL_BLOCKS = nodeNameSet(["LuauSparkleBlockIf", "LuauSparkleBlockFor", "LuauSparkleBlockMatch"]);

type Read = (from: number, to: number) => string;

const wordCompletion = (label: string, description: string, documentation: string): CompletionItem => ({
  label,
  kind: CompletionItemKind.Keyword,
  labelDetails: { description },
  documentation: { kind: MarkupKind.Markdown, value: `${documentation}\n\n[Slots](${SLOTS_GUIDE})` },
});

export const componentSlotCompletion = (): CompletionItem =>
  wordCompletion(
    "slot",
    "where the caller's content goes",
    "Marks where the content written in the block of a component's use goes. `slot` takes the content that has no name, and `slot footer` takes what the use writes in `fill footer { … }`.",
  );

export const fillCompletion = (): CompletionItem =>
  wordCompletion(
    "fill",
    "content for a named slot",
    'Supplies the content for a named slot of the component: `fill footer { text "Done" }` goes where the component writes `slot footer`.',
  );

const ancestorIn = (node: SyntaxNode | null, names: ReadonlySet<string>): SyntaxNode | null => {
  let at = node;
  while (at && !names.has(at.name)) at = at.parent;
  return at;
};

const ELEMENT = nodeNameSet(["LuauSparkleElement"]);

const elementOfBlock = (tree: Tree, block: SyntaxNode): SyntaxNode | null => {
  const holder = block.parent?.parent;
  if (holder?.name === "LuauSparkleElement") return holder;
  const declaration = ancestorIn(block, STRUCT_KEYWORD_BLOCK_NAMES);
  const body = declaration && keywordBraceBody(declaration);
  if (!body) return null;
  for (const [from, joined] of joinSparkleContinuations(body.parent).blocks) {
    if (joined.from === block.from) return ancestorIn(tree.resolveInner(from, 1), ELEMENT);
  }
  return null;
};

export const holdsFill = (
  tree: Tree,
  offset: number,
  block: BraceBlockPath | null,
  program: SparkProgram | undefined,
  read: Read,
): boolean => {
  if (block?.body.name !== "LuauSparkleElementBlock") return false;
  for (let node: SyntaxNode | null = tree.resolveInner(offset, -1); node && node.name !== block.body.name; node = node.parent) {
    if (CONTROL_BLOCKS.has(node.name)) return false;
  }
  const element = elementOfBlock(tree, block.body);
  const name = element && sparkleElementParts(element).name;
  return !!name && Object.hasOwn(program?.sparkle?.components ?? {}, read(name.from, name.to).trim());
};
