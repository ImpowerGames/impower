import type { BodyNode, ElementNode } from "../types/sparkleTypes";

export const CONTENT_TAG = "content";

export const TEMPLATE_TAG = "template";

export const KIND_PROP = "kind";

export const BUILT_IN_LINE_KINDS: readonly string[] = ["dialogue", "action", "title", "heading", "transitional"];

export const isBuiltInLineKind = (name: string): boolean => BUILT_IN_LINE_KINDS.includes(name);

export const isContent = (node: ElementNode): boolean => node.tag === CONTENT_TAG;

export const takesKindProp = (node: ElementNode): boolean => isContent(node) || node.tag === TEMPLATE_TAG;

const KIND_NAME = /^[\p{L}_][\p{L}\p{N}_-]*$/u;

export const isKindName = (value: unknown): value is string => typeof value === "string" && KIND_NAME.test(value);

export const writtenKind = (node: ElementNode): string | undefined => {
  const prop = Object.hasOwn(node.props ?? {}, KIND_PROP) ? node.props[KIND_PROP] : undefined;
  return prop?.kind === "literal" && isKindName(prop.value) ? prop.value : undefined;
};

export const kindOf = (node: ElementNode, around?: string): string | undefined =>
  takesKindProp(node) ? (writtenKind(node) ?? (isContent(node) ? around : undefined)) : undefined;

export const kindWithin = (node: BodyNode, around: string): string =>
  node.kind === "element" && node.tag === TEMPLATE_TAG ? kindAround(node, around) : around;

export const kindAround = <Around extends string | undefined>(template: ElementNode, around: Around): string | Around =>
  writtenKind(template) ?? around;
