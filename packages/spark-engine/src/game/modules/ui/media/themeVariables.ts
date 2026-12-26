import { ownEntry } from "../../../core/utils/ownEntry";
import { escapeCssIdentifier } from "../../../../../../sparkle-style-transformer/src/utils/themeVariableName";
import type { AnimationTiming } from "../types/AnimationTiming";
import { getVarName } from "../utils/getVarName";
import { timingFunction } from "../utils/lineAnimations";
import type { UIContext } from "./PictureResolver";

export const imageUrl = (src: string): string => `url("${src}")`;

const authored = <T>(records: Readonly<Record<string, T>> | undefined): [name: string, record: T][] =>
  Object.entries(records ?? {}).filter(([name]) => !name.startsWith("$"));

const cssTime = (value: number | string | undefined): string =>
  typeof value === "number" || (typeof value === "string" && /^-?(?:\d+\.?\d*|\.\d+)$/.test(value))
    ? `${value}s`
    : value || "0s";

export function animationShorthand(context: UIContext | undefined, name: string, timing: AnimationTiming | undefined): string {
  const easing = timing?.easing;
  const ease = easing ? ownEntry(context?.ease, easing) : undefined;
  const iterations = timing?.iterations;
  const fill = timing?.fill;
  return [
    cssTime(timing?.duration),
    (ease && !easing!.startsWith("$") ? timingFunction(ease) : easing) || "ease",
    cssTime(timing?.delay),
    iterations === Infinity ? "infinite" : (iterations?.toString() ?? "1"),
    timing?.direction || "normal",
    !fill || fill === "auto" ? "none" : fill,
    "running",
    escapeCssIdentifier(name),
  ].join(" ");
}

export function themeVariables(
  context: UIContext | undefined,
  layeredSources: (name: string) => string[],
): Record<string, string> {
  const variables: Record<string, string> = {};
  const set = (kind: string, name: string, value: string | undefined) => {
    if (value) {
      variables[getVarName(kind, name)] = value;
    }
  };
  for (const [name, image] of authored(context?.image)) {
    set("image", name, imageUrl(image.src));
  }
  for (const [name] of authored(context?.layeredimage)) {
    if (!Object.hasOwn(variables, getVarName("image", name))) {
      set("image", name, layeredSources(name).map(imageUrl).reverse().join(", "));
    }
  }
  for (const [name, color] of authored(context?.color)) {
    set("color", name, color.value);
  }
  for (const [name, ease] of authored(context?.ease)) {
    set("ease", name, timingFunction(ease));
  }
  for (const [name, animation] of authored(context?.animation)) {
    set("animation", name, animationShorthand(context, name, animation.timing));
  }
  for (const [name, font] of authored(context?.font)) {
    const family = font?.font_family;
    set("font", name, escapeCssIdentifier(typeof family === "string" && family ? family : name));
  }
  return variables;
}
