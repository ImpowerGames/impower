import { type SparkdownDocument } from "@impower/sparkdown/src/compiler/documents";
import { onlyOnStream, sparkleClosureAttributeEnd, STREAM_PROP_NAMES } from "@impower/sparkdown/src/compiler/syntax";
import { type SparkdownNodeName, type SparkProgram } from "@impower/sparkdown/src/compiler/types";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import { getStack } from "@impower/textmate-grammar-tree/src/tree/utils/getStack";
import { type Tree } from "@lezer/common";
import { MarkupKind, type Hover, type Position } from "vscode-languageserver";
import { addPropPlace, PROP_ATTRIBUTES, STREAM_BODIES } from "./addPropHelp";
import { STREAM_PROP_DOCS, STREAM_PROP_VALUE_DOCS } from "./streamPropDocs";

const WRITTEN_VALUE = /^(\s*=\s*["']?)([^"'\s]*)/;

const LITERAL_VALUE = /^\s*=\s*(?:"[^"{]*"?|'[^'{]*'?|[\w.%-]*)\s*$/;

export const getStreamPropHover = (
  document: SparkdownDocument,
  tree: Tree,
  position: Position,
  program?: SparkProgram,
): Hover | null => {
  const offset = document.offsetAt(position);
  const stack = getStack<SparkdownNodeName>(tree, offset, 1);
  const attribute = stack.find((node) => PROP_ATTRIBUTES.has(node.name));
  const nameNode = attribute ? getDescendent("StyleAttributeName", attribute) : undefined;
  if (!attribute || !nameNode || !stack.some((node) => STREAM_BODIES.has(node.name))) {
    return null;
  }
  const written = document.read(nameNode.from, nameNode.to);
  const prop = STREAM_PROP_NAMES.find((name) => name === written);
  if (!prop) {
    return null;
  }
  const attributeTo = sparkleClosureAttributeEnd(attribute);
  const assigned = document.read(nameNode.to, attributeTo);
  const [, lead = "", value = ""] = WRITTEN_VALUE.exec(assigned) ?? [];
  const valueFrom = nameNode.to + lead.length;
  const onValue = value !== "" && offset >= valueFrom;
  if (onValue && !LITERAL_VALUE.test(assigned)) {
    return null;
  }
  if (addPropPlace(stack, (from, to) => document.read(from, to), program) !== "stream") {
    return {
      contents: { kind: MarkupKind.Markdown, value: onlyOnStream(prop) },
      range: document.range(attribute.from, attributeTo),
    };
  }
  const valueDocs: Readonly<Record<string, string>> =
    prop in STREAM_PROP_VALUE_DOCS ? STREAM_PROP_VALUE_DOCS[prop as keyof typeof STREAM_PROP_VALUE_DOCS] : {};
  if (onValue && Object.hasOwn(valueDocs, value)) {
    return {
      contents: { kind: MarkupKind.Markdown, value: valueDocs[value]! },
      range: document.range(valueFrom, valueFrom + value.length),
    };
  }
  return {
    contents: { kind: MarkupKind.Markdown, value: STREAM_PROP_DOCS[prop] },
    range: document.range(attribute.from, attributeTo),
  };
};
