import { getSparklePropertyName } from "../../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import type { PictureValue } from "../types/sparkleTypes";
import { LUAU_NAME_SOURCE } from "./ruleNames";

export type StylePictureName = "image" | "background-image";

const PICTURE_PROPS: ReadonlySet<string> = new Set<StylePictureName>(["image", "background-image"]);

export const stylePictureName = (key: string): StylePictureName | undefined => {
  const property = getSparklePropertyName(key);
  return PICTURE_PROPS.has(property) ? (property as StylePictureName) : undefined;
};

export const PICTURE_KIND = "image";

const PICTURE_WORD = new RegExp(`^${PICTURE_KIND}[.](${LUAU_NAME_SOURCE})((?::[^:]+)*):*$`);

export interface PictureWord {
  name: string;
  look: string;
  nameFrom: number;
}

export const readPictureWord = (word: string): PictureWord | undefined => {
  const match = PICTURE_WORD.exec(word);
  if (!match) return undefined;
  const name = match[1]!;
  return { name, look: name + match[2]!, nameFrom: PICTURE_KIND.length + 1 };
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
