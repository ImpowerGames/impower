import type { Range } from "@codemirror/state";
import { getDescendent } from "@impower/textmate-grammar-tree/src/tree/utils/getDescendent";
import type { SyntaxNode } from "@lezer/common";
import { isColorKeyword, isHexColor } from "../../../../morph/color";
import {
  BRACE_BODY_NAMES,
  braceBodyKey,
  KEYWORD_BRACE_BODY_NAMES,
  sparkleElementKeyParts,
  sparklePartWords,
} from "../../../syntax/braceBlocks";
import { findChildByName, firstDescendant } from "../../../syntax/cstTraversal";
import { DEFINE_ASSET_TYPES } from "../../../syntax/defineSyntax";
import { isLuauName, nodeNameSet } from "../../../syntax/ruleNames";
import type { SparkdownSyntaxNodeRef } from "../../../types/documentTypes";
import { SparkdownAnnotation } from "../../SparkdownAnnotation";
import {
  pictureNameParts,
  readImageElementContent,
  readStylePictureProps,
  STYLE_PICTURE_HOSTS,
  type ContinuationOwners,
} from "../../stylePictureProp";
import type { Reference } from "../ReferenceAnnotator";
import type { DefineTraversalState } from "./defineReferences";

type ReadText = (from: number, to: number) => string;
type RefRange = Range<SparkdownAnnotation<Reference>>;

const EVENT_ATTR_CONTENT = nodeNameSet([
  "LuauEventAttribute_content",
  "LuauSparkleEventHandler",
  "LuauSparkleEventParenAttribute_content",
]);
const EVENT_HANDLER_CLOSURE = nodeNameSet(["LuauSparkleHandlerClosure"]);

function pushPropAssetPath(annotations: RefRange[], attribute: SyntaxNode, read: ReadText): void {
  const literal = getDescendent("InlinePropWordValue", attribute);
  if (!literal) return;
  const [type = "", name = "", ...rest] = read(literal.from, literal.to).split(".");
  if (rest.length > 0 || !DEFINE_ASSET_TYPES.includes(type) || !isLuauName(name)) return;
  const nameFrom = literal.from + type.length + 1;
  annotations.push(
    SparkdownAnnotation.mark<Reference>({
      symbolIds: ["." + type, type],
      kind: "read",
      linkable: true,
      firstMatchOnly: true,
    }).range(literal.from, literal.from + type.length),
    SparkdownAnnotation.mark<Reference>({
      symbolIds: [`${type}.${name}`],
      kind: "read",
      asset: { types: [type], name },
    }).range(nameFrom, nameFrom + name.length),
  );
}

export function pushStylePictureReferences(
  annotations: RefRange[],
  nodeRef: SparkdownSyntaxNodeRef,
  read: ReadText,
  continuationOwners: ContinuationOwners,
): void {
  const props = STYLE_PICTURE_HOSTS.has(nodeRef.name) ? readStylePictureProps(nodeRef.node, read) : [];
  if (nodeRef.name === "LuauSparklePropAttribute" && props[0]?.property !== "image") {
    pushPropAssetPath(annotations, nodeRef.node, read);
  }
  const pictures = props.filter((prop) => prop.property === "image");
  const shownValues =
    pictures.length > 0
      ? pictures.map((prop) => ({ value: prop.value, declaresFiltered: true }))
      : [{ value: readImageElementContent(nodeRef.node, read, continuationOwners), declaresFiltered: false }];
  for (const { value, declaresFiltered } of shownValues) {
    if (!value || !value.text || value.text === "none" || value.text.includes("(") || isHexColor(value.text.trim())) {
      continue;
    }
    const { base } = pictureNameParts(value.text);
    const colorKeyword = isColorKeyword(value.text.trim());
    const shown = (from: number, to: number, types: string[], name: string, look?: string) =>
      annotations.push(
        SparkdownAnnotation.mark<Reference>({
          selectors: [{ types, name, displayType: "image" }],
          symbolIds: types.map((type) => `${type}.${name}`),
          kind: "read",
          linkable: true,
          ...(look ? { look } : {}),
          ...(colorKeyword ? { colorKeyword } : {}),
        }).range(from, to),
      );
    const look = declaresFiltered && value.text.includes(":") ? value.text : undefined;
    if (look) {
      shown(value.from, value.to, ["filteredimage", "layeredimage", "image"], look);
    }
    const raw = read(value.from, value.to);
    const baseFrom = value.from + (raw.length - raw.trimStart().length);
    shown(baseFrom, baseFrom + raw.trimStart().split(":")[0]!.trimEnd().length, ["filteredimage", "layeredimage", "image"], base, look);
  }
}

export function collectEventHandlerReference(nodeRef: SparkdownSyntaxNodeRef, read: ReadText): RefRange | null | undefined {
  if (
    nodeRef.name !== "LuauEventAttribute" &&
    nodeRef.name !== "LuauSparkleEventAttribute" &&
    nodeRef.name !== "LuauSparkleEventParenAttribute"
  ) {
    return undefined;
  }
  const content = firstDescendant(nodeRef.node, EVENT_ATTR_CONTENT);
  const hasClosure = !!firstDescendant(nodeRef.node, EVENT_HANDLER_CLOSURE);
  if (!content || hasClosure) return null;
  const written = read(content.from, content.to);
  const raw = written.trim();
  const callee = raw.replace(/\s*\([\s\S]*\)\s*$/, "");
  if (!isLuauName(callee)) return null;
  const from = content.from + written.indexOf(callee);
  return SparkdownAnnotation.mark<Reference>({
    usage: "handler",
    ...(callee !== raw ? { called: true } : {}),
    symbolIds: [callee],
    kind: "read",
  }).range(from, from + callee.length);
}

function braceBlockPath(node: SyntaxNode, read: ReadText): string[] {
  const keys: string[] = [];
  for (let n = node.parent; n; n = n.parent) {
    if (KEYWORD_BRACE_BODY_NAMES.has(n.name)) break;
    if (!BRACE_BODY_NAMES.has(n.name)) continue;
    const key = braceBodyKey(n, read);
    if (key != null) keys.unshift(key);
  }
  return keys;
}

function pushClassWordReferences(
  annotations: RefRange[],
  defineType: string,
  words: SyntaxNode[],
  read: ReadText,
): void {
  if (defineType !== "layout" && defineType !== "component") return;
  for (const word of words) {
    const wordText = read(word.from, word.to).trim();
    annotations.push(
      SparkdownAnnotation.mark<Reference>({
        symbolIds: [`layer.${wordText}`, `style.${wordText}`],
        kind: "read",
      }).range(word.from, word.to),
    );
  }
}

export function collectSparkleStructureReferences(
  nodeRef: SparkdownSyntaxNodeRef,
  state: DefineTraversalState,
  read: ReadText,
): RefRange[] | undefined {
  if (state.inStructural && nodeRef.name === "LuauSparkleElement") {
    const references: RefRange[] = [];
    const { name, slotName, words, call } = sparkleElementKeyParts(nodeRef.node);
    if (name && !call) {
      const nameText = read(name.from, name.to).trim();
      const key = [name, ...(slotName ? [slotName] : []), ...words].map((n) => read(n.from, n.to).trim()).join(" ");
      const path = [...braceBlockPath(nodeRef.node, read), key].join(".");
      references.push(
        SparkdownAnnotation.mark<Reference>({
          declaration: "property",
          symbolIds: [`${state.defineType}.${state.defineName}.${path}`, `layer.${nameText}`],
          interdependentIds: [`style.${nameText}`],
          kind: "write",
        }).range(name.from, name.to),
      );
    }
    pushClassWordReferences(references, state.defineType, words, read);
    return references;
  }
  if (state.inStructural && nodeRef.name === "LuauSparkleElementContinuation") {
    const references: RefRange[] = [];
    const content = findChildByName(nodeRef.node, "LuauSparkleElementContinuation_content");
    if (content) pushClassWordReferences(references, state.defineType, sparklePartWords(content), read);
    return references;
  }
  if (nodeRef.name === "LuauSparkleSlotLayoutName") {
    if (state.defineType !== "layout") return [];
    const name = read(nodeRef.from, nodeRef.to);
    return [
      SparkdownAnnotation.mark<Reference>({
        selectors: [{ types: ["layout"], name, displayType: "layout" }],
        symbolIds: [`layout.${name}`],
        kind: "read",
        linkable: true,
      }).range(nodeRef.from, nodeRef.to),
    ];
  }
  if (nodeRef.name === "LuauLayoutScreenName") {
    const name = read(nodeRef.from, nodeRef.to).trim();
    return [
      SparkdownAnnotation.mark<Reference>({
        selectors: [{ types: ["screen"], name, displayType: "screen" }],
        symbolIds: [`screen.${name}`],
        kind: "read",
        linkable: true,
      }).range(nodeRef.from, nodeRef.to),
    ];
  }
  return undefined;
}
