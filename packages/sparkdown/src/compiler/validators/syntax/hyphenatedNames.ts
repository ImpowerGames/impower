import type { SparkdownNodeName } from "../../types/documentTypes";
import { DiagnosticSeverity } from "../../types/diagnosticTypes";
import { configDefineBodyKindAround } from "../../syntax/defineSyntax";
import type { LocalSyntaxRule, NodeView, Outcome } from "../contracts";
import { viewReader } from "../viewReader";

export const HYPHENATED_NAME_CODE = "hyphenated-name";

export const HYPHENATED_NAME =
  "A name holds letters, digits and underscores, not hyphens: write `_` where this name has `-`.";

export type AuthoredNamePlace = "anywhere" | "style key";

export const AUTHORED_NAME_NODES: Readonly<Partial<Record<SparkdownNodeName, AuthoredNamePlace>>> = {
  LuauSparkleHyphenatedName: "anywhere",
  StyleAttributeName: "anywhere",
  EventAttributeName: "anywhere",
  SelectorStateName: "anywhere",
  LuauSparkleClassName: "anywhere",
  LuauSparkleElementName: "anywhere",
  LuauSparkleEntryElementName: "anywhere",
  LuauSparkleSlotName: "anywhere",
  LuauSparkleSlotLayoutName: "anywhere",
  CustomComponentName: "style key",
  BuiltinComponentName: "style key",
};

export const OTHER_NAME_NODES: Readonly<Record<string, readonly SparkdownNodeName[]>> = {
  "Luau code, where `-` subtracts and `--` begins a comment": [
    "LuauAlternatorAssignmentName",
    "LuauAttributeListName",
    "LuauAttributeName",
    "LuauDivertTargetType",
    "LuauDocParamName",
    "LuauFunctionName",
    "LuauFunctionParameter",
    "LuauInvalidStatementName",
    "LuauLabelName",
    "LuauNewClassName",
    "LuauNewKindName",
    "LuauParameterName",
    "LuauPropertyName",
    "LuauStdLibConstants",
    "LuauStdLibFunctions",
    "LuauStdLibMethods",
    "LuauTypeofFunctionName",
    "LuauTypePropertyName",
    "LuauUnitKeywords",
    "LuauUnreadName",
    "LuauVariableName",
    "LuauVariadicParameter",
    "LuauVariadicType",
    "LuauVariadicTypePack",
  ],
  "a define key that is a Luau keyword, which holds no hyphen": ["LuauDefineKeywordKey"],
  "a header name, whose header rule reports a hyphen": [
    "LuauDefineKindName",
    "LuauDefineName",
    "LuauDefineParentName",
    "LuauLayoutScreenName",
  ],
  "story text, dialogue and story commands": [
    "AssetCommandAddOperator",
    "AssetCommandFileName",
    "AssetCommandFilteredFileName",
    "AssetCommandFilterName",
    "AssetCommandFilterOperator",
    "AssetCommandTarget",
    "AudioCommand",
    "BlockTransitional",
    "MidLineBlockTransitional",
    "DialogueCharacterName",
    "DialogueCharacterPositionContent",
    "DialogueCharacterSpeaker",
    "ImageCommand",
    "InlineTransitional",
    "NameValue",
    "TextCommand",
    "TextDirective",
    "WriteTarget",
  ],
  "the operator before a name": [
    "EventAttributeOperator",
    "LuauSparkleClassDot",
    "SelectorPseudoClassOperator",
    "SelectorStateOperator",
    "StyleAttributeOperator",
  ],
  "CSS, written as CSS": ["SelectorPseudoClassName", "StylingFunctionName"],
  "a keyframe position": ["LuauKeyframeSelector"],
  "a parenthesised key's name, which CustomComponentName, tried first, always reads": ["PropertyName"],
};

const COMMENT_NODES: ReadonlySet<string> = new Set<SparkdownNodeName>([
  "LuauComment",
  "LuauBlockComment",
  "LuauLineComment",
  "LuauDocLineComment",
  "SparkdownBlockComment",
  "SparkdownInlineComment",
  "SparkdownLineComment",
]);

const NAME_CHAR = /^[0-9_\p{L}]$/u;

const rootOf = (node: NodeView): NodeView => {
  let root = node;
  while (root.parent) root = root.parent;
  return root;
};

const insideComment = (root: NodeView, pos: number): boolean => {
  let node: NodeView | null = root;
  while (node) {
    if (COMMENT_NODES.has(node.name)) return true;
    let next: NodeView | null = null;
    for (let child: NodeView | null = node.firstChild; child; child = child.nextSibling) {
      if (child.from <= pos && pos < child.to) {
        next = child;
        break;
      }
    }
    node = next;
  }
  return false;
};

const ancestorNamed = (node: NodeView, name: string): NodeView | null => {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name === name) return parent;
  }
  return null;
};

const isAuthoredName = (node: NodeView, read: (from: number, to: number) => string): boolean => {
  const place = AUTHORED_NAME_NODES[node.name as SparkdownNodeName];
  if (!place) return false;
  const key = ancestorNamed(node, "LuauDefineParenKeyText");
  if (!key) return place === "anywhere";
  const kind = configDefineBodyKindAround(key, read);
  return place === "anywhere" ? kind !== null : kind === "style";
};

const nameRun = (node: NodeView, root: NodeView, read: (from: number, to: number) => string) => {
  const joins = (pos: number) => {
    if (pos < root.from || pos >= root.to) return false;
    const char = read(pos, pos + 1);
    const candidate =
      char === "-" ||
      NAME_CHAR.test(char) ||
      (char === "@" &&
        pos > root.from &&
        pos + 1 < root.to &&
        NAME_CHAR.test(read(pos - 1, pos)) &&
        NAME_CHAR.test(read(pos + 1, pos + 2)));
    return candidate && !insideComment(root, pos);
  };
  let from = node.from;
  while (joins(from - 1)) from -= 1;
  let to = node.to;
  while (joins(to)) to += 1;
  return { from, to };
};

const authoredNamesWithin = (node: NodeView, from: number, to: number, found: NodeView[]) => {
  for (let child: NodeView | null = node.firstChild; child; child = child.nextSibling) {
    if (child.to <= from || child.from >= to) continue;
    if (AUTHORED_NAME_NODES[child.name as SparkdownNodeName]) found.push(child);
    authoredNamesWithin(child, from, to, found);
  }
  return found;
};

export const HYPHENATED_NAMES: LocalSyntaxRule = {
  name: "hyphenatedNames",
  nodes: Object.keys(AUTHORED_NAME_NODES),
  check(node) {
    const place = AUTHORED_NAME_NODES[node.name as SparkdownNodeName];
    if (!place) return [];
    const key = ancestorNamed(node, "LuauDefineParenKeyText");
    if (!key && place !== "anywhere") return [];
    const root = rootOf(node);
    const read = viewReader(root);
    if (key) {
      const kind = configDefineBodyKindAround(key, read);
      if (place === "anywhere" ? kind === null : kind !== "style") return [];
    }
    const run = nameRun(node, root, read);
    if (!read(run.from, run.to).includes("-")) return [];
    const first = authoredNamesWithin(root, run.from, run.to, []).find((other) => isAuthoredName(other, read));
    if (
      first &&
      (first.from < node.from || (first.from === node.from && (first.to !== node.to || first.name !== node.name)))
    ) {
      return [];
    }
    const outcome: Outcome = {
      kind: "diagnostic",
      from: run.from,
      to: run.to,
      code: HYPHENATED_NAME_CODE,
      severity: DiagnosticSeverity.Error,
      message: HYPHENATED_NAME,
    };
    return [outcome];
  },
};
