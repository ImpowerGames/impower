import { getCssImageSlice } from "../utils/imageSlice.js";
import {
  getCssAnchorVisibility,
  getCssAnimation,
  getCssBasis,
  getCssBgAlign,
  getCssBgFit,
  getCssBlend,
  getCssBorderStyle,
  getCssChildAlign,
  getCssChildArrangement,
  getCssChildColumns,
  getCssChildJustify,
  getCssChildOverflow,
  getCssColor,
  getCssContent,
  getCssContainIntrinsicSize,
  getCssContentVisibility,
  getCssCorner,
  getCssDimension,
  getCssDisplay,
  getCssDuration,
  getCssEase,
  getCssFilter,
  getCssFlex,
  getCssGlow,
  getCssGrow,
  getCssImage,
  getCssPictureName,
  getCssInteractable,
  getCssIterations,
  getCssMask,
  getCssOrder,
  getCssOutlineStyle,
  getCssOverflow,
  getCssPosition,
  getCssProperty,
  getCssRatio,
  getCssRepeat,
  getCssRing,
  getCssRotate,
  getCssScale,
  getCssSelectable,
  getCssShadow,
  getCssShadowInset,
  getCssShrink,
  getCssSize,
  getCssTextAlign,
  getCssTextDecorationLine,
  getCssTextFont,
  getCssTextLeading,
  getCssTextOverflow,
  getCssTextSize,
  getCssTextStroke,
  getCssTextStyle,
  getCssTextWeight,
  getCssTextWhitespace,
  getCssTranslate,
  getCssVisible,
  getCssZ,
} from "../utils/transformers.js";
import type {
  StyleTransformer,
  ThemeVariables,
} from "../types/themeVariables.js";
import { getCssWideKeyword } from "../utils/getCssWideKeyword.js";

const get = (v: string) => v;

const duration = (v: string) => getCssDuration(v);

const keepCssWideKeywords = <T extends Record<string, StyleTransformer>>(
  transformers: T,
): T =>
  Object.fromEntries(
    Object.entries(transformers).map(([name, transform]) => [
      name,
      (value: any, theme: ThemeVariables) =>
        getCssWideKeyword(value) ?? transform(value, theme),
    ]),
  ) as T;

export const STYLE_TRANSFORMERS = keepCssWideKeywords({
  displayed: getCssDisplay,

  position: getCssPosition,

  aspect: getCssRatio,

  overflow: getCssOverflow,
  "overflow-x": getCssOverflow,
  "overflow-y": getCssOverflow,

  z: getCssZ,

  width: getCssDimension,
  "width-min": getCssDimension,
  "width-max": getCssDimension,

  height: getCssDimension,
  "height-min": getCssDimension,
  "height-max": getCssDimension,

  corner: getCssCorner,
  "corner-top-left": getCssCorner,
  "corner-top-right": getCssCorner,
  "corner-bottom-right": getCssCorner,
  "corner-bottom-left": getCssCorner,

  "outline-width": getCssSize,
  "outline-color": getCssColor,
  "outline-style": getCssOutlineStyle,

  "border-width": getCssSize,
  "border-width-top": getCssSize,
  "border-width-right": getCssSize,
  "border-width-bottom": getCssSize,
  "border-width-left": getCssSize,
  "border-color": getCssColor,
  "border-color-top": getCssColor,
  "border-color-right": getCssColor,
  "border-color-bottom": getCssColor,
  "border-color-left": getCssColor,
  "border-style": getCssBorderStyle,
  "border-style-top": getCssBorderStyle,
  "border-style-right": getCssBorderStyle,
  "border-style-bottom": getCssBorderStyle,
  "border-style-left": getCssBorderStyle,

  anchor: getCssSize,
  "anchor-top": getCssSize,
  "anchor-right": getCssSize,
  "anchor-bottom": getCssSize,
  "anchor-left": getCssSize,

  "anchor-id": get,
  "anchor-to": get,
  "anchor-placement": get,
  "anchor-bounds": get,
  "anchor-try": get,
  "anchor-try-fallbacks": get,
  "anchor-try-order": get,
  "anchor-visibility": getCssAnchorVisibility,

  margin: getCssSize,
  "margin-top": getCssSize,
  "margin-right": getCssSize,
  "margin-bottom": getCssSize,
  "margin-left": getCssSize,

  padding: getCssSize,
  "padding-top": getCssSize,
  "padding-right": getCssSize,
  "padding-bottom": getCssSize,
  "padding-left": getCssSize,

  "child-arrangement": getCssChildArrangement,
  "child-columns": getCssChildColumns,
  "child-gap": getCssSize,
  "list-mark": get,
  "child-align": getCssChildAlign,
  "child-justify": getCssChildJustify,
  "child-overflow": getCssChildOverflow,

  "self-align": getCssChildAlign,

  flex: getCssFlex,
  grow: getCssGrow,
  shrink: getCssShrink,
  basis: getCssBasis,
  order: getCssOrder,

  fill: getCssColor,
  stroke: getCssColor,
  "stroke-width": getCssSize,

  visible: getCssVisible,
  interactable: getCssInteractable,
  selectable: getCssSelectable,

  cursor: get,

  "text-font": getCssTextFont,
  "text-size": getCssTextSize,
  "text-leading": getCssTextLeading,
  "text-tracking": get,
  "text-weight": getCssTextWeight,
  "text-style": getCssTextStyle,
  "text-case": get,
  "text-align": getCssTextAlign,
  "text-overflow": getCssTextOverflow,
  "text-whitespace": getCssTextWhitespace,
  "text-color": getCssColor,
  "text-stroke": getCssTextStroke,
  "text-decoration-line": getCssTextDecorationLine,
  "text-decoration-color": getCssColor,
  "text-decoration-thickness": getCssSize,
  "text-underline-offset": getCssSize,

  "background-color": getCssColor,
  "background-image": getCssImage,
  "background-repeat": getCssRepeat,
  "background-align": getCssBgAlign,
  "background-fit": getCssBgFit,

  mask: getCssMask,

  clip: get,

  shadow: getCssShadow,
  "shadow-inset": getCssShadowInset,
  glow: getCssGlow,
  ring: getCssRing,

  filter: getCssFilter,
  "backdrop-filter": getCssFilter,

  blend: getCssBlend,

  opacity: get,

  translate: getCssTranslate,
  rotate: getCssRotate,
  scale: getCssScale,

  pivot: get,

  "transition-delay": duration,
  "transition-duration": duration,
  "transition-easing": getCssEase,
  "transition-property": getCssProperty,
  transition: getCssProperty,

  animation: getCssAnimation,
  "animation-delay": duration,
  "animation-duration": duration,
  "animation-easing": getCssEase,
  "animation-iterations": getCssIterations,
  "animation-direction": get,
  "animation-fill": get,
  "animation-state": get,

  "content-visibility": getCssContentVisibility,
  "contain-intrinsic-size": getCssContainIntrinsicSize,

  "fill-color": getCssColor,
  "track-color": getCssColor,
  "thumb-background-color": getCssColor,
  "thumb-border-color": getCssColor,
  "thumb-size": getCssSize,

  content: getCssContent,

  "accent-color": getCssColor,
  "caret-color": getCssColor,

  "spinner-color": getCssColor,

  image: getCssPictureName,
  "image-slice": getCssImageSlice,
} as const);
