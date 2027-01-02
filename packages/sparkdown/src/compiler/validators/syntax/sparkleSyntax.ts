import { report, type Reported } from "../../diagnostics/defineDiagnostics.ts";
import {
  isPictureWithOptions,
  readImageSourceMistake,
  readStyleImageSliceProps,
  readStylePictureProps,
  STYLE_IMAGE_SLICE_HOSTS,
  STYLE_PICTURE_HOSTS,
  type StyleImageSliceProp,
} from "../../documents/stylePictureProp";
import type { SyntaxNode } from "@lezer/common";
import { sparkleAttributeName } from "../../syntax/braceBlocks";
import { firstDescendant, hasAncestorNamed } from "../../syntax/cstTraversal";
import { findExplicitChild, nodeNameSet, propClosureHoldsExpression } from "../../syntax/ruleNames";
import { SPARKLE_EVENTS } from "../../syntax/sparkleEvents";
import { VALUE_CHECKED_PROPS } from "../../syntax/swapProp";
import { isStyleProperty } from "../../syntax/styleProperties";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import fieldDiagnostics from "../../syntax/unassignedFields.diagnostics.ts";
import unreadDiagnostics from "../../syntax/unreadSyntax.diagnostics.ts";
import type { LocalSyntaxRule, NodeView, Outcome, ScriptPlace } from "../contracts";
import { documentOrStatementReader, statementReader } from "../viewReader";
import diagnostics from "./sparkleSyntax.diagnostics.ts";
import pictureDiagnostics from "./unfinishedPictureOption.diagnostics.ts";
import { validationDiagnostic } from "./validationOutcome";

const TREE_DECLARATIONS: ReadonlySet<string> = nodeNameSet(["LuauLayout", "LuauComponent"]);
const LAYOUT_NAMES: ReadonlySet<string> = nodeNameSet(["LuauLayout"]);
const TREE_LINE_OPERATOR: ReadonlySet<string> = nodeNameSet(["LuauSparkleBlockAssignOperator"]);
const TREE_LINE_NAME: ReadonlySet<string> = nodeNameSet(["LuauSparkleBlockAssignName"]);
const INVALID_STRUCT_BLOCK_TOKENS: ReadonlySet<string> = nodeNameSet(["LuauStructBlockItemMark"]);
const INVALID_SPARKLE_BLOCK_TOKENS: ReadonlySet<string> = nodeNameSet([
  "LuauSparkleBlockUnknown",
  "LuauSparkleElementInvalid",
]);
const PROP_PAREN_OVERFLOW: ReadonlySet<string> = nodeNameSet([
  "LuauSparklePropParenOverflow",
  "LuauSparklePropRunOverflow",
]);
const ELEMENT_NAME_NODES: ReadonlySet<string> = nodeNameSet([
  "LuauSparkleElementName",
  "LuauSparkleEntryElementName",
  "BuiltinComponentName",
  "CustomComponentName",
]);
const SLOT_ELEMENTS: ReadonlySet<string> = new Set(["slot", "fill"]);
const LUAU_SPARKLE_PROP_ATTRIBUTES: ReadonlySet<string> = nodeNameSet([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
]);
const STYLE_ATTRIBUTE: ReadonlySet<string> = new Set(["StyleAttribute"]);
const PROP_CLOSURE: ReadonlySet<string> = nodeNameSet(["LuauSparklePropClosure"]);
const PROP_VALUES: ReadonlySet<string> = nodeNameSet([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosure",
  "LuauSparklePropParenAttribute",
]);

function hasOwnValueCheck(closure: NodeView): boolean {
  let attribute = closure.parent;
  while (attribute && !LUAU_SPARKLE_PROP_ATTRIBUTES.has(attribute.name)) attribute = attribute.parent;
  const name = attribute && sparkleAttributeName(attribute);
  return !!name && VALUE_CHECKED_PROPS.has(name.text().trim());
}

function isEmptyClosure(node: NodeView): boolean {
  const closure = firstDescendant(node, PROP_CLOSURE);
  return !!closure && !propClosureHoldsExpression(closure);
}

function elementBeforeOnLine(name: NodeView): NodeView | null {
  let element: NodeView | null = name.parent;
  while (element && element.name !== "LuauSparkleElement") element = element.parent;
  let before = element?.prevSibling ?? null;
  while (before && before.name === "Whitespace") before = before.prevSibling;
  if (before?.name !== "LuauSparkleElement") return null;
  const begin = findExplicitChild(before, "LuauSparkleElement_begin");
  return begin ? firstDescendant(begin, ELEMENT_NAME_NODES) : null;
}

type RefusedImageSlice = Extract<StyleImageSliceProp["result"], { kind: "invalid" }>;

function imageSliceReport({ reason, token }: RefusedImageSlice): Reported {
  switch (reason) {
    case "negative":
      return report(diagnostics["negative-image-slice"], { value: String(token) });
    case "count":
      return report(diagnostics["too-many-image-slices"]);
    case "unit":
      return report(diagnostics["unsupported-image-slice-unit"], { value: String(token) });
    case "unquoted":
      return report(diagnostics["unquoted-image-slices"], { value: token ?? "13.5 0 6.5 0" });
    default:
      return token ? report(diagnostics["invalid-image-slice"], { value: token }) : report(diagnostics["unread-image-slice"]);
  }
}

const invalidSyntax = (from: number, to: number): Outcome => validationDiagnostic(report(unreadDiagnostics["invalid-syntax"]), from, to);

const unreadLayoutLine = (from: number, to: number): Outcome => validationDiagnostic(report(diagnostics["unread-layout-line"]), from, to);

const colonField = ({ from, to }: NodeView): Outcome => validationDiagnostic(report(fieldDiagnostics["colon-in-field"]), from, to);

function checkStyleAttributeName(node: NodeView): Outcome[] {
  if (hasAncestorNamed(node, STYLE_ATTRIBUTE)) return [];
  const name = node.text().trim().replace(/^#/, "");
  if (!name || isStyleProperty(name)) return [];
  const variable = name.replace(/^_+/, "") || "name";
  return [validationDiagnostic(report(diagnostics["unknown-prop"], { prop: name, variable }), node.from, node.to)];
}

function checkPropClosure(node: NodeView): Outcome[] {
  const close = findExplicitChild(node, "LuauSparklePropClosure_end");
  if (!close || close.from === close.to) {
    return [validationDiagnostic(report(diagnostics["unclosed-prop-value"]), node.from, node.from + 1)];
  }
  if (!propClosureHoldsExpression(node) && !hasOwnValueCheck(node)) {
    return [validationDiagnostic(report(diagnostics["empty-prop-value"]), node.from, node.to)];
  }
  return [];
}

function checkImageSource(node: NodeView): Outcome[] {
  const found = node.inTree((tree, text) => {
    const mistake = readImageSourceMistake(tree as SyntaxNode, text);
    return mistake && { kind: mistake.kind, from: mistake.from - tree.from, to: mistake.to - tree.from };
  });
  if (!found) return [];
  const reported =
    found.kind === "options"
      ? report(diagnostics["options-on-background-image"])
      : report(pictureDiagnostics["dot-before-picture-options"]);
  return [validationDiagnostic(reported, node.from + found.from, node.from + found.to)];
}

function checkPropAttributeNode(node: NodeView, place: ScriptPlace): Outcome[] {
  const outcomes: Outcome[] = checkImageSource(node);
  if (node.name === "LuauSparklePropParenAttribute") {
    const content = findExplicitChild(node, "LuauSparklePropParenAttribute_content");
    const overflow = content && firstDescendant(content, PROP_PAREN_OVERFLOW);
    if (content && overflow) {
      const from =
        (findExplicitChild(overflow, `${overflow.name}_begin`) ?? findExplicitChild(overflow, `${overflow.name}_c1`))?.to ??
        overflow.from;
      if (from < content.to) {
        outcomes.push(invalidSyntax(from, content.to));
      }
    }
  }
  if (STYLE_PICTURE_HOSTS.has(node.name)) {
    for (const prop of readStylePictureProps(node, documentOrStatementReader(node, place))) {
      if (prop.property === "image" && prop.bound && !isEmptyClosure(node)) {
        outcomes.push(validationDiagnostic(report(diagnostics["bound-image-prop"]), prop.bound.from, prop.bound.to));
      }
      if (prop.property === "background-image" && prop.value && isPictureWithOptions(prop.value)) {
        outcomes.push(validationDiagnostic(report(diagnostics["options-on-background-image"]), prop.value.from, prop.value.to));
      }
    }
  }
  if (STYLE_IMAGE_SLICE_HOSTS.has(node.name)) {
    for (const prop of readStyleImageSliceProps(node, documentOrStatementReader(node, place))) {
      if (prop.result.kind === "invalid") {
        outcomes.push(validationDiagnostic(imageSliceReport(prop.result), prop.value.from, prop.value.to));
      }
    }
  }
  return outcomes;
}

export const SPARKLE_PROP_SYNTAX: LocalSyntaxRule = {
  name: "sparklePropSyntax",
  nodes: [
    "EventAttributeName",
    "StyleAttributeName",
    "SparkleRichTextTagUnknown",
    "LuauSparklePropClosure",
    "LuauDefine",
    ...LUAU_SPARKLE_PROP_ATTRIBUTES,
  ],
  check(node, _script, place) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    if (node.name === "EventAttributeName") {
      const name = node.text().trim();
      if (!name || SPARKLE_EVENTS.has(name)) return [];
      return [validationDiagnostic(report(diagnostics["unknown-event"], { event: name }), node.from, node.to)];
    }
    if (node.name === "StyleAttributeName") return checkStyleAttributeName(node);
    if (node.name === "SparkleRichTextTagUnknown") {
      const name = node.text().trim().replace(/^<\/?/, "").replace(/[=>].*$/s, "");
      if (!name || hasAncestorNamed(node, PROP_VALUES)) return [];
      return [validationDiagnostic(report(diagnostics["unknown-rich-text-tag"], { tag: name }), node.from, node.to)];
    }
    if (node.name === "LuauSparklePropClosure") return checkPropClosure(node);
    return checkPropAttributeNode(node, place);
  },
};

export const SPARKLE_TREE_SYNTAX: LocalSyntaxRule = {
  name: "sparkleTreeSyntax",
  nodes: [
    "LuauSparkleElementName",
    "LuauSparkleBlockAssign",
    "LuauSparkleElementEqual",
    "LuauStructInvalidColon",
    "LuauSparkleStraySlash",
    ...INVALID_SPARKLE_BLOCK_TOKENS,
    ...INVALID_STRUCT_BLOCK_TOKENS,
  ],
  check(node) {
    if (inPlainDefineKey(node, statementReader(node))) return [];
    if (node.name === "LuauSparkleElementName") {
      if (node.text() !== "clear") return [];
      const before = elementBeforeOnLine(node);
      if (!before || !hasAncestorNamed(node, LAYOUT_NAMES)) return [];
      const name = before.text();
      if (SLOT_ELEMENTS.has(name)) return [];
      return [validationDiagnostic(report(diagnostics["clear-beside-element"], { element: name }), node.from, node.to)];
    }
    if (INVALID_SPARKLE_BLOCK_TOKENS.has(node.name) || INVALID_STRUCT_BLOCK_TOKENS.has(node.name)) {
      return [invalidSyntax(node.from, node.to)];
    }
    if (node.name === "LuauSparkleStraySlash") {
      return [validationDiagnostic(report(diagnostics["stray-slashes"]), node.from, node.to)];
    }
    if (node.name === "LuauSparkleBlockAssign") {
      const name = firstDescendant(node, TREE_LINE_NAME);
      const operator = firstDescendant(node, TREE_LINE_OPERATOR);
      return [unreadLayoutLine(name?.from ?? node.from, operator?.to ?? node.to)];
    }
    if (node.name === "LuauSparkleElementEqual") {
      return [unreadLayoutLine(node.from, node.to)];
    }
    if (node.name === "LuauStructInvalidColon") {
      return [hasAncestorNamed(node, TREE_DECLARATIONS) ? unreadLayoutLine(node.from, node.to) : colonField(node)];
    }
    return [];
  },
};
