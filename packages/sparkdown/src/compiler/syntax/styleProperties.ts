import { hyphenateName } from "../../../../sparkle-style-transformer/src/utils/hyphenateName";
import {
  CUSTOM_PROPERTY_ALIASES,
  ENGINE_PROPS,
  isAliasedAttributeProp,
  isReservedAttribute,
} from "./styleConstants";
import VALID_STYLE_PROPS_DATA from "./validStyleProps.json";

const VALID_STYLE_PROPS = new Set<string>(VALID_STYLE_PROPS_DATA.props);

const normalizeStylePropName = (name: string): string =>
  name
    .replace(/_/g, "-")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();

export function isStyleProperty(name: string): boolean {
  const hyphenated = hyphenateName(name);
  const normalized = normalizeStylePropName(name);
  return (
    (name.length > 2 && name.startsWith("__")) ||
    (hyphenated.startsWith("data-") && !isReservedAttribute(hyphenated)) ||
    hyphenated.startsWith("aria-") ||
    isAliasedAttributeProp(name) ||
    ENGINE_PROPS.has(name) ||
    CUSTOM_PROPERTY_ALIASES.has(normalized) ||
    VALID_STYLE_PROPS.has(name) ||
    VALID_STYLE_PROPS.has(normalized)
  );
}
