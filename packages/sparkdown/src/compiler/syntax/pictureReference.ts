import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import type { PictureValue } from "../types/sparkleTypes";
import { PICTURE_KIND } from "./luauTreeHelpers";

export type StylePictureName = "image" | "background-image";

const PICTURE_PROPS: ReadonlySet<string> = new Set<StylePictureName>(["image", "background-image"]);

export const stylePictureName = (key: string): StylePictureName | undefined => {
  const property = getSparklePropertyName(key);
  return PICTURE_PROPS.has(property) ? (property as StylePictureName) : undefined;
};

export const pictureValue = (look: string): PictureValue => ({
  $type: look.includes(":") ? "filteredimage" : PICTURE_KIND,
  $name: look,
});

const PICTURE_TYPES: ReadonlySet<unknown> = new Set(["image", "layeredimage", "filteredimage"]);

export const isPictureValue = (value: unknown): value is PictureValue =>
  typeof value === "object" &&
  value !== null &&
  "$type" in value &&
  PICTURE_TYPES.has(value.$type) &&
  "$name" in value &&
  typeof value.$name === "string";
