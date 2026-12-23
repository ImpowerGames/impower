import { hyphenateName } from "../../../../../sparkle-style-transformer/src/utils/hyphenateName";
import {
  imageSliceDiagnosticMessage,
  isPictureWithOptions,
  readStyleImageSliceProps,
  readStylePictureProps,
  STYLE_IMAGE_SLICE_HOSTS,
  STYLE_PICTURE_HOSTS,
} from "../../documents/stylePictureProp";
import { firstDescendant, hasAncestorNamed } from "../../syntax/cstTraversal";
import { findExplicitChild, nodeNameSet, propClosureHoldsExpression } from "../../syntax/ruleNames";
import {
  CUSTOM_PROPERTY_ALIASES,
  ENGINE_PROPS,
  isAliasedAttributeProp,
  isReservedAttribute,
} from "../../syntax/styleConstants";
import { inPlainDefineKey } from "../../syntax/styleSyntax";
import VALID_STYLE_PROPS_DATA from "../../syntax/validStyleProps.json";

const FIELD_COLON = "Expected '=' when parsing field, got ':'";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import type { LocalSyntaxRule, NodeView, Outcome, ScriptPlace } from "../contracts";
import { documentOrStatementReader, statementReader } from "../viewReader";
import { validationDiagnostic } from "./validationOutcome";

const VALID_SPARKLE_EVENTS = new Set([
  "click", "mousedown", "mouseenter", "mouseleave", "mousemove", "mouseout",
  "mouseover", "mouseup",
  "pointercancel", "pointerdown", "pointerenter", "pointerleave", "pointermove",
  "pointerout", "pointerover", "pointerup", "gotpointercapture",
  "lostpointercapture",
  "touchcancel", "touchend", "touchmove", "touchstart",
  "drag", "dragend", "dragenter", "dragleave", "dragover", "dragstart", "drop",
  "wheel",
  "scroll", "scrollend",
  "input", "change",
  "keydown", "keyup", "keypress",
  "focus", "focusin", "focusout", "blur",
]);

const VALID_STYLE_PROPS = new Set<string>(VALID_STYLE_PROPS_DATA.props);

const TREE_LINE_FORM =
  "A line in a view, component or screen is an element or a control block: write the element's content after its name (`image \"black\"`), a prop on its head (`stage #color=white`) and its children in a block (`stage { … }`).";

const STRAY_SLASH =
  "`//` is not read here. Start a comment with `--`, or put a value to compute in `{ }`, such as `#child_gap={n // 2}`.";

const TREE_DECLARATIONS: ReadonlySet<string> = nodeNameSet(["LuauView", "LuauComponent", "LuauScreen"]);
const VIEW_NAMES: ReadonlySet<string> = nodeNameSet(["LuauView"]);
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
const LUAU_SPARKLE_PROP_ATTRIBUTES: ReadonlySet<string> = nodeNameSet([
  "LuauSparklePropAttribute",
  "LuauSparklePropClosureAttribute",
  "LuauSparklePropParenAttribute",
]);
const PROP_ATTRIBUTE_NAME: ReadonlySet<string> = nodeNameSet(["StyleAttributeName"]);
const STYLE_ATTRIBUTE: ReadonlySet<string> = new Set(["StyleAttribute"]);
const BOUND_PROP_VALUE: ReadonlySet<string> = nodeNameSet([
  "LuauSparklePropClosure",
  "LuauInterpolatedStringExpression",
  "LuauFunctionCallShorthand",
]);

function normalizeStylePropName(name: string): string {
  return name
    .replace(/_/g, "-")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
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

function checkStyleAttributeName(node: NodeView): Outcome[] {
  if (hasAncestorNamed(node, STYLE_ATTRIBUTE)) return [];
  const name = node.text().trim().replace(/^#/, "");
  const hyphenated = hyphenateName(name);
  const isPassThrough =
    (name.length > 2 && name.startsWith("__")) ||
    (hyphenated.startsWith("data-") && !isReservedAttribute(hyphenated)) ||
    hyphenated.startsWith("aria-") ||
    isAliasedAttributeProp(name) ||
    ENGINE_PROPS.has(name) ||
    CUSTOM_PROPERTY_ALIASES.has(normalizeStylePropName(name));
  if (!name || isPassThrough || VALID_STYLE_PROPS.has(name) || VALID_STYLE_PROPS.has(normalizeStylePropName(name))) {
    return [];
  }
  const customName = name.replace(/^_+/, "") || "name";
  return [
    validationDiagnostic(
      `Unrecognized prop \`#${name}\` — not a known style property, so it has no effect\n> Sparkle props are style property names (\`background_color\`, \`gap\`, \`padding\`) or short aliases; use \`#__${customName}\` for a custom CSS variable`,
      node.from,
      node.to,
      DiagnosticSeverity.Warning,
    ),
  ];
}

function checkPropClosure(node: NodeView): Outcome[] {
  const close = findExplicitChild(node, "LuauSparklePropClosure_end");
  if (!close || close.from === close.to) {
    return [
      validationDiagnostic(
        "This prop's value is missing its closing `}`. Without it, the value runs to the next line that starts with `end`, `else`, `elseif` or `case`, the next `scene` or `branch`, or the end of the file.",
        node.from,
        node.from + 1,
        DiagnosticSeverity.Error,
      ),
    ];
  }
  if (!propClosureHoldsExpression(node)) {
    return [
      validationDiagnostic(
        "This prop's braces hold no expression; write its value between `{` and `}`.",
        node.from,
        node.to,
        DiagnosticSeverity.Error,
      ),
    ];
  }
  return [];
}

function checkPropAttributeNode(node: NodeView, place: ScriptPlace): Outcome[] {
  const outcomes: Outcome[] = [];
  if (node.name === "LuauSparklePropParenAttribute") {
    const content = findExplicitChild(node, "LuauSparklePropParenAttribute_content");
    const overflow = content && firstDescendant(content, PROP_PAREN_OVERFLOW);
    if (content && overflow) {
      const from =
        (findExplicitChild(overflow, `${overflow.name}_begin`) ?? findExplicitChild(overflow, `${overflow.name}_c1`))?.to ??
        overflow.from;
      if (from < content.to) {
        outcomes.push(validationDiagnostic("Invalid syntax", from, content.to, DiagnosticSeverity.Error));
      }
    }
  }
  if (STYLE_PICTURE_HOSTS.has(node.name)) {
    for (const prop of readStylePictureProps(node, documentOrStatementReader(node, place))) {
      if (prop.property === "image" && prop.bound) {
        outcomes.push(
          validationDiagnostic("`image` takes a written picture, not a bound value.", prop.bound.from, prop.bound.to, DiagnosticSeverity.Warning),
        );
      }
      if (prop.property === "background-image" && prop.value && isPictureWithOptions(prop.value.text)) {
        outcomes.push(
          validationDiagnostic(
            "A background image is drawn still and takes no options. Set `image` to choose a layered picture's options.",
            prop.value.from,
            prop.value.to,
            DiagnosticSeverity.Warning,
          ),
        );
      }
    }
  }
  if (STYLE_IMAGE_SLICE_HOSTS.has(node.name)) {
    for (const prop of readStyleImageSliceProps(node, documentOrStatementReader(node, place))) {
      if (prop.result.kind === "invalid") {
        outcomes.push(
          validationDiagnostic(imageSliceDiagnosticMessage(prop.result), prop.value.from, prop.value.to, DiagnosticSeverity.Warning),
        );
      }
    }
  }
  if (LUAU_SPARKLE_PROP_ATTRIBUTES.has(node.name)) {
    const nameNode = firstDescendant(node, PROP_ATTRIBUTE_NAME);
    const bound = firstDescendant(node, BOUND_PROP_VALUE);
    if (nameNode && bound && nameNode.text().trim().replace(/^#/, "") === "clear") {
      outcomes.push(
        validationDiagnostic(
          "`#clear` takes no bound value; the mark is read once when the view is built, so this element is never emptied after its line. Write `#clear` bare, or `#clear=true` or `#clear=false`.",
          node.from,
          node.to,
          DiagnosticSeverity.Error,
        ),
      );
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
      if (!name || VALID_SPARKLE_EVENTS.has(name)) return [];
      return [
        validationDiagnostic(
          `Unrecognized event \`@${name}\` — Sparkle dispatches a fixed set of events, so this handler never fires\n> e.g. \`@click\`, \`@input\`, \`@change\`, \`@keydown\``,
          node.from,
          node.to,
          DiagnosticSeverity.Warning,
        ),
      ];
    }
    if (node.name === "StyleAttributeName") return checkStyleAttributeName(node);
    if (node.name === "SparkleRichTextTagUnknown") {
      const name = node.text().trim().replace(/^<\/?/, "").replace(/[=>].*$/s, "");
      if (!name || hasAncestorNamed(node, LUAU_SPARKLE_PROP_ATTRIBUTES)) return [];
      return [
        validationDiagnostic(
          `Unrecognized rich text tag \`<${name}>\` — not a known inline tag, so it renders literally instead of styling anything\n> Styling tags are \`<b>\`, \`<i>\`, \`<u>\`, \`<s>\`, \`<sub>\`, \`<sup>\`, \`<mark=…>\`, \`<color=…>\`, \`<size=…>\`; wrap text in \`<noparse>…</noparse>\` to keep angle brackets literal`,
          node.from,
          node.to,
          DiagnosticSeverity.Warning,
        ),
      ];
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
      if (!before || !hasAncestorNamed(node, VIEW_NAMES)) return [];
      const name = before.text();
      return [
        validationDiagnostic(
          `\`clear\` here starts a second element named \`clear\`, so \`${name}\` keeps its content after its line\n> Write \`${name} #clear\` to empty \`${name}\` after its line, or put a \`;\` between two elements on one line`,
          node.from,
          node.to,
          DiagnosticSeverity.Warning,
        ),
      ];
    }
    if (INVALID_SPARKLE_BLOCK_TOKENS.has(node.name) || INVALID_STRUCT_BLOCK_TOKENS.has(node.name)) {
      return [validationDiagnostic("Invalid syntax", node.from, node.to, DiagnosticSeverity.Error)];
    }
    if (node.name === "LuauSparkleStraySlash") {
      return [validationDiagnostic(STRAY_SLASH, node.from, node.to, DiagnosticSeverity.Error)];
    }
    if (node.name === "LuauSparkleBlockAssign") {
      const name = firstDescendant(node, TREE_LINE_NAME);
      const operator = firstDescendant(node, TREE_LINE_OPERATOR);
      return [validationDiagnostic(TREE_LINE_FORM, name?.from ?? node.from, operator?.to ?? node.to, DiagnosticSeverity.Error)];
    }
    if (node.name === "LuauSparkleElementEqual") {
      return [validationDiagnostic(TREE_LINE_FORM, node.from, node.to, DiagnosticSeverity.Error)];
    }
    if (node.name === "LuauStructInvalidColon") {
      const message = hasAncestorNamed(node, TREE_DECLARATIONS) ? TREE_LINE_FORM : FIELD_COLON;
      return [validationDiagnostic(message, node.from, node.to, DiagnosticSeverity.Error)];
    }
    return [];
  },
};
