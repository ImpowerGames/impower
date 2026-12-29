import { hyphenateName } from "../../../../sparkle-style-transformer/src/utils/hyphenateName";
import { PRESENCE_ATTRIBUTE, STYLE_IMAGE_ATTRIBUTE, GAME_WIDE_STATES, type GameWideStateName, isAtRuleState, NO_LINE_LABEL, PRESENCE_STATES, type Presence, selectorStateArguments, type SelectorPlace, SHOWING_STATE, SPEAKER_STATE, VARIANT_STATE, WRITTEN_SELECTOR_STATES } from "../../../../sparkle-style-transformer/src/utils/sparkleSelector";

export const ASSET_TYPES = [
  "image",
  "audio",
  "font",
  "video",
  "layeredimage",
  "filteredimage",
] as const;

export { PRESENCE_ATTRIBUTE, STYLE_IMAGE_ATTRIBUTE };

export const DATA_ATTRIBUTE_PROPS: ReadonlySet<string> = new Set(["tooltip", "variant", "speaker", "kind"]);

export const ENGINE_PROPS: ReadonlySet<string> = new Set([
  "clear", "add", "from", "advance", "pause", "replace", "carry", "stack", "swap",
]);

export const ARIA_ATTRIBUTE_ALIASES: ReadonlyMap<string, string> = new Map([
  ["busy", "aria-busy"],
  ["invalid", "aria-invalid"],
  ["label", "aria-label"],
]);

export const CUSTOM_PROPERTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ["spinner-color", "--spinner-color"],
  ["image", "--image"],
  ["image-slice", "--image-slice"],
]);

export const isAliasedAttributeProp = (prop: string): boolean =>
  DATA_ATTRIBUTE_PROPS.has(prop) || ARIA_ATTRIBUTE_ALIASES.has(prop);

export const ATTRIBUTE_PROPS: ReadonlySet<string> = new Set([
  "href", "target", "rel", "download", "ping", "referrerpolicy",
  "src", "srcset", "sizes", "alt", "poster", "preload", "crossorigin",
  "loading", "decoding",
  "type", "name", "value", "for", "form", "placeholder", "min", "max", "step",
  "rows", "cols", "wrap", "maxlength", "minlength", "size", "pattern", "list",
  "accept", "capture", "multiple", "autocomplete", "inputmode", "enterkeyhint",
  "autocapitalize", "spellcheck",
  "open", "disabled", "readonly", "required", "checked", "selected", "hidden",
  "autofocus", "controls", "autoplay", "loop", "muted", "inert", "popover",
  "colspan", "rowspan", "scope", "headers", "span",
  "id", "role", "title", "lang", "dir", "tabindex", "datetime", "draggable",
  "part", "slot",
]);

export const BOOLEAN_ATTRIBUTES: ReadonlySet<string> = new Set([
  "open", "disabled", "readonly", "required", "checked", "selected",
  "multiple", "hidden", "autofocus", "controls", "autoplay", "loop", "muted",
  "inert", "popover",
]);

export const WIDGET_CONTROL_ATTRIBUTE = "data-widget-control";

export const HANDLER_ATTRIBUTE = "data-ui-handler";

export const DISPLAY_TARGET_ATTRIBUTE = "data-display-target";

export const STREAM_ATTRIBUTE = "data-stream";

export const STREAM_STACK_ATTRIBUTE = "data-stream-stack";

export const STREAM_RESERVED_ATTRIBUTE = "data-stream-reserved";

export const STREAM_FROM_ATTRIBUTE = "data-stream-from";

export const STREAM_ORIGIN_ATTRIBUTE = "data-stream-origin";

export const HELD_ROOM_ATTRIBUTE = "data-held-room";

export const SWAP_STATE_ATTRIBUTE = "data-swap-state";

export const DISPLAY_TARGETS: readonly string[] = [
  "backdrop",
  "portrait",
  "speakername",
  "speakerparen",
  "title",
  "heading",
  "transitional",
  "dialogue",
  "action",
  "choice",
];

const RESERVED_ATTRIBUTES = new Set([
  WIDGET_CONTROL_ATTRIBUTE,
  HANDLER_ATTRIBUTE,
  DISPLAY_TARGET_ATTRIBUTE,
  PRESENCE_ATTRIBUTE,
  STYLE_IMAGE_ATTRIBUTE,
  STREAM_ATTRIBUTE,
  STREAM_STACK_ATTRIBUTE,
  STREAM_RESERVED_ATTRIBUTE,
  STREAM_FROM_ATTRIBUTE,
  STREAM_ORIGIN_ATTRIBUTE,
  HELD_ROOM_ATTRIBUTE,
  SWAP_STATE_ATTRIBUTE,
]);

export const isReservedAttribute = (prop: string): boolean =>
  RESERVED_ATTRIBUTES.has(hyphenateName(prop).toLowerCase());

export const isAttributeProp = (written: string): boolean => {
  const prop = hyphenateName(written);
  return (
    !isReservedAttribute(prop) &&
    (ATTRIBUTE_PROPS.has(prop) ||
      isAliasedAttributeProp(prop) ||
      prop.startsWith("aria-") ||
      prop.startsWith("data-"))
  );
};

export const toDataAttributeName = (written: string): string => {
  const prop = hyphenateName(written);
  return ARIA_ATTRIBUTE_ALIASES.get(prop) ?? (DATA_ATTRIBUTE_PROPS.has(prop) ? `data-${prop}` : prop);
};

export const KNOWN_SELECTOR_STATES: ReadonlySet<string> = WRITTEN_SELECTOR_STATES;

export const isKnownSelectorState = (name: string): boolean => KNOWN_SELECTOR_STATES.has(name);

export {
  GAME_WIDE_STATES,
  isAtRuleState,
  NO_LINE_LABEL,
  PRESENCE_STATES,
  selectorStateArguments,
  SHOWING_STATE,
  SPEAKER_STATE,
  VARIANT_STATE,
  type GameWideStateName,
  type Presence,
  type SelectorPlace,
};
