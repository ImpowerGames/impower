import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { isSwapValue, misplacedSwap, sparkleAttributeName, sparkleClosureAttributeEnd, SWAP, SWAP_VALUES } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName } from "@impower/sparkdown/src/compiler/types";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import { MarkupKind, type Hover, type Position } from "vscode-languageserver";
import { enclosingElementNames, propAttributeAt, STREAM_BODIES } from "./addPropHelp";

const SWAP_GUIDE =
  "https://github.com/ImpowerGames/impower/blob/main/packages/sparkdown/docs/guide/StyleProps.md#appearing-and-leaving";

export const SWAP_PROP_DOCUMENTATION = [
  "When what arrives in this element starts, while something else in it leaves. With `together`, the built-in value, it starts while the old one leaves. With `wait`, it starts once the old one is gone, and the old one keeps its room until then. The rest of the line does not wait.",
  "Write it on a `cast`, a `stream`, or an element that directly holds a `slot`, an `if`, a `match`, a `for` or an element with `#clear`. On a `stream`, what arrives is the new page, at a `#replace=run`, a `[[clear]]` or a `#clear`, and what leaves is the old one.",
  "A value in `{ }`, such as `#swap={mode}`, is read when something in the element leaves; nil or empty text reads as `together`.",
  `[Appearing and leaving](${SWAP_GUIDE})`,
].join("\n\n");

const WRITTEN_VALUE = /^(\s*=\s*["']?)([A-Za-z]*)["']?\s*$/;

export const getSwapPropHover = (document: SparkdownDocument, tree: Tree, position: Position): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const attribute = propAttributeAt(stack, offset);
  const name = attribute ? sparkleAttributeName(attribute) : undefined;
  if (
    !attribute ||
    !name ||
    document.read(name.from, name.to) !== SWAP ||
    !stack.some((node) => STREAM_BODIES.has(node.name))
  ) {
    return null;
  }
  const attributeTo = sparkleClosureAttributeEnd(attribute);
  const [, lead = "", value = ""] = WRITTEN_VALUE.exec(document.read(name.to, attributeTo)) ?? [];
  const valueFrom = name.to + lead.length;
  const [own] = enclosingElementNames(stack, (from, to) => document.read(from, to));
  const onValue = own !== "slot" && offset >= valueFrom && isSwapValue(value);
  return {
    contents:
      own === "slot"
        ? misplacedSwap().message
        : { kind: MarkupKind.Markdown, value: onValue ? SWAP_VALUES[value] : SWAP_PROP_DOCUMENTATION },
    range: onValue ? document.range(valueFrom, valueFrom + value.length) : document.range(attribute.from, attributeTo),
  };
};
