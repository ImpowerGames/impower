import { directiveValueKind } from "./readDirective";
import { sortFilteredName } from "./sortFilteredName";

const FILTERED_NAME = /^([^:]+)((?::[^:\s]+)+)$/u;
const TILDE_JOINED_NAME = /^[_\p{L}][0-9_\p{L}-]*(?:@[0-9_\p{L}][0-9_\p{L}-]*)*(?:~[0-9_\p{L}][0-9_\p{L}.-]*)+$/u;

export interface DirectivePictureNames {
  base: string;
  filtered?: string;
}

export function pictureNamesOf(written: string): DirectivePictureNames | undefined {
  const filtered = FILTERED_NAME.exec(written);
  const base = filtered ? filtered[1]! : written;
  if ((directiveValueKind(base) !== "name" && !TILDE_JOINED_NAME.test(base)) || base === "none") return undefined;
  return { base, ...(filtered ? { filtered: sortFilteredName(written) } : {}) };
}
