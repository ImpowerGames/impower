import { getSparklePropertyName } from "../../../sparkle-style-transformer/src/utils/getCssEquivalent";
import {
  escapeCssIdentifier,
  getThemeVariableName,
} from "../../../sparkle-style-transformer/src/utils/themeVariableName";

const NAMES_ITS_PICTURE = "image";

export const getCssTokenValue = (value: unknown, property = ""): unknown => {
  if (
    typeof value === "object" &&
    value &&
    "$name" in value &&
    typeof value.$name === "string" &&
    value.$name
  ) {
    const isNamed = getSparklePropertyName(property) === NAMES_ITS_PICTURE;
    if (!isNamed && "$type" in value && typeof value.$type === "string" && value.$type) {
      return `var(${escapeCssIdentifier(getThemeVariableName(value.$type, value.$name))})`;
    }
    return value.$name;
  }
  return value;
};
